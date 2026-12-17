import math
import re
import uuid
from datetime import datetime
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from pymongo.errors import DuplicateKeyError

from carlin_dash.core.config import get_settings
from carlin_dash.core.security import (
    create_session_token,
    get_active_user_id,
    get_current_user_claims,
    hash_password,
    require_authenticated_user,
    verify_password,
)
from carlin_dash.core.time import ensure_utc, utc_now

router = APIRouter(prefix="/auth", tags=["auth"])

_USERNAME_RE = re.compile(r"^[A-Za-z0-9_.\-\u4e00-\u9fff]{2,32}$")


class UserDTO(BaseModel):
    id: str
    username: str
    email: str | None = None
    role: str = "member"
    created_at: datetime


class AuthMeResponse(BaseModel):
    authenticated: bool
    user: UserDTO | None = None
    needs_bootstrap: bool = False


class RegisterRequest(BaseModel):
    username: str = Field(min_length=2, max_length=32)
    password: str = Field(min_length=6, max_length=128)
    email: str | None = None
    invite_code: str | None = None


class LoginRequest(BaseModel):
    account: str = Field(min_length=1, max_length=128)
    password: str = Field(min_length=1, max_length=128)


class LogoutResponse(BaseModel):
    ok: bool


class WatchlistPlanDTO(BaseModel):
    """Per-symbol trading plan mirrored from the client watchlist store."""

    group: Literal["holding", "buy_dip"] | None = None
    target_buy: float | None = None
    stop_loss: float | None = None
    note: str | None = None


class UserWatchlistResponse(BaseModel):
    symbols: list[str]
    plans: dict[str, WatchlistPlanDTO] = Field(default_factory=dict)
    plans_synced: bool = False


def _doc_to_watchlist_plan(doc: dict[str, Any]) -> WatchlistPlanDTO | None:
    raw_group = doc.get("group_name")
    group: Literal["holding", "buy_dip"] | None = (
        raw_group if raw_group in ("holding", "buy_dip") else None
    )

    def _positive(key: str) -> float | None:
        raw = doc.get(key)
        if isinstance(raw, (int, float)) and not isinstance(raw, bool):
            val = float(raw)
            if math.isfinite(val) and 0 < val < 1_000_000_000:
                return val
        return None

    raw_note = doc.get("note")
    note = raw_note.strip()[:500] if isinstance(raw_note, str) and raw_note.strip() else None

    plan = WatchlistPlanDTO(
        group=group,
        target_buy=_positive("target_buy"),
        stop_loss=_positive("stop_loss"),
        note=note,
    )
    if (
        plan.group is None
        and plan.target_buy is None
        and plan.stop_loss is None
        and plan.note is None
    ):
        return None
    return plan


def _is_cookie_secure() -> bool:
    cfg = get_settings()
    if cfg.cookie_secure is not None:
        return cfg.cookie_secure
    return cfg.app_env == "production"


def _set_session_cookie(response: Response, user_id: str, username: str, role: str) -> None:
    cfg = get_settings()
    token = create_session_token(user_id=user_id, username=username, role=role, settings=cfg)
    response.set_cookie(
        key=cfg.session_cookie_name,
        value=token,
        httponly=True,
        samesite="lax",
        secure=_is_cookie_secure(),
        max_age=cfg.session_ttl_days * 86400,
        path="/",
    )


def _doc_to_user_dto(doc: dict[str, Any]) -> UserDTO:
    raw_email = doc.get("email")
    visible_email = (
        str(raw_email)
        if doc.get("has_email") and isinstance(raw_email, str)
        else None
    )
    return UserDTO(
        id=str(doc["_id"]),
        username=str(doc["username"]),
        email=visible_email,
        role=str(doc.get("role", "member")),
        created_at=ensure_utc(doc["created_at"]) or utc_now(),
    )


@router.get("/me", response_model=AuthMeResponse, operation_id="getAuthMe")
async def get_auth_me(request: Request) -> AuthMeResponse:
    mongo = getattr(request.app.state, "mongo", None)
    needs_bootstrap = False
    if mongo is not None:
        needs_bootstrap = (await mongo.db["users"].count_documents({})) == 0

    claims = get_current_user_claims(request)
    if not claims or not claims.get("sub") or mongo is None:
        return AuthMeResponse(
            authenticated=False,
            user=None,
            needs_bootstrap=needs_bootstrap,
        )

    doc = await mongo.db["users"].find_one({"_id": str(claims["sub"])})
    if not doc or doc.get("disabled"):
        return AuthMeResponse(
            authenticated=False,
            user=None,
            needs_bootstrap=needs_bootstrap,
        )
    return AuthMeResponse(
        authenticated=True,
        user=_doc_to_user_dto(doc),
        needs_bootstrap=False,
    )


