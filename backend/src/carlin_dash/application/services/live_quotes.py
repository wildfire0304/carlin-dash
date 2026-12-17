"""On-read live regular-session quote overlay.

Snapshot ``quote`` fields in ``market_snapshots`` are recomputed from Yahoo daily bars
by the cron jobs (hot_sync every 5 min, full_sync every 10 min). Right after the 09:30
ET open the first post-open sync can still see the previous session's daily bar, so
reads used to show the prior close / prior day's change for up to 10 minutes.

During the regular session every read endpoint therefore overlays a short-TTL CNBC
batch quote on top of the Mongo snapshot *in memory* (nothing is persisted), and
rescales the price-derived fields (returns, drawdown, MA distances, 52W range,
sparkline tail) so the whole payload stays internally consistent. Extended-hours
sessions keep using the existing ``ext_quote`` path.
"""

from __future__ import annotations

import asyncio
import contextlib
import hashlib
from collections.abc import Iterable
from datetime import datetime, timedelta
from functools import partial
from typing import Any

import structlog

from carlin_dash.adapters.providers.cnbc_ext_quotes import fetch_cnbc_regular_quotes
from carlin_dash.application.singleflight import Singleflight
from carlin_dash.core.time import utc_now
from carlin_dash.domain.market_session import current_us_session

logger = structlog.get_logger(__name__)

# Frontend polls every 60s; 30s keeps consecutive polls fresh while coalescing users.
LIVE_QUOTE_TTL = timedelta(seconds=30)
# If upstream fails, reuse the last overlay for a short while instead of snapshot data.
LIVE_QUOTE_STALE_MAX = timedelta(minutes=10)
# How long a read waits for the batch fetch before falling back to cached/snapshot data.
LIVE_QUOTE_WAIT_SEC = 2.0

_quotes: dict[str, tuple[datetime, dict[str, Any]]] = {}
_flight = Singleflight()
_bg_tasks: set[asyncio.Task[Any]] = set()


def _clear_cache() -> None:
    _quotes.clear()


async def get_live_quotes(
    symbols: list[str], now: datetime | None = None
) -> dict[str, dict[str, Any]]:
    """Return live regular-session quotes ``{symbol: {price, change_pct, prev_close}}``.

    Returns ``{}`` outside the regular session. Cache misses are fetched via the CNBC
    batch endpoint (singleflight + background task) with a short wait so a slow upstream
    never stalls a page load.
    """
    now = now or utc_now()
    session, _ = current_us_session(now)
    if session != "regular":
        return {}

    uniq = list(dict.fromkeys(s.strip().upper() for s in symbols if s and s.strip()))
    if not uniq:
        return {}

    result: dict[str, dict[str, Any]] = {}
    missing: list[str] = []
    for sym in uniq:
        entry = _quotes.get(sym)
        if entry is not None and (now - entry[0]) < LIVE_QUOTE_TTL:
            result[sym] = entry[1]
        else:
            missing.append(sym)

    if missing:
        fetch_key = "liveq:" + hashlib.sha1(",".join(sorted(missing)).encode()).hexdigest()

        async def _refresh() -> None:
            try:
                fetched = await _flight.do(
                    fetch_key,
                    partial(asyncio.to_thread, fetch_cnbc_regular_quotes, missing, now),
                )
            except Exception as exc:
                logger.debug("live_quotes.fetch_failed", error=str(exc))
                return
            for sym, quote in fetched.items():
                _quotes[sym] = (now, quote)

        task = asyncio.create_task(_refresh())
        _bg_tasks.add(task)
        task.add_done_callback(_bg_tasks.discard)
        with contextlib.suppress(Exception):
            await asyncio.wait_for(asyncio.shield(task), timeout=LIVE_QUOTE_WAIT_SEC)

        for sym in missing:
            entry = _quotes.get(sym)
            if entry is not None and (now - entry[0]) < LIVE_QUOTE_STALE_MAX:
                result[sym] = entry[1]

    return result


def _rescale_pct(pct: Any, ratio: float) -> float | None:
    if pct is None:
        return None
    try:
        return round(((1.0 + float(pct) / 100.0) * ratio - 1.0) * 100.0, 2)
    except (TypeError, ValueError):
        return None


def _apply_overlay(doc: dict[str, Any], live: dict[str, Any], now: datetime) -> None:
    quote = dict(doc.get("quote") or {})
    old_price = quote.get("price")
    new_price = float(live["price"])
    if not old_price or float(old_price) <= 0:
        return
    ratio = new_price / float(old_price)
    quote["price"] = new_price
    if live.get("change_pct") is not None:
        quote["change_pct"] = live["change_pct"]
    if live.get("prev_close") is not None:
        quote["prev_close"] = live["prev_close"]
    quote["fetched_at"] = now
    doc["quote"] = quote

    returns = doc.get("returns")
    if isinstance(returns, dict):
        doc["returns"] = {
            **returns,
            "w1": _rescale_pct(returns.get("w1"), ratio),
            "m1": _rescale_pct(returns.get("m1"), ratio),
            "m3": _rescale_pct(returns.get("m3"), ratio),
        }

    levels = doc.get("levels")
    if isinstance(levels, dict):
        lv = dict(levels)
        high_52w = lv.get("high_52w")
        low_52w = lv.get("low_52w")
        if high_52w is not None:
            hi = max(float(high_52w), new_price)
            lv["high_52w"] = round(hi, 2)
            lv["drawdown_52w_pct"] = round((new_price / hi - 1.0) * 100.0, 2) if hi > 0 else 0.0
        if low_52w is not None:
            lv["low_52w"] = round(min(float(low_52w), new_price), 2)
        for ma_key, dist_key in (
            ("ema20", "dist_ema20_pct"),
            ("ma50", "dist_ma50_pct"),
            ("ma200", "dist_ma200_pct"),
        ):
            ma_val = lv.get(ma_key)
            if ma_val is not None and float(ma_val) > 0:
                lv[dist_key] = round((new_price / float(ma_val) - 1.0) * 100.0, 2)
        doc["levels"] = lv

    sparkline = doc.get("sparkline_30d")
    if isinstance(sparkline, list) and sparkline:
        doc["sparkline_30d"] = [*sparkline[:-1], round(new_price, 2)]

    candles = doc.get("candles_30d")
    if isinstance(candles, list) and candles and isinstance(candles[-1], dict):
        last = dict(candles[-1])
        c = round(new_price, 4)
        last["c"] = c
        if isinstance(last.get("h"), (int, float)):
            last["h"] = round(max(float(last["h"]), c), 4)
        if isinstance(last.get("l"), (int, float)):
            last["l"] = round(min(float(last["l"]), c), 4)
        doc["candles_30d"] = [*candles[:-1], last]


async def apply_live_quotes(
    docs: Iterable[dict[str, Any]], now: datetime | None = None
) -> None:
    """Overlay live regular-session quotes onto snapshot docs in place."""
    now = now or utc_now()
    session, _ = current_us_session(now)
    if session != "regular":
        return
    doc_list = [d for d in docs if isinstance(d, dict) and d.get("symbol")]
    if not doc_list:
        return
    live = await get_live_quotes([str(d["symbol"]) for d in doc_list], now)
    if not live:
        return
    for doc in doc_list:
        quote = live.get(str(doc["symbol"]))
        if quote and quote.get("price"):
            _apply_overlay(doc, quote, now)
