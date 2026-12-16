from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

import structlog
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from carlin_dash import __version__
from carlin_dash.adapters.mongo.client import MongoManager
from carlin_dash.application.scheduler import SchedulerManager
from carlin_dash.core.config import Settings, get_settings
from carlin_dash.core.logging import configure_logging
from carlin_dash.interfaces.http.middleware import RequestIdMiddleware
from carlin_dash.interfaces.http.v1.router import api_v1_router

logger = structlog.get_logger(__name__)


def create_app(settings: Settings | None = None) -> FastAPI:
    cfg = settings or get_settings()
    configure_logging(
        log_level=cfg.log_level,
        json_logs=(cfg.app_env == "production"),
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

    app.add_middleware(RequestIdMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(api_v1_router, prefix=cfg.api_prefix)
    return app


app = create_app()
