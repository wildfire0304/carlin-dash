"""Unified quote hydration and display resolution (Single Source of Truth).

Every read endpoint that returns equity prices (screener, watchlist, sectors,
stock detail, chain) calls ``hydrate_quotes`` once and attaches ``resolve_quote_dto``
to its response item. The frontend renders ``quote`` directly without guessing
the US market session from the browser clock.
"""

from __future__ import annotations

import asyncio
from collections.abc import Iterable
from datetime import datetime
from typing import Any, Literal

import structlog
from pydantic import BaseModel

from carlin_dash.application.services.ext_quotes import is_ext_stale, refresh_ext_quotes
from carlin_dash.application.services.live_quotes import apply_live_quotes
from carlin_dash.core.time import utc_now
from carlin_dash.domain.market_session import UsSession, current_ext_quote, current_us_session

logger = structlog.get_logger(__name__)

ExtSessionName = Literal["pre", "post", "overnight"]
ExtLabel = Literal["盘前", "盘后", "夜盘"]


class QuoteDTO(BaseModel):
    """Backend-resolved quote view for UI rendering and sorting."""

    session: UsSession
    is_regular: bool
    ext_session: ExtSessionName | None = None
    ext_label: ExtLabel | None = None
    has_ext: bool = False
    is_close_fallback: bool = False
    display_price: float
    display_change_pct: float | None = None
    prev_close_price: float
    prev_close_change_pct: float | None = None


def _to_float(val: Any) -> float | None:
    if val is None:
        return None
    try:
        num = float(val)
        return num if num == num else None  # reject NaN
    except (TypeError, ValueError):
        return None


def _ext_label_for(session: UsSession) -> ExtLabel | None:
    if session == "pre":
        return "盘前"
    if session == "overnight":
        return "夜盘"
    if session == "post":
        return "盘后"
    return None


def resolve_quote_dto(
    doc: dict[str, Any],
    now: datetime | None = None,
    *,
    price_override: float | None = None,
    change_pct_override: float | None = None,
) -> QuoteDTO:
    """Resolve the authoritative ``QuoteDTO`` for one snapshot doc at ``now``."""
    now = now or utc_now()
    session, _ = current_us_session(now)
    is_regular = session == "regular"

    raw_quote = doc.get("quote") or {}
    reg_price = (
        float(price_override)
        if price_override is not None
        else float(_to_float(raw_quote.get("price")) or 0.0)
    )
    reg_change_pct = (
        change_pct_override
        if change_pct_override is not None
        else _to_float(raw_quote.get("change_pct"))
    )

    if is_regular:
        return QuoteDTO(
            session="regular",
            is_regular=True,
            ext_session=None,
            ext_label=None,
            has_ext=False,
            is_close_fallback=False,
            display_price=reg_price,
            display_change_pct=reg_change_pct,
            prev_close_price=reg_price,
            prev_close_change_pct=reg_change_pct,
        )

    if session == "closed":
        return QuoteDTO(
            session="closed",
            is_regular=False,
            ext_session=None,
            ext_label=None,
            has_ext=False,
            is_close_fallback=False,
            display_price=reg_price,
            display_change_pct=reg_change_pct,
            prev_close_price=reg_price,
            prev_close_change_pct=reg_change_pct,
        )

    ext_session_name: ExtSessionName = (
        "pre" if session == "pre" else "overnight" if session == "overnight" else "post"
    )
    ext_label = _ext_label_for(session)

    ext = current_ext_quote(doc, now)
    ext_price = _to_float(ext.get("price")) if ext else None
    has_ext = ext_price is not None and ext_price > 0
    ext_change_pct = _to_float(ext.get("change_pct")) if has_ext else None

    # Keep the extended quote and its regular-session close reference from the same
    # upstream payload when available (prevents stale Yahoo daily bars / NaN closes
    # from showing a prior-day close next to a same-day CNBC extended print).
    ext_reg_price = _to_float(ext.get("reg_price")) if ext else None
    if ext_reg_price is not None and ext_reg_price > 0:
        reg_price = ext_reg_price
        ext_reg_chg = _to_float(ext.get("reg_change_pct"))
        if ext_reg_chg is not None:
            reg_change_pct = ext_reg_chg

    return QuoteDTO(
        session=session,
        is_regular=False,
        ext_session=ext_session_name,
        ext_label=ext_label,
        has_ext=has_ext,
        is_close_fallback=not has_ext,
        display_price=ext_price if has_ext and ext_price is not None else reg_price,
        display_change_pct=ext_change_pct if has_ext else None,
        prev_close_price=reg_price,
        prev_close_change_pct=reg_change_pct,
    )


async def hydrate_quotes(
    db: Any,
    docs: Iterable[dict[str, Any]],
    now: datetime | None = None,
    *,
    ext_timeout: float | None = 3.0,
) -> None:
    """Hydrate live regular or current-session extended quotes onto ``docs`` in place."""
    now = now or utc_now()
    doc_list = [d for d in docs if isinstance(d, dict) and d.get("symbol")]
    if not doc_list:
        return

    session, _ = current_us_session(now)
    if session == "regular":
        await apply_live_quotes(doc_list, now)
        return

    if session == "closed":
        return

    stale_syms = [str(d["symbol"]) for d in doc_list if is_ext_stale(d, now)]
    if not stale_syms:
        return

    try:
        coro = refresh_ext_quotes(db, stale_syms, now)
        fresh = (
            await asyncio.wait_for(coro, timeout=ext_timeout)
            if ext_timeout is not None
            else await coro
        )
    except Exception as exc:
        logger.debug("quote_view.ext_refresh_failed", count=len(stale_syms), error=str(exc))
        return

    for doc in doc_list:
        sym = str(doc["symbol"])
        if sym in fresh:
            doc["ext_quote"] = fresh[sym]
            doc["ext_checked_at"] = now
