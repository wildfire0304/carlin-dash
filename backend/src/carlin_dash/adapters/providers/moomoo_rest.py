"""Moomoo Cloud REST API adapter for Stock Detail K-lines (1m / 5m / 1d).

Used exclusively by the ``/stock/:symbol`` detail endpoints when Moomoo
credentials are configured, guaranteeing 100% source consistency with the
Moomoo WebSocket real-time stream (and eliminating Yahoo's pre-market volume
dump into the 09:30 ET opening candle).
"""

from __future__ import annotations

import base64
import time
import uuid
from datetime import UTC, datetime
from typing import Any
from zoneinfo import ZoneInfo

import certifi
import httpx
import structlog

from carlin_dash.adapters.providers.moomoo_ws import _load_private_key, _to_moomoo_symbol
from carlin_dash.core.config import Settings, get_settings

logger = structlog.get_logger(__name__)

MOOMOO_REST_BASE = "https://webapi.moomoo.com"
_ET_TZ = ZoneInfo("America/New_York")
_KTYPE_MAP: dict[str, int] = {"1m": 1, "5m": 6, "15m": 7, "60m": 9, "1d": 2}
_PERIOD_SEC: dict[str, int] = {"1m": 60, "5m": 300, "15m": 900, "60m": 3600}


def is_moomoo_configured(settings: Settings | None = None) -> bool:
    cfg = settings or get_settings()
    if not cfg.moomoo_api_key.strip():
        return False
    return _load_private_key(cfg.moomoo_private_key, cfg.moomoo_private_key_path) is not None


async def _moomoo_get(
    path: str,
    qs: str,
    settings: Settings | None = None,
) -> dict[str, Any] | None:
    cfg = settings or get_settings()
    api_key = cfg.moomoo_api_key.strip()
    priv = _load_private_key(cfg.moomoo_private_key, cfg.moomoo_private_key_path)
    if not api_key or priv is None:
        return None

    ts = str(int(time.time() * 1000))
    nonce = uuid.uuid4().hex[:16]
    sign_str = f"{ts}\nGET\n{path}\n{qs}\n"
    sig = base64.b64encode(priv.sign(sign_str.encode("utf-8"))).decode("ascii")
    url = f"{MOOMOO_REST_BASE}{path}?{qs}" if qs else f"{MOOMOO_REST_BASE}{path}"

    try:
        async with httpx.AsyncClient(verify=certifi.where(), timeout=12.0) as client:
            resp = await client.get(
                url,
                headers={
                    "X-Api-Key": api_key,
                    "X-Timestamp": ts,
                    "X-Nonce": nonce,
                    "Authorization": sig,
                },
            )
            resp.raise_for_status()
            payload = resp.json()
            if not isinstance(payload, dict) or payload.get("ret_code") != 0:
                logger.warning(
                    "moomoo_rest.bad_response",
                    path=path,
                    ret_code=payload.get("ret_code") if isinstance(payload, dict) else None,
                    ret_msg=payload.get("ret_msg") if isinstance(payload, dict) else None,
                )
                return None
            return payload
    except Exception as exc:
        logger.warning("moomoo_rest.request_failed", path=path, error=str(exc))
        return None


def _et_minutes(ts_str: str) -> int | None:
    if len(ts_str) < 16:
        return None
    try:
        return int(ts_str[11:13]) * 60 + int(ts_str[14:16])
    except ValueError:
        return None


