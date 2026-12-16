from datetime import timedelta
from typing import Any

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import HTTPException, Request

from carlin_dash.core.config import Settings, get_settings
from carlin_dash.core.time import utc_now

_ph = PasswordHasher()


def hash_password(password: str) -> str:
    return _ph.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return bool(_ph.verify(password_hash, password))
    except VerifyMismatchError:
        return False
    except Exception:
        return False


def create_session_token(
    user_id: str,
    username: str,
    role: str,
    settings: Settings | None = None,
) -> str:
    cfg = settings or get_settings()
    now = utc_now()
    payload = {
        "sub": user_id,
        "username": username,
        "role": role,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(days=cfg.session_ttl_days)).timestamp()),
    }
    return str(jwt.encode(payload, cfg.jwt_secret, algorithm="HS256"))


def decode_session_token(
    token: str,
    settings: Settings | None = None,
) -> dict[str, Any] | None:
    cfg = settings or get_settings()
    try:
        decoded = jwt.decode(token, cfg.jwt_secret, algorithms=["HS256"])
        return decoded if isinstance(decoded, dict) else None
    except jwt.PyJWTError:
        return None


def get_current_user_claims(request: Request) -> dict[str, Any] | None:
    cfg = get_settings()
    token = request.cookies.get(cfg.session_cookie_name)
    if not token:
        return None
    return decode_session_token(token, cfg)


def get_active_user_id(request: Request) -> str:
    claims = get_current_user_claims(request)
    if claims and isinstance(claims.get("sub"), str) and claims["sub"]:
        return str(claims["sub"])
    return "default"


async def require_authenticated_user(request: Request) -> dict[str, Any]:
    claims = get_current_user_claims(request)
    if not claims or not claims.get("sub"):
        raise HTTPException(status_code=401, detail="请先登录后再访问")
    return claims


async def require_admin_user(request: Request) -> dict[str, Any]:
    claims = await require_authenticated_user(request)
    if claims.get("role") != "admin":
        raise HTTPException(status_code=403, detail="仅超级管理员可访问")
    return claims
