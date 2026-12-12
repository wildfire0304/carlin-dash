import re
from functools import partial
from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel

from carlin_dash.adapters.providers.yahoo import YahooMarketProvider
from carlin_dash.application.singleflight import Singleflight
from carlin_dash.core.time import utc_now
from carlin_dash.domain.metrics import compute_ticker_levels

router = APIRouter(prefix="/watchlist", tags=["watchlist"])
_tier3_flight = Singleflight()
_TICKER_RE = re.compile(r"^[A-Z0-9.\-^=]{1,12}$")


class WatchlistItemDTO(BaseModel):
    symbol: str
    name: str
    sector_cn: str
    price: float
    change_pct: float | None
    ret_1w_pct: float | None
    ret_1m_pct: float | None
    high_52w: float
    low_52w: float
    range_52w_pos_pct: float
    drawdown_52w_pct: float
    ma50: float | None
    ma200: float | None
    dist_ma50_pct: float | None
    dist_ma200_pct: float | None
    market_cap: float | None
    sparkline_30d: list[float]
    as_of_date: str


class WatchlistQuotesResponse(BaseModel):
    items: list[WatchlistItemDTO]
    missing_symbols: list[str]


class SymbolSuggestionDTO(BaseModel):
    symbol: str
    name: str
    sector_cn: str


class SymbolSearchResponse(BaseModel):
    results: list[SymbolSuggestionDTO]


def _doc_to_item(d: dict[str, Any]) -> WatchlistItemDTO:
    lvls = d.get("levels") or {}
    rets = d.get("returns") or {}
    price = float(d["quote"]["price"])
    hi = float(lvls["high_52w"])
    lo = float(lvls["low_52w"])
    pos_pct = round(((price - lo) / (hi - lo)) * 100.0, 1) if hi > lo else 50.0
    pos_pct = max(0.0, min(100.0, pos_pct))

    return WatchlistItemDTO(
        symbol=d["symbol"],
        name=d.get("name") or d["symbol"],
        sector_cn=d.get("sector_cn") or d.get("gics_sector_cn") or "其他",
        price=price,
        change_pct=d["quote"].get("change_pct"),
        ret_1w_pct=rets.get("w1"),
        ret_1m_pct=rets.get("m1"),
        high_52w=hi,
        low_52w=lo,
        range_52w_pos_pct=pos_pct,
        drawdown_52w_pct=float(lvls["drawdown_52w_pct"]),
        ma50=lvls.get("ma50"),
        ma200=lvls.get("ma200"),
        dist_ma50_pct=lvls.get("dist_ma50_pct"),
        dist_ma200_pct=lvls.get("dist_ma200_pct"),
        market_cap=d.get("market_cap"),
        sparkline_30d=d.get("sparkline_30d", []),
        as_of_date=d.get("as_of_date", ""),
    )


async def _fetch_tier3_symbol(db: Any, symbol: str) -> dict[str, Any] | None:
    provider = YahooMarketProvider(chunk_size=1, chunk_delay_sec=0.0)
    batch = await provider.fetch_daily_closes([symbol], period="1y")
    closes = batch.closes_by_symbol.get(symbol)
    if not closes:
        return None
    vols = batch.volumes_by_symbol.get(symbol)
    lvl = compute_ticker_levels(closes, vols)
    caps = await provider.fetch_market_caps([symbol])
    now = utc_now()
    doc: dict[str, Any] = {
        "symbol": symbol,
        "name": symbol,
        "name_cn": symbol,
        "category": "equity",
        "sector": None,
        "sector_cn": "自选扩展",
        "market_cap": caps.get(symbol),
        "as_of_date": batch.latest_date_by_symbol.get(symbol, now.strftime("%Y-%m-%d")),
        "quote": {
            "price": lvl.latest_close,
            "prev_close": lvl.prev_close,
            "change_pct": lvl.change_pct,
            "fetched_at": now,
        },
        "returns": {"w1": lvl.ret_1w_pct, "m1": lvl.ret_1m_pct, "m3": lvl.ret_3m_pct},
        "levels": {
            "high_52w": lvl.high_52w,
            "low_52w": lvl.low_52w,
            "drawdown_52w_pct": lvl.drawdown_52w_pct,
            "ma50": lvl.ma50,
            "ma200": lvl.ma200,
            "dist_ma50_pct": lvl.dist_ma50_pct,
            "dist_ma200_pct": lvl.dist_ma200_pct,
            "vol_ratio_5_20": lvl.vol_ratio_5_20,
        },
        "sparkline_30d": lvl.sparkline_30d,
        "updated_at": now,
    }
    await db["market_snapshots"].update_one({"symbol": symbol}, {"$set": doc}, upsert=True)
    return doc


@router.get(
    "/quotes",
    response_model=WatchlistQuotesResponse,
    operation_id="getWatchlistQuotes",
)
async def get_watchlist_quotes(
    request: Request,
    symbols: str = Query(default="", description="Comma-separated ticker symbols"),
) -> WatchlistQuotesResponse:
    mongo = getattr(request.app.state, "mongo", None)
    if mongo is None:
        raise HTTPException(status_code=503, detail="Database unavailable")

    requested = [
        s.strip().upper()
        for s in symbols.split(",")
        if s.strip() and _TICKER_RE.match(s.strip().upper())
    ]
    unique_syms = list(dict.fromkeys(requested))[:50]
    if not unique_syms:
        return WatchlistQuotesResponse(items=[], missing_symbols=[])

    cursor = mongo.db["market_snapshots"].find({"symbol": {"$in": unique_syms}})
    found: dict[str, dict[str, Any]] = {d["symbol"]: d async for d in cursor}

    missing: list[str] = []
    for sym in unique_syms:
        if sym not in found:
            fetched = await _tier3_flight.do(
                f"tier3:{sym}", partial(_fetch_tier3_symbol, mongo.db, sym)
            )
            if fetched is not None:
                found[sym] = fetched
            else:
                missing.append(sym)

    items = [_doc_to_item(found[s]) for s in unique_syms if s in found]
    return WatchlistQuotesResponse(items=items, missing_symbols=missing)


@router.get(
    "/search",
    response_model=SymbolSearchResponse,
    operation_id="searchWatchlistSymbols",
)
async def search_watchlist_symbols(
    request: Request,
    q: str = Query(default="", min_length=1, max_length=32),
) -> SymbolSearchResponse:
    mongo = getattr(request.app.state, "mongo", None)
    if mongo is None:
        raise HTTPException(status_code=503, detail="Database unavailable")

    escaped = re.escape(q.strip())
    cursor = (
        mongo.db["market_snapshots"]
        .find(
            {
                "category": "equity",
                "$or": [
                    {"symbol": {"$regex": f"^{escaped}", "$options": "i"}},
                    {"name": {"$regex": escaped, "$options": "i"}},
                ],
            },
            {"symbol": 1, "name": 1, "sector_cn": 1, "gics_sector_cn": 1, "market_cap": 1},
        )
        .sort("market_cap", -1)
        .limit(10)
    )
    results = [
        SymbolSuggestionDTO(
            symbol=d["symbol"],
            name=d.get("name") or d["symbol"],
            sector_cn=d.get("sector_cn") or d.get("gics_sector_cn") or "美股",
        )
        async for d in cursor
    ]
    return SymbolSearchResponse(results=results)
