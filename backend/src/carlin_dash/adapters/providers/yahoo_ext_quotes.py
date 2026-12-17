"""Batch extended-hours quote fetcher backed by Yahoo Finance's quote endpoint.

Yahoo's ``v7/finance/quote`` returns up to ~100 symbols per request with
``marketState`` / ``preMarketPrice`` / ``postMarketPrice`` / ``preMarketTime`` /
``postMarketTime`` — enough to refresh the whole 600-ticker universe in a handful of
HTTP calls instead of one ``Ticker.info`` call per symbol.
"""

from __future__ import annotations

import logging
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from typing import Any
from urllib.parse import quote as url_quote

from yfinance import data as ydata

from carlin_dash.domain.market_session import ET_TZ

logger = logging.getLogger(__name__)

_QUOTE_URL = "https://query1.finance.yahoo.com/v7/finance/quote?symbols="
_BATCH_SIZE = 80
_MAX_WORKERS = 4


def _parse_quote(q: dict[str, Any], now: datetime) -> dict[str, Any] | None:
    """Extract a current-session extended-hours quote from one Yahoo quote payload."""
    state = str(q.get("marketState") or "").upper()
    if state == "PRE":
        session = "pre"
        ext_p = q.get("preMarketPrice")
        ext_t = q.get("preMarketTime")
        raw_chg = q.get("preMarketChangePercent")
    elif state in ("POST", "POSTPOST"):
        session = "post"
        ext_p = q.get("postMarketPrice")
        ext_t = q.get("postMarketTime")
        raw_chg = q.get("postMarketChangePercent")
    else:
        # REGULAR / PREPRE / CLOSED: any pre/post price in the payload is from an
        # earlier session — never persist it as the current extended-hours quote.
        return None

    try:
        ext_val = float(ext_p)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None
    if not (ext_val > 0):
        return None

    try:
        quote_dt = datetime.fromtimestamp(float(ext_t), tz=UTC) if ext_t else now
    except (TypeError, ValueError, OSError):
        quote_dt = now
    quote_date = quote_dt.astimezone(ET_TZ).date().isoformat()

    try:
        reg_val = float(q.get("regularMarketPrice") or 0.0)
    except (TypeError, ValueError):
        reg_val = 0.0
    if reg_val > 0:
        change_pct: float | None = round((ext_val - reg_val) / reg_val * 100.0, 2)
    else:
        try:
            change_pct = round(float(raw_chg), 2) if raw_chg is not None else None
        except (TypeError, ValueError):
            change_pct = None

    return {
        "session": session,
        "price": round(ext_val, 2),
        "change_pct": change_pct,
        "quote_date": quote_date,
    }


def _fetch_chunk(chunk: list[str], now: datetime) -> dict[str, dict[str, Any]]:
    out: dict[str, dict[str, Any]] = {}
    try:
        url = _QUOTE_URL + ",".join(url_quote(s, safe="") for s in chunk)
        payload = ydata.YfData().get_raw_json(url) or {}
        results = (payload.get("quoteResponse") or {}).get("result") or []
    except Exception as exc:
        logger.debug("ext_quotes.batch_failed: %s", exc)
        return out
    for q in results:
        sym = str(q.get("symbol") or "").upper()
        if not sym:
            continue
        parsed = _parse_quote(q, now)
        if parsed:
            out[sym] = parsed
    return out


def fetch_ext_quotes_batch(
    symbols: list[str], now: datetime | None = None
) -> dict[str, dict[str, Any]]:
    """Fetch current-session extended-hours quotes for many tickers.

    Returns ``{symbol: {session, price, change_pct, quote_date}}``; symbols without a
    valid current-session extended quote are omitted.
    """
    now = now or datetime.now(UTC)
    uniq = list(dict.fromkeys(s.strip().upper() for s in symbols if s and s.strip()))
    out: dict[str, dict[str, Any]] = {}
    if not uniq:
        return out

    chunks = [uniq[i : i + _BATCH_SIZE] for i in range(0, len(uniq), _BATCH_SIZE)]
    if len(chunks) == 1:
        return _fetch_chunk(chunks[0], now)
    with ThreadPoolExecutor(max_workers=min(_MAX_WORKERS, len(chunks))) as pool:
        for part in pool.map(lambda c: _fetch_chunk(c, now), chunks):
            out.update(part)
    return out
