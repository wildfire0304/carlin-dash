import uuid
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from pathlib import Path

import structlog
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles

from carlin_dash import __version__
from carlin_dash.adapters.mongo.client import MongoManager
from carlin_dash.application.scheduler import SchedulerManager
from carlin_dash.core.config import Settings, get_settings
from carlin_dash.core.logging import configure_logging
from carlin_dash.core.security import hash_password
from carlin_dash.core.time import utc_now
from carlin_dash.interfaces.http.davi import davi_cards_router, davi_webhook_router
from carlin_dash.interfaces.http.middleware import RequestIdMiddleware
from carlin_dash.interfaces.http.v1.router import api_v1_router

logger = structlog.get_logger(__name__)


async def _ensure_bootstrap_admin(mongo: MongoManager, cfg: Settings) -> None:
    username = cfg.bootstrap_admin_username.strip()
    password = cfg.bootstrap_admin_password
    if not username or len(password) < 6:
        return
    username_lower = username.lower()
    existing = await mongo.db["users"].find_one({"username_lower": username_lower})
    if existing is not None:
        return
    now = utc_now()
    user_id = f"usr_{uuid.uuid4().hex[:16]}"
    await mongo.db["users"].insert_one(
        {
            "_id": user_id,
            "username": username,
            "username_lower": username_lower,
            "email": f"{username_lower}@users.carlin.local",
            "has_email": False,
            "password_hash": hash_password(password),
            "role": "admin",
            "invite_code": None,
            "created_at": now,
            "updated_at": now,
        }
    )
    logger.info("auth.bootstrap_admin_created", username=username)


def _resolve_dist_dir(cfg: Settings) -> Path:
    if cfg.frontend_dist_dir.strip():
        return Path(cfg.frontend_dist_dir.strip()).resolve()
    return (Path(__file__).resolve().parents[3] / "frontend" / "dist").resolve()


_IMMUTABLE_CACHE = "public, max-age=31536000, immutable"
_DAILY_CACHE = "public, max-age=86400"
_REVALIDATE_CACHE = "no-cache"

_PUBLIC_TWEETS_TITLE = "推特观点 · 精选摘要"
_PUBLIC_TWEETS_DESC = "汇总美股大V最新推文与 AI 要点摘要，实时更新，免登录查看。"


def _render_public_tweets_html(html: str) -> str:
    """Swap the SPA shell's title / OG tags for the public ``/tweets`` page."""
    replacements = (
        ("Carlin Dash · 美股行情与投研终端", _PUBLIC_TWEETS_TITLE),
        ("高密度美股行情、技术点位筛选、产业链映射与大V快讯终端", _PUBLIC_TWEETS_DESC),
    )
    for old, new in replacements:
        html = html.replace(old, new)
    return html


def _static_cache_control(path: str, content_type: str) -> str | None:
    """Cache policy for frontend files served by the SPA app.

    - Vite's hashed bundles under /assets are immutable.
    - The service worker, manifest and HTML shell must always revalidate so a
      new deploy (even behind a CDN such as CloudFront) never pins a stale
      shell or worker script.
    - Brand/icon artwork is unhashed and cached for a day.
    API routes are left untouched.
    """
    if path.startswith(("/api/", "/davi/")):
        return None
    if path.startswith("/assets/"):
        return _IMMUTABLE_CACHE
    if path in ("/sw.js", "/manifest.webmanifest") or content_type.startswith("text/html"):
        return _REVALIDATE_CACHE
    if path.startswith(("/brand/", "/icons/")) or path in (
        "/favicon.svg",
        "/og-image.png",
        "/robots.txt",
    ):
        return _DAILY_CACHE
    return None


def create_app(settings: Settings | None = None) -> FastAPI:
    cfg = settings or get_settings()
    configure_logging(
        log_level=cfg.log_level,
        json_logs=(cfg.app_env == "production"),
    )

    if cfg.app_env == "production" and (
        cfg.jwt_secret == "change-me-in-production" or len(cfg.jwt_secret) < 32
    ):
        logger.warning(
            "security.weak_jwt_secret",
            hint="Set a 32+ char JWT_SECRET in .env before exposing to the public internet",
        )

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        mongo = MongoManager(uri=cfg.mongo_uri, db_name=cfg.mongo_db_name)
        scheduler = SchedulerManager()
        app.state.mongo = mongo
        app.state.scheduler = scheduler

        if cfg.app_env != "test":
            try:
                await mongo.connect()
                await mongo.ensure_indexes()
                await _ensure_bootstrap_admin(mongo, cfg)
            except Exception as exc:
                logger.warning("mongo.startup_unavailable", error=str(exc))
            scheduler.bind_mongo(mongo)
            await scheduler.start()

        yield

        scheduler.shutdown()
        await mongo.close()

    app = FastAPI(
        title=cfg.app_name,
        version=__version__,
        lifespan=lifespan,
    )

    @app.middleware("http")
    async def add_static_cache_headers(
        request: Request,
        call_next: Callable[[Request], Awaitable[Response]],
    ) -> Response:
        response = await call_next(request)
        if request.method in ("GET", "HEAD") and "cache-control" not in response.headers:
            cache_control = _static_cache_control(
                request.url.path,
                response.headers.get("content-type", ""),
            )
            if cache_control:
                response.headers["Cache-Control"] = cache_control
        return response

    app.add_middleware(RequestIdMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(api_v1_router, prefix=cfg.api_prefix)
    app.include_router(davi_webhook_router)
    app.include_router(davi_cards_router)

    dist_dir = _resolve_dist_dir(cfg)
    index_file = dist_dir / "index.html"
    if index_file.is_file():
        assets_dir = dist_dir / "assets"
        if assets_dir.is_dir():
            app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="spa-assets")

        @app.get("/{full_path:path}", include_in_schema=False)
        async def serve_spa(full_path: str) -> Response:
            if full_path.startswith("api/"):
                raise HTTPException(status_code=404, detail="Not Found")
            if full_path:
                candidate = (dist_dir / full_path).resolve()
                if candidate.is_file() and candidate.is_relative_to(dist_dir):
                    return FileResponse(candidate)
            if full_path.rstrip("/") == "tweets":
                # Shareable public list page: same bundle, own social-share metadata.
                html = index_file.read_text(encoding="utf-8")
                return HTMLResponse(
                    _render_public_tweets_html(html),
                    headers={"Cache-Control": _REVALIDATE_CACHE},
                )
            return FileResponse(index_file)

    return app


app = create_app()
