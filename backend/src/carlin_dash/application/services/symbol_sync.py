"""Shared on-demand symbol fetch (Tier 3) used by /watchlist and /stocks.

Any ticker that is not part of the precomputed snapshot pool is fetched from
Yahoo Finance on demand, persisted into ``market_snapshots`` and then reused by
every other module. The singleflight guard prevents a page with N widgets from
hammering the upstream with N identical requests.
"""

from typing import Any

from carlin_dash.adapters.providers.yahoo import YahooMarketProvider
from carlin_dash.application.singleflight import Singleflight
from carlin_dash.core.time import utc_now
from carlin_dash.domain.metrics import compute_ticker_levels

tier3_flight = Singleflight()


async def fetch_tier3_symbol(db: Any, symbol: str) -> dict[str, Any] | None:
    """Fetch one ticker's 1Y daily closes, compute levels, upsert the snapshot."""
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
            "ema20": lvl.ema20,
            "ma50": lvl.ma50,
            "ma200": lvl.ma200,
            "dist_ema20_pct": lvl.dist_ema20_pct,
            "dist_ma50_pct": lvl.dist_ma50_pct,
            "dist_ma200_pct": lvl.dist_ma200_pct,
            "vol_ratio_5_20": lvl.vol_ratio_5_20,
        },
        "sparkline_30d": lvl.sparkline_30d,
        "updated_at": now,
    }
    await db["market_snapshots"].update_one({"symbol": symbol}, {"$set": doc}, upsert=True)
    return doc
