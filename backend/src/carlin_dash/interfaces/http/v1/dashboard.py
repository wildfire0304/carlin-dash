import asyncio
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from zoneinfo import ZoneInfo

import yfinance as yf
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from carlin_dash.application.services.sync_overview import (
    DashboardOverviewResponse,
    OverviewSyncService,
    SyncResultResponse,
)
from carlin_dash.application.singleflight import Singleflight

router = APIRouter(prefix="/dashboard", tags=["dashboard"])
_sync_flight = Singleflight()
_live_flight = Singleflight()

_BENCH_SYMBOLS = [
    "^GSPC",
    "^IXIC",
    "^RUI",
    "^VIX",
    "^TNX",
    "DX-Y.NYB",
    "GC=F",
    "BTC-USD",
    "ES=F",
    "NQ=F",
    "RTY=F",
]
_FUTURES_PROXY: dict[str, tuple[str, str]] = {
    "^GSPC": ("ES=F", "标普期货"),
    "^IXIC": ("NQ=F", "纳指期货"),
    "^RUI": ("RTY=F", "罗素期货"),
}
_LIVE_CACHE_TTL_SEC = 30.0
_live_cache: tuple[float, "LiveBenchmarksResponse"] | None = None


class LiveBenchmarkQuoteDTO(BaseModel):
    symbol: str
    price: float
    change_pct: float | None = None
    proxy_symbol: str | None = None
    proxy_label: str | None = None
    proxy_price: float | None = None
    proxy_change_pct: float | None = None


class LiveBenchmarksResponse(BaseModel):
    updated_at: datetime
    session: str
    items: dict[str, LiveBenchmarkQuoteDTO]


def _us_market_session(now_utc: datetime) -> str:
    et = now_utc.astimezone(ZoneInfo("America/New_York"))
    if et.weekday() >= 5:
        return "closed"
    hm = et.hour * 60 + et.minute
    if 240 <= hm < 570:
        return "pre"
    if 570 <= hm < 960:
        return "regular"
    if 960 <= hm < 1200:
        return "post"
    return "closed"


def _fetch_one_fast_info(sym: str) -> tuple[str, float | None, float | None]:
    try:
        fi = yf.Ticker(sym).fast_info
        lp = fi.get("lastPrice")
        pc = fi.get("previousClose") or fi.get("regularMarketPreviousClose")
        if lp is None:
            return sym, None, None
        price = float(lp)
        chg = ((price - float(pc)) / float(pc) * 100.0) if pc and float(pc) > 0 else None
        return sym, round(price, 4), round(chg, 2) if chg is not None else None
    except Exception:
        return sym, None, None


def _fetch_live_benchmarks_sync() -> LiveBenchmarksResponse:
    now = datetime.now(UTC)
    session = _us_market_session(now)
    with ThreadPoolExecutor(max_workers=len(_BENCH_SYMBOLS)) as pool:
        results = list(pool.map(_fetch_one_fast_info, _BENCH_SYMBOLS))

    raw: dict[str, tuple[float | None, float | None]] = {
        sym: (price, chg) for sym, price, chg in results
    }
    items: dict[str, LiveBenchmarkQuoteDTO] = {}
    for sym in _BENCH_SYMBOLS[:8]:
        price, chg = raw.get(sym, (None, None))
        if price is None:
            continue
        dto = LiveBenchmarkQuoteDTO(symbol=sym, price=price, change_pct=chg)
        if session != "regular" and sym in _FUTURES_PROXY:
            psym, plabel = _FUTURES_PROXY[sym]
            pprice, pchg = raw.get(psym, (None, None))
            if pprice is not None:
                prefix = "盘前" if session == "pre" else "盘后" if session == "post" else "期货"
                dto.proxy_symbol = psym
                dto.proxy_label = f"{prefix} {plabel}"
                dto.proxy_price = pprice
                dto.proxy_change_pct = pchg
        items[sym] = dto
    return LiveBenchmarksResponse(updated_at=now, session=session, items=items)


@router.get(
    "/benchmarks/live",
    response_model=LiveBenchmarksResponse,
    operation_id="getLiveBenchmarks",
)
async def get_live_benchmarks() -> LiveBenchmarksResponse:
    global _live_cache
    now_mono = time.monotonic()
    if _live_cache is not None and (now_mono - _live_cache[0]) < _LIVE_CACHE_TTL_SEC:
        return _live_cache[1]

    async def _refresh() -> LiveBenchmarksResponse:
        global _live_cache
        res = await asyncio.to_thread(_fetch_live_benchmarks_sync)
        _live_cache = (time.monotonic(), res)
        return res

    return await _live_flight.do("benchmarks_live", _refresh)


def _get_service(request: Request) -> OverviewSyncService:
    mongo = getattr(request.app.state, "mongo", None)
    if mongo is None:
        raise HTTPException(status_code=503, detail="Database unavailable")
    return OverviewSyncService(mongo.db)


@router.get(
    "/overview",
    response_model=DashboardOverviewResponse,
    operation_id="getDashboardOverview",
)
async def get_dashboard_overview(request: Request) -> DashboardOverviewResponse:
    service = _get_service(request)
    return await service.get_overview()


@router.post(
    "/sync",
    response_model=SyncResultResponse,
    operation_id="triggerDashboardSync",
)
async def trigger_dashboard_sync(request: Request) -> SyncResultResponse:
    service = _get_service(request)
    return await _sync_flight.do("overview_sync", service.sync_all)
