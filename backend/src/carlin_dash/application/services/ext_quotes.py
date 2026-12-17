"""Extended-hours quote refresh service: batch fetch + MongoDB persistence."""

from __future__ import annotations

import asyncio
import hashlib
from datetime import datetime, timedelta
from functools import partial
from typing import Any

import structlog
from pymongo import UpdateOne

from carlin_dash.adapters.providers.cnbc_ext_quotes import fetch_cnbc_ext_quotes
from carlin_dash.adapters.providers.yahoo_ext_quotes import (
    fetch_ext_quotes_batch as fetch_yahoo_ext_quotes,
)
from carlin_dash.application.singleflight import Singleflight
from carlin_dash.core.time import ensure_utc, utc_now
from carlin_dash.domain.market_session import current_us_session

logger = structlog.get_logger(__name__)

# Extended-hours quotes move fast during overnight/pre/post; keep them fresh for the 60s
# frontend poll without hammering the upstream quote webservice.
EXT_QUOTE_TTL = timedelta(minutes=2)

_ext_flight = Singleflight()


def fetch_ext_quotes_batch(
    symbols: list[str], now: datetime | None = None
) -> dict[str, dict[str, Any]]:
    """Fetch current-session extended-hours quotes: CNBC primary, Yahoo fallback.

    CNBC carries real overnight (Blue Ocean ATS) prints; Yahoo's v7 quote endpoint only
    serves pre/post data and reports nothing between 20:00 and 04:00 ET. Outside of an
    extended-hours session (regular / closed) nothing is fetched at all.
    """
    now = now or utc_now()
    session, _ = current_us_session(now)
    if session in ("regular", "closed"):
        return {}
    quotes, missing = fetch_cnbc_ext_quotes(symbols, now)
    if missing:
        quotes.update(fetch_yahoo_ext_quotes(sorted(missing), now))
    return quotes


def ext_checked_at(doc: dict[str, Any]) -> datetime | None:
    """When the doc's extended-hours quote was last checked (supports legacy docs)."""
    raw = doc.get("ext_checked_at")
    if isinstance(raw, datetime):
        return raw
    legacy = (doc.get("ext_quote") or {}).get("fetched_at")
    return legacy if isinstance(legacy, datetime) else None


def is_ext_stale(
    doc: dict[str, Any],
    now: datetime | None = None,
    ttl: timedelta = EXT_QUOTE_TTL,
) -> bool:
    now = now or utc_now()
    checked = ext_checked_at(doc)
    if checked is None:
        return True
    return (now - ensure_utc(checked)) >= ttl


async def refresh_ext_quotes(
    db: Any,
    symbols: list[str],
    now: datetime | None = None,
) -> dict[str, dict[str, Any] | None]:
    """Fetch current-session extended-hours quotes and persist them on ``market_snapshots``.

    Returns ``{symbol: ext_quote | None}`` for every requested symbol so callers can patch
    their in-memory docs without re-reading MongoDB. Symbols without a valid current-session
    extended quote get ``None`` (clearing any stale quote stored previously).
    """
    now = now or utc_now()
    uniq = list(dict.fromkeys(s.strip().upper() for s in symbols if s and s.strip()))
    if not uniq:
        return {}

    key = "extq:" + hashlib.sha1(",".join(sorted(uniq)).encode()).hexdigest()
    quotes = await _ext_flight.do(
        key, partial(asyncio.to_thread, fetch_ext_quotes_batch, uniq, now)
    )

    ops: list[UpdateOne] = []
    result: dict[str, dict[str, Any] | None] = {}
    for sym in uniq:
        raw = quotes.get(sym)
        quote = {**raw, "fetched_at": now} if raw else None
        result[sym] = quote
        ops.append(
            UpdateOne(
                {"symbol": sym},
                {"$set": {"ext_quote": quote, "ext_checked_at": now}},
            )
        )
    try:
        await db["market_snapshots"].bulk_write(ops, ordered=False)
    except Exception as exc:
        logger.debug("ext_quotes.persist_failed", error=str(exc))
    return result