async def fetch_moomoo_daily_bars(
    symbol: str,
    num: int = 260,
    settings: Settings | None = None,
) -> list[dict[str, Any]]:
    """Fetch up to ``num`` forward-adjusted daily OHLCV bars from Moomoo."""
    msym = _to_moomoo_symbol(symbol)
    path = f"/api/v1.0/quote/{msym}/cur-kline"
    qs = f"num={max(1, min(num, 370))}&ktype=2&autype=1"
    payload = await _moomoo_get(path, qs, settings=settings)
    if not payload:
        return []

    kl_list = (payload.get("data") or {}).get("kline_list") or []
    bars: list[dict[str, Any]] = []
    for item in kl_list:
        if not isinstance(item, dict):
            continue
        raw_date = str(item.get("date") or "")
        if len(raw_date) == 8 and raw_date.isdigit():
            ts_dt = datetime(
                int(raw_date[:4]),
                int(raw_date[4:6]),
                int(raw_date[6:8]),
                tzinfo=UTC,
            )
        elif item.get("time_key"):
            et_d = datetime.fromtimestamp(int(item["time_key"]) / 1000.0, tz=UTC).astimezone(_ET_TZ)
            ts_dt = datetime(et_d.year, et_d.month, et_d.day, tzinfo=UTC)
        else:
            continue
        o = item.get("open_price")
        h = item.get("high_price")
        lo = item.get("low_price")
        c = item.get("close_price")
        if o is None or h is None or lo is None or c is None:
            continue
        bars.append(
            {
                "ts": ts_dt,
                "o": round(float(o), 4),
                "h": round(float(h), 4),
                "l": round(float(lo), 4),
                "c": round(float(c), 4),
                "v": round(float(item.get("volume") or 0.0), 0),
            }
        )
    return bars


async def fetch_moomoo_intraday(
    symbol: str,
    interval: str = "5m",
    settings: Settings | None = None,
) -> tuple[
    list[dict[str, Any]],
    list[dict[str, Any]],
    list[dict[str, Any]],
    list[float],
    dict[str, Any] | None,
]:
    """Fetch latest regular-session intraday bars + 60m pre-market + post-market & prior day OHLC.

    Returns ``(regular_bars, premarket_60m_bars, postmarket_bars, warmup_closes, prev_day)``.
    Moomoo's ``time_key`` is bar-close aligned, so we subtract the bar period
    to produce bar-open ET ISO timestamps matching ``moomoo_ws`` and chart axes.
    """
    ktype = _KTYPE_MAP.get(interval, 6)
    period_sec = _PERIOD_SEC.get(interval, 300)
    msym = _to_moomoo_symbol(symbol)
    path = f"/api/v1.0/quote/{msym}/cur-kline"
    qs = f"num=370&ktype={ktype}&autype=1&extended_time=1"

    payload = await _moomoo_get(path, qs, settings=settings)
    if not payload:
        return [], [], [], [], None

    kl_list = (payload.get("data") or {}).get("kline_list") or []
    all_bars: list[dict[str, Any]] = []
    for item in kl_list:
        if not isinstance(item, dict):
            continue
        tk = item.get("time_key")
        o = item.get("open_price")
        h = item.get("high_price")
        lo = item.get("low_price")
        c = item.get("close_price")
        if tk is None or o is None or h is None or lo is None or c is None:
            continue
        start_sec = (int(tk) / 1000.0) - period_sec
        et_dt = datetime.fromtimestamp(start_sec, tz=UTC).astimezone(_ET_TZ)
        all_bars.append(
            {
                "t": et_dt.isoformat(),
                "o": round(float(o), 4),
                "h": round(float(h), 4),
                "l": round(float(lo), 4),
                "c": round(float(c), 4),
                "v": round(float(item.get("volume") or 0.0), 0),
            }
        )
    if not all_bars:
        return [], [], [], [], None

    regular_days = [
        str(b["t"])[:10]
        for b in all_bars
        if (m := _et_minutes(str(b["t"]))) is not None and 570 <= m < 960
    ]
    last_day = regular_days[-1] if regular_days else str(all_bars[-1]["t"])[:10]

    today_bars = [
        b
        for b in all_bars
        if str(b["t"])[:10] == last_day
        and (m := _et_minutes(str(b["t"]))) is not None
        and 570 <= m < 960
    ]
    premarket_bars = [
        b
        for b in all_bars
        if str(b["t"])[:10] == last_day
        and (m := _et_minutes(str(b["t"]))) is not None
        and 510 <= m < 570
    ]
    postmarket_bars = [
        b
        for b in all_bars
        if str(b["t"])[:10] == last_day
        and (m := _et_minutes(str(b["t"]))) is not None
        and 960 <= m < 1200
    ]
    prior_regular = [
        b
        for b in all_bars
        if str(b["t"])[:10] < last_day
        and (m := _et_minutes(str(b["t"]))) is not None
        and 570 <= m < 960
    ]

    warmup_closes = [float(b["c"]) for b in prior_regular[-30:]]
    prev_day: dict[str, Any] | None = None
    if prior_regular:
        prev_date = str(prior_regular[-1]["t"])[:10]
        prev_day_bars = [b for b in prior_regular if str(b["t"])[:10] == prev_date]
        if prev_day_bars:
            prev_day = {
                "date": prev_date,
                "o": float(prev_day_bars[0]["o"]),
                "h": max(float(b["h"]) for b in prev_day_bars),
                "l": min(float(b["l"]) for b in prev_day_bars),
                "c": float(prev_day_bars[-1]["c"]),
            }

    # For 1m late in the session, 370 bars may not reach yesterday; fetch exact prior daily OHLC.
    if prev_day is None:
        daily = await fetch_moomoo_daily_bars(symbol, num=5, settings=settings)
        prior_days = [
            b
            for b in daily
            if (b["ts"].strftime("%Y-%m-%d") if isinstance(b["ts"], datetime) else str(b["ts"])[:10])
            < last_day
        ]
        if prior_days:
            pd_bar = prior_days[-1]
            pd_date = (
                pd_bar["ts"].strftime("%Y-%m-%d")
                if isinstance(pd_bar["ts"], datetime)
                else str(pd_bar["ts"])[:10]
            )
            prev_day = {
                "date": pd_date,
                "o": float(pd_bar["o"]),
                "h": float(pd_bar["h"]),
                "l": float(pd_bar["l"]),
                "c": float(pd_bar["c"]),
            }

    return today_bars, premarket_bars, postmarket_bars, warmup_closes, prev_day


