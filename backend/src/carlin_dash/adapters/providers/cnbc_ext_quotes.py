"""Batch extended-hours quote fetcher backed by CNBC's quote webservice.

Yahoo Finance has no overnight (Blue Ocean ATS) feed: between 20:00 and 04:00 ET its
quote endpoint reports ``marketState = PREPRE`` with ``preMarketPrice = None``, so the
night session used to fall back to the previous close. CNBC's quote webservice exposes
the overnight / pre-market print in ``ExtendedMktQuote`` (type ``PRE_MKT`` with a precise
``last_time``) next to the post-market print (type ``POST_MKT``), which makes it the
primary source for extended-hours quotes. Yahoo's batch endpoint stays as fallback for
tickers CNBC cannot quote.
"""

from __future__ import annotations

import logging
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime
from typing import Any

import httpx

from carlin_dash.domain.market_session import ET_TZ, current_us_session

logger = logging.getLogger(__name__)

_QUOTE_URL = "https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol"
_BATCH_SIZE = 80
_MAX_WORKERS = 4
_TIMEOUT = 8.0
_USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0 Safari/537.36"
)
_COMMON_PARAMS = {
    "requestMethod": "itv",
    "noform": "1",
    "partnerId": "2",
    "fund": "1",
    "exthrs": "1",
    "output": "json",
    "events": "1",
}


def _to_cnbc_symbol(symbol: str) -> str:
    """Yahoo class-share tickers use '-' (BRK-B); CNBC uses '.' (BRK.B)."""
    return symbol.replace("-", ".") if "-" in symbol else symbol


def _parse_price(raw: Any) -> float | None:
    if raw is None:
        return None
    text = str(raw).strip().replace(",", "")
    if not text or text.upper() in ("N/A", "NA", "--"):
        return None
    try:
        val = float(text)
    except ValueError:
        return None
    return val if val > 0 else None


def _parse_signed(raw: Any) -> float | None:
    if raw is None:
        return None
    text = str(raw).strip().replace(",", "").replace("+", "")
    if not text:
        return None
    try:
        return float(text)
    except ValueError:
        return None


def _parse_pct(raw: Any) -> float | None:
    if raw is None:
        return None
    text = str(raw).strip().upper()
    if not text:
        return None
    if text in ("UNCH", "UNCHANGED", "FLAT"):
        return 0.0
    try:
        return round(float(text.replace("%", "").replace(",", "").replace("+", "")), 2)
    except ValueError:
        return None


def _parse_last_time(raw: Any) -> tuple[datetime | None, date | None]:
    """Parse CNBC ``last_time``.

    Returns ``(aware_dt, None)`` for ISO timestamps (intraday / overnight prints) and
    ``(None, et_date)`` for date-only values (post-market close, e.g. ``2026-12-16``).
    """
    if not isinstance(raw, str):
        return None, None
    text = raw.strip()
    if not text:
        return None, None
    if "T" in text or " " in text:
        try:
            dt = datetime.fromisoformat(text)
        except ValueError:
            return None, None
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=ET_TZ)
        return dt.astimezone(ET_TZ), None
    try:
        return None, date.fromisoformat(text[:10])
    except ValueError:
        return None, None


