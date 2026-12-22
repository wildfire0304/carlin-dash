"""WebSocket endpoint streaming real-time stock quotes & K-lines to the frontend."""

from __future__ import annotations

import asyncio
import contextlib
import re

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from carlin_dash.adapters.providers.moomoo_ws import MoomooWsHub
from carlin_dash.core.config import get_settings
from carlin_dash.core.security import decode_session_token

router = APIRouter(prefix="/ws", tags=["ws"])
_TICKER_RE = re.compile(r"^[A-Z0-9.\-^=]{1,12}$")


@router.websocket("/stocks/{symbol}")
async def ws_stock_stream(
    websocket: WebSocket,
    symbol: str,
    interval: str = "5m",
) -> None:
    """Stream real-time quote + intraday K-line updates for a single ticker."""
    cfg = get_settings()
    token = websocket.cookies.get(cfg.session_cookie_name)
    claims = decode_session_token(token, cfg) if token else None
    if not claims or not claims.get("sub"):
        await websocket.close(code=4401, reason="Unauthorized")
        return

    sym = symbol.strip().upper()
    if not _TICKER_RE.match(sym):
        await websocket.close(code=4400, reason="Invalid symbol")
        return

    norm_interval = interval if interval in ("1m", "5m", "15m", "60m") else "5m"
    await websocket.accept()

    hub: MoomooWsHub | None = getattr(websocket.app.state, "moomoo_ws", None)
    if hub is None or not hub.configured:
        await websocket.send_json(
            {"type": "status", "connected": False, "reason": "unconfigured"}
        )
        await websocket.close(code=1000)
        return

    queue = await hub.subscribe(sym, norm_interval)
    await websocket.send_json(
        {"type": "status", "connected": hub.connected, "provider": "moomoo"}
    )

    async def _recv_keepalive() -> None:
        while True:
            msg = await websocket.receive_text()
            if msg == "ping":
                await websocket.send_text("pong")

    recv_task = asyncio.create_task(_recv_keepalive())
    try:
        while True:
            event = await queue.get()
            await websocket.send_json(event)
    except (WebSocketDisconnect, asyncio.CancelledError):
        pass
    except Exception:
        pass
    finally:
        recv_task.cancel()
        with contextlib.suppress(asyncio.CancelledError, Exception):
            await recv_task
        await hub.unsubscribe(sym, norm_interval, queue)