@router.post("/register", response_model=AuthMeResponse, operation_id="registerUser")
async def register_user(
    request: Request,
    response: Response,
    body: RegisterRequest,
) -> AuthMeResponse:
    mongo = getattr(request.app.state, "mongo", None)
    if mongo is None:
        raise HTTPException(status_code=503, detail="Database unavailable")

    username = body.username.strip()
    if not _USERNAME_RE.match(username):
        raise HTTPException(
            status_code=400,
            detail="用户名需为 2-32 位字母、数字、中文或 _.-",
        )
    username_lower = username.lower()

    raw_email = (body.email or "").strip().lower()
    has_email = bool(raw_email)
    if has_email and "@" not in raw_email:
        raise HTTPException(status_code=400, detail="邮箱格式不正确")
    stored_email = raw_email if has_email else f"{username_lower}@users.carlin.local"

    existing = await mongo.db["users"].find_one(
        {"$or": [{"username_lower": username_lower}, {"email": stored_email}]}
    )
    if existing:
        raise HTTPException(status_code=409, detail="用户名或邮箱已被注册")

    is_first_user = (await mongo.db["users"].count_documents({})) == 0
    code = (body.invite_code or "").strip().upper()
    if not is_first_user and not code:
        raise HTTPException(status_code=400, detail="本站为邀请制，请输入邀请码")

    if code:
        invite = await mongo.db["invite_codes"].find_one({"code": code, "active": True})
        if not invite:
            raise HTTPException(status_code=400, detail="邀请码无效或已停用")
        max_uses = int(invite.get("max_uses", 1))
        used_count = int(invite.get("used_count", 0))
        if used_count >= max_uses:
            raise HTTPException(status_code=400, detail="邀请码已达到使用上限")
        await mongo.db["invite_codes"].update_one(
            {"code": code},
            {"$inc": {"used_count": 1}, "$set": {"last_used_at": utc_now()}},
        )

    role = "admin" if is_first_user else "member"
    user_id = f"usr_{uuid.uuid4().hex[:16]}"
    now = utc_now()

    doc = {
        "_id": user_id,
        "username": username,
        "username_lower": username_lower,
        "email": stored_email,
        "has_email": has_email,
        "password_hash": hash_password(body.password),
        "role": role,
        "invite_code": code or None,
        "created_at": now,
        "updated_at": now,
    }
    try:
        await mongo.db["users"].insert_one(doc)
    except DuplicateKeyError as exc:
        raise HTTPException(status_code=409, detail="用户名或邮箱已被注册") from exc

    _set_session_cookie(response, user_id=user_id, username=username, role=role)
    return AuthMeResponse(authenticated=True, user=_doc_to_user_dto(doc))


@router.post("/login", response_model=AuthMeResponse, operation_id="loginUser")
async def login_user(
    request: Request,
    response: Response,
    body: LoginRequest,
) -> AuthMeResponse:
    mongo = getattr(request.app.state, "mongo", None)
    if mongo is None:
        raise HTTPException(status_code=503, detail="Database unavailable")

    account = body.account.strip().lower()
    if not account:
        raise HTTPException(status_code=400, detail="请输入用户名或邮箱")

    doc = await mongo.db["users"].find_one(
        {
            "$or": [
                {"username_lower": account},
                {"username": body.account.strip()},
                {"email": account},
            ]
        }
    )
    if not doc or not verify_password(body.password, str(doc.get("password_hash", ""))):
        raise HTTPException(status_code=401, detail="账号或密码错误")
    if doc.get("disabled"):
        raise HTTPException(status_code=403, detail="该账号已被停用，请联系管理员")

    user_dto = _doc_to_user_dto(doc)
    _set_session_cookie(
        response, user_id=user_dto.id, username=user_dto.username, role=user_dto.role
    )
    return AuthMeResponse(authenticated=True, user=user_dto)


@router.post("/logout", response_model=LogoutResponse, operation_id="logoutUser")
async def logout_user(response: Response) -> LogoutResponse:
    cfg = get_settings()
    response.delete_cookie(key=cfg.session_cookie_name, path="/")
    return LogoutResponse(ok=True)


@router.get(
    "/watchlist",
    response_model=UserWatchlistResponse,
    operation_id="getAuthWatchlist",
    dependencies=[Depends(require_authenticated_user)],
)
async def get_auth_watchlist(request: Request) -> UserWatchlistResponse:
    mongo = getattr(request.app.state, "mongo", None)
    if mongo is None:
        raise HTTPException(status_code=503, detail="Database unavailable")

    user_id = get_active_user_id(request)
    cursor = mongo.db["user_watchlists"].find({"user_id": user_id})
    docs = [d async for d in cursor]

    def _order(doc: dict[str, Any]) -> tuple[int, float, str]:
        raw = doc.get("sort_order")
        if isinstance(raw, (int, float)) and not isinstance(raw, bool):
            return (0, float(raw), str(doc.get("symbol", "")))
        return (1, 0.0, str(doc.get("symbol", "")))

    in_watchlist = [d for d in docs if d.get("in_watchlist") is not False]
    in_watchlist.sort(key=_order)
    symbols = [str(d["symbol"]) for d in in_watchlist if d.get("symbol")]

    plans: dict[str, WatchlistPlanDTO] = {}
    for doc in docs:
        sym = str(doc.get("symbol") or "").strip().upper()
        if not sym:
            continue
        plan = _doc_to_watchlist_plan(doc)
        if plan is not None:
            plans[sym] = plan

    plans_synced = len(docs) == 0 or any(d.get("plans_synced_at") for d in docs)
    return UserWatchlistResponse(symbols=symbols, plans=plans, plans_synced=plans_synced)