def _parse_cnbc_quote(q: dict[str, Any], now: datetime) -> dict[str, Any] | None:
    """Extract a current-session extended-hours quote from one CNBC quote payload."""
    ext = q.get("ExtendedMktQuote")
    if not isinstance(ext, dict):
        return None
    ext_type = str(ext.get("type") or "").strip().upper()
    if ext_type not in ("PRE_MKT", "POST_MKT"):
        # POST_MKT_PREV etc. are prints from an earlier session — never persist them.
        return None

    price = _parse_price(ext.get("last"))
    if price is None:
        return None

    quote_dt, date_only = _parse_last_time(ext.get("last_time"))
    if quote_dt is None and date_only is None:
        # Without a timestamp we cannot prove the print belongs to the current session.
        return None

    if ext_type == "POST_MKT":
        # Post-market close belongs to the ET calendar date it was printed on; during
        # overnight it remains valid as the same-day post quote fallback.
        post_date = quote_dt.date() if quote_dt is not None else date_only
        if post_date is None:
            return None
        session = "post"
        quote_date = post_date
    elif date_only is not None:
        session = "pre"
        quote_date = date_only
    else:
        assert quote_dt is not None
        quote_session, trade_date = current_us_session(quote_dt)
        if quote_session not in ("pre", "overnight"):
            return None
        session = quote_session
        quote_date = trade_date

    change_pct = _parse_pct(ext.get("change_pct"))
    if change_pct is None:
        change = _parse_signed(ext.get("change"))
        if change is not None:
            prev_close = price - change
            if prev_close > 0:
                change_pct = round(change / prev_close * 100.0, 2)

    result: dict[str, Any] = {
        "session": session,
        "price": round(price, 2),
        "change_pct": change_pct,
        "quote_date": quote_date.isoformat(),
    }
    reg_price = _parse_price(q.get("last"))
    if reg_price is not None:
        result["reg_price"] = round(reg_price, 2)
        reg_chg_pct = _parse_pct(q.get("change_pct"))
        if reg_chg_pct is not None:
            result["reg_change_pct"] = reg_chg_pct
    return result


def _fetch_chunk(
    pairs: list[tuple[str, str]], now: datetime
) -> tuple[dict[str, dict[str, Any]], set[str]]:
    """Fetch one CNBC batch.

    ``pairs`` are ``(original_symbol, cnbc_symbol)``. Returns ``(quotes, missing)`` where
    ``missing`` holds original symbols CNBC could not quote (caller falls back to Yahoo).
    """
    quotes: dict[str, dict[str, Any]] = {}
    missing: set[str] = {orig for orig, _ in pairs}
    try:
        params = {"symbols": "|".join(c for _, c in pairs), **_COMMON_PARAMS}
        resp = httpx.get(
            _QUOTE_URL,
            params=params,
            headers={"User-Agent": _USER_AGENT, "Accept": "application/json"},
            timeout=_TIMEOUT,
        )
        resp.raise_for_status()
        payload = resp.json() or {}
        results = (payload.get("FormattedQuoteResult") or {}).get("FormattedQuote") or []
    except Exception as exc:
        logger.debug("cnbc_ext_quotes.batch_failed: %s", exc)
        return quotes, missing

    if isinstance(results, dict):
        results = [results]
    by_cnbc: dict[str, list[str]] = {}
    for orig, cnbc in pairs:
        by_cnbc.setdefault(cnbc, []).append(orig)

    for q in results:
        if not isinstance(q, dict):
            continue
        cnbc_sym = str(q.get("symbol") or "").upper()
        originals = by_cnbc.get(cnbc_sym)
        if not originals:
            continue
        if q.get("code") not in (0, "0"):
            # CNBC does not know this ticker -> let Yahoo try.
            continue
        for orig in originals:
            missing.discard(orig)
        if not isinstance(q.get("ExtendedMktQuote"), dict):
            # Known ticker but no extended-hours print object -> Yahoo fallback.
            missing.update(originals)
            continue
        parsed = _parse_cnbc_quote(q, now)
        if parsed:
            for orig in originals:
                quotes[orig] = parsed
    return quotes, missing


def _parse_cnbc_regular_quote(
    q: dict[str, Any], now: datetime
) -> dict[str, Any] | None:
    """Extract a live regular-session quote from one CNBC quote payload.

    Only accepts prints whose ``last_time`` falls inside the current ET regular session
    and is recent relative to ``now`` — pre-market / previous-day prints are rejected so
    callers can safely overlay the result on snapshot quotes.
    """
    status = str(q.get("curmktstatus") or "").strip().upper()
    if status and status != "REG_MKT":
        return None
    price = _parse_price(q.get("last"))
    if price is None:
        return None
    quote_dt, _ = _parse_last_time(q.get("last_time"))
    if quote_dt is None:
        return None
    session_now, trade_date = current_us_session(now)
    if session_now != "regular":
        return None
    session_quote, quote_date = current_us_session(quote_dt)
    if session_quote != "regular" or quote_date != trade_date:
        return None
    if abs(((now if now.tzinfo else now.replace(tzinfo=UTC)) - quote_dt).total_seconds()) > 30 * 60:
        return None

    change_pct = _parse_pct(q.get("change_pct"))
    change = _parse_signed(q.get("change"))
    prev_close: float | None = None
    if change is not None and price - change > 0:
        prev_close = round(price - change, 2)
        if change_pct is None:
            change_pct = round(change / prev_close * 100.0, 2)

    return {
        "price": round(price, 2),
        "change_pct": change_pct,
        "prev_close": prev_close,
    }