async def fetch_moomoo_multi_session_bars(
    symbol: str,
    interval: str = "15m",
    num: int = 160,
    settings: Settings | None = None,
) -> list[dict[str, Any]]:
    """Fetch multi-day regular-session 15m or 60m bars from Moomoo (for swing & MTF analysis)."""
    ktype = _KTYPE_MAP.get(interval, 7)
    period_sec = _PERIOD_SEC.get(interval, 900)
    msym = _to_moomoo_symbol(symbol)
    path = f"/api/v1.0/quote/{msym}/cur-kline"
    qs = f"num={max(20, min(num, 370))}&ktype={ktype}&autype=1&extended_time=0"

    payload = await _moomoo_get(path, qs, settings=settings)
    if not payload:
        return []
    kl_list = (payload.get("data") or {}).get("kline_list") or []
    bars: list[dict[str, Any]] = []
    for item in kl_list:
        if not isinstance(item, dict):
            continue
        tk = item.get("time_key")
        o = item.get("open_price")
        h = item.get("high_price")
        lo = item.get("low_price")
        c = item.get("close_price")
        if tk is None or o is None or h is None or lo is None or c is None:
            continue
        start_sec = (int(tk) / 1000.0) - period_sec
        et_dt = datetime.fromtimestamp(start_sec, tz=UTC).astimezone(_ET_TZ)
        bars.append(
            {
                "t": et_dt.isoformat(),
                "o": round(float(o), 4),
                "h": round(float(h), 4),
                "l": round(float(lo), 4),
                "c": round(float(c), 4),
                "v": round(float(item.get("volume") or 0.0), 0),
            }
        )
    return bars