def _fetch_regular_chunk(
    pairs: list[tuple[str, str]], now: datetime
) -> dict[str, dict[str, Any]]:
    quotes: dict[str, dict[str, Any]] = {}
    try:
        params = {"symbols": "|".join(c for _, c in pairs), **_COMMON_PARAMS}
        resp = httpx.get(
            _QUOTE_URL,
            params=params,
            headers={"User-Agent": _USER_AGENT, "Accept": "application/json"},
            timeout=_TIMEOUT,
        )
        resp.raise_for_status()
        payload = resp.json() or {}
        results = (payload.get("FormattedQuoteResult") or {}).get("FormattedQuote") or []
    except Exception as exc:
        logger.debug("cnbc_regular_quotes.batch_failed: %s", exc)
        return quotes

    if isinstance(results, dict):
        results = [results]
    by_cnbc: dict[str, list[str]] = {}
    for orig, cnbc in pairs:
        by_cnbc.setdefault(cnbc, []).append(orig)

    for q in results:
        if not isinstance(q, dict) or q.get("code") not in (0, "0"):
            continue
        originals = by_cnbc.get(str(q.get("symbol") or "").upper())
        if not originals:
            continue
        parsed = _parse_cnbc_regular_quote(q, now)
        if parsed:
            for orig in originals:
                quotes[orig] = parsed
    return quotes


def fetch_cnbc_regular_quotes(
    symbols: list[str], now: datetime | None = None
) -> dict[str, dict[str, Any]]:
    """Fetch live regular-session quotes for many tickers from CNBC.

    Returns ``{symbol: {price, change_pct, prev_close}}`` for tickers CNBC quotes
    inside the current regular session; missing symbols are simply omitted.
    """
    now = now or datetime.now(UTC)
    uniq = list(dict.fromkeys(s.strip().upper() for s in symbols if s and s.strip()))
    if not uniq:
        return {}

    pairs = [(s, _to_cnbc_symbol(s)) for s in uniq]
    chunks = [pairs[i : i + _BATCH_SIZE] for i in range(0, len(pairs), _BATCH_SIZE)]
    quotes: dict[str, dict[str, Any]] = {}
    if len(chunks) == 1:
        return _fetch_regular_chunk(chunks[0], now)
    with ThreadPoolExecutor(max_workers=min(_MAX_WORKERS, len(chunks))) as pool:
        for part in pool.map(lambda c: _fetch_regular_chunk(c, now), chunks):
            quotes.update(part)
    return quotes


def fetch_cnbc_ext_quotes(
    symbols: list[str], now: datetime | None = None
) -> tuple[dict[str, dict[str, Any]], set[str]]:
    """Fetch current-session extended-hours quotes for many tickers from CNBC.

    Returns ``(quotes, missing)``: ``quotes`` maps original symbols to
    ``{session, price, change_pct, quote_date}``; ``missing`` lists symbols CNBC has no
    extended quote for and that should be retried against Yahoo.
    """
    now = now or datetime.now(UTC)
    uniq = list(dict.fromkeys(s.strip().upper() for s in symbols if s and s.strip()))
    if not uniq:
        return {}, set()

    pairs = [(s, _to_cnbc_symbol(s)) for s in uniq]
    chunks = [pairs[i : i + _BATCH_SIZE] for i in range(0, len(pairs), _BATCH_SIZE)]
    quotes: dict[str, dict[str, Any]] = {}
    missing: set[str] = set()
    if len(chunks) == 1:
        return _fetch_chunk(chunks[0], now)
    with ThreadPoolExecutor(max_workers=min(_MAX_WORKERS, len(chunks))) as pool:
        for part_quotes, part_missing in pool.map(lambda c: _fetch_chunk(c, now), chunks):
            quotes.update(part_quotes)
            missing |= part_missing
    return quotes, missing
