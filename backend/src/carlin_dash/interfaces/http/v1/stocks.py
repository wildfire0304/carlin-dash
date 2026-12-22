"""Unified stock detail endpoint backing the /stock/:symbol page (P1-12a).

Design notes
------------
* **One request per page.** The whole Tab 1 payload (quote, levels, quad signal,
  valuation, analyst targets, 1Y OHLCV bars, peers) ships in a single response so
  the page has no request waterfall.
* **Bars are the source of truth when present.** ``daily_bars`` is the project's
  time-series collection; it is empty in the current dataset, so bars are fetched
  from Yahoo on first view and cached for 6h. When bars exist, every price/level
  on the page is recomputed from them so the chart overlays and the printed MA
  values can never disagree. Snapshot values remain the fallback.
* **Zero-cost upstream.** One ``Ticker.history`` call + one ``Ticker.info`` call,
  both guarded by singleflight and persisted, so a refresh storm costs nothing.
"""

import asyncio
import contextlib
import re
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

import structlog
import yfinance as yf
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from carlin_dash.adapters.providers.moomoo_rest import (
    fetch_moomoo_daily_bars,
    fetch_moomoo_intraday,
    fetch_moomoo_multi_session_bars,
    is_moomoo_configured,
)
from carlin_dash.adapters.providers.seed_loader import load_ai_chain_config
from carlin_dash.adapters.providers.yfinance_financials import fetch_yfinance_financials
from carlin_dash.application.services.quote_view import (
    QuoteDTO,
    hydrate_quotes,
    resolve_quote_dto,
)
from carlin_dash.application.services.symbol_sync import fetch_tier3_symbol, tier3_flight
from carlin_dash.application.singleflight import Singleflight
from carlin_dash.core.time import ensure_utc, utc_now
from carlin_dash.domain.market_session import current_ext_quote, current_us_session
from carlin_dash.domain.metrics import (
    MaStructure,
    SignalBadgeKind,
    classify_adx,
    classify_ma_structure,
    classify_rsi,
    compute_adx,
    compute_rsi,
    compute_ticker_levels,
)
from carlin_dash.domain.price_action import (
    IntradayBpaKind,
    MarketStructureKind,
    PriceActionProfile,
    PriceZone,
    compute_price_action_profile,
    detect_intraday_bpa,
    structure_badge,
    summarize_price_action_from_closes,
)
from carlin_dash.interfaces.http.v1.screener import CORE_LEADER_SYMBOLS
from carlin_dash.interfaces.http.v1.watchlist import _compute_insider_window

logger = structlog.get_logger(__name__)
router = APIRouter(prefix="/stocks", tags=["stocks"])

_TICKER_RE = re.compile(r"^[A-Z0-9.\-^=]{1,12}$")
BARS_TTL = timedelta(hours=6)
PROFILE_TTL = timedelta(hours=12)
FINANCIALS_TTL = timedelta(hours=12)
PEER_LIMIT = 8
_financials_flight = Singleflight()

InsiderWindowStatus = Literal["blackout", "approaching", "open", "unknown"]

_RECOMMENDATION_CN: dict[str, str] = {
    "strong_buy": "强力买入",
    "buy": "买入",
    "hold": "中性持有",
    "underperform": "跑输大盘",
    "sell": "卖出",
    "none": "无覆盖",
}


class BarDTO(BaseModel):
    t: str
    o: float
    h: float
    l: float  # noqa: E741 - conventional OHLCV key, consumed verbatim by the chart
    c: float
    v: float


class ProfileDTO(BaseModel):
    sector: str | None = None
    industry: str | None = None
    summary: str | None = None
    beta: float | None = None
    dividend_yield_pct: float | None = None
    avg_volume: float | None = None
    short_pct_float: float | None = None
    short_ratio: float | None = None
    forward_pe: float | None = None
    trailing_pe: float | None = None
    price_to_sales: float | None = None
    revenue_growth_pct: float | None = None
    earnings_growth_pct: float | None = None
    gross_margin_pct: float | None = None
    profit_margin_pct: float | None = None
    roe_pct: float | None = None
    debt_to_equity: float | None = None
    trailing_eps: float | None = None


class AnalystDTO(BaseModel):
    recommendation_key: str | None = None
    recommendation_cn: str = "无覆盖"
    num_analysts: int | None = None
    target_low: float | None = None
    target_mean: float | None = None
    target_high: float | None = None
    target_median: float | None = None
    upside_pct: float | None = None


class PeerDTO(BaseModel):
    symbol: str
    name: str
    price: float
    change_pct: float | None = None
    ret_1m_pct: float | None = None
    dist_ema20_pct: float | None = None
    dist_ma50_pct: float | None = None
    drawdown_52w_pct: float | None = None
    market_cap: float | None = None


class StockDetailResponse(BaseModel):
    symbol: str
    name: str
    sector_key: str | None = None
    sector_cn: str
    gics_sector_cn: str | None = None
    ai_chain_stage_cn: str | None = None
    ai_chain_subsector_cn: str | None = None
    is_core_leader: bool = False

    price: float
    prev_close: float | None = None
    change_pct: float | None = None
    as_of_date: str
    market_cap: float | None = None
    ext_session: Literal["pre", "post", "overnight"] | None = None
    ext_price: float | None = None
    ext_change_pct: float | None = None
    quote: QuoteDTO

    high_52w: float
    low_52w: float
    range_52w_pos_pct: float
    drawdown_52w_pct: float
    ema20: float | None = None
    ma50: float | None = None
    ma200: float | None = None
    dist_ema20_pct: float | None = None
    dist_ma50_pct: float | None = None
    dist_ma200_pct: float | None = None
    vol_ratio: float | None = None

    ret_1w_pct: float | None = None
    ret_1m_pct: float | None = None
    ret_3m_pct: float | None = None
    rs_vs_qqq_1m: float | None = None

    adx14: float | None = None
    adx14_label: str = "—"
    rsi14: float | None = None
    rsi14_label: str = "—"
    ma_structure: MaStructure = "consolidation"
    ma_structure_cn: str = "震荡整理"
    signal_kind: SignalBadgeKind = "neutral"
    signal_label: str = "震荡"

    next_earnings_date: str | None = None
    days_to_earnings: int | None = None
    insider_window: InsiderWindowStatus = "unknown"
    insider_window_cn: str = "—"

    profile: ProfileDTO = ProfileDTO()
    analyst: AnalystDTO = AnalystDTO()
    price_action: "PriceActionDTO | None" = None
    bars: list[BarDTO] = []
    bars_source: Literal["cache", "live", "none"] = "none"
    bars_pending: bool = False
    peers: list[PeerDTO] = []


class PriceZoneDTO(BaseModel):
    kind: Literal["bullish", "bearish"]
    bottom: float
    top: float
    formed_date: str | None = None
    dist_pct: float
    strength: float | None = None


class VolumeProfileDTO(BaseModel):
    poc: float
    vah: float
    val: float
    dist_poc_pct: float
    lookback_days: int


class RateStatDTO(BaseModel):
    rate_pct: float | None = None
    samples: int = 0


class PriceActionStatsDTO(BaseModel):
    breakout_5d: RateStatDTO
    fakeout_reclaim: RateStatDTO
    gap_fill_5d: RateStatDTO
    ema20_bounce: RateStatDTO
    avg_daily_range_pct: float | None = None


class IntradayBpaSignalDTO(BaseModel):
    t: str
    bar_index: int
    kind: IntradayBpaKind
    label: str
    direction: Literal["bullish", "bearish"]
    price: float
    stop_loss: float
    target_2r: float
    ema20: float | None = None
    ref_level: float | None = None
    quality: Literal["strong", "normal"] = "normal"
    summary: str


class PriceActionDTO(BaseModel):
    structure: MarketStructureKind
    structure_cn: str
    last_break_level: float | None = None
    last_break_date: str | None = None
    volume_profile: VolumeProfileDTO | None = None
    nearest_bullish_ob: PriceZoneDTO | None = None
    nearest_bearish_ob: PriceZoneDTO | None = None
    nearest_bullish_fvg: PriceZoneDTO | None = None
    nearest_bearish_fvg: PriceZoneDTO | None = None
    stats: PriceActionStatsDTO
    dna_tags: list[str] = []
    active_signals: list[str] = []
    sample_bars: int = 0
    pullback_signals: list[IntradayBpaSignalDTO] = []


class StockPriceActionResponse(BaseModel):
    symbol: str
    price_action: PriceActionDTO | None = None
    bars_source: Literal["cache", "live", "none"] = "none"


StockDetailResponse.model_rebuild()


class DailyBarsResponse(BaseModel):
    symbol: str
    bars: list[BarDTO]
    source: Literal["cache", "live", "none"]


_bg_stock_tasks: set[asyncio.Task[Any]] = set()


def _num(raw: Any, *, pct: bool = False, digits: int = 2) -> float | None:
    """Coerce an upstream value into a sane float, optionally as a percentage."""
    if not isinstance(raw, (int, float)) or isinstance(raw, bool):
        return None
    val = float(raw)
    if val != val or val in (float("inf"), float("-inf")):
        return None
    if pct:
        val *= 100.0
    return round(val, digits)


def _pct_field(raw: Any, *, ceiling: float, scale: bool = False) -> float | None:
    """Normalize a Yahoo percentage field and reject implausible values.

    ``dividendYield`` already arrives as a percentage (KO -> 2.25), while
    ``shortPercentOfFloat`` arrives as a fraction (0.0144) — hence ``scale``.
    Anything above ``ceiling`` is upstream noise, not a real yield.
    """
    val = _num(raw, pct=scale)
    if val is None or val < 0 or val > ceiling:
        return None
    return val


def _fetch_bars_sync(symbol: str) -> list[dict[str, Any]]:
    """Pull 1Y daily OHLCV for one ticker. Runs in a worker thread."""
    try:
        hist = yf.Ticker(symbol).history(period="1y", interval="1d", auto_adjust=False)
    except Exception as exc:  # upstream flakiness must never 500 the page
        logger.warning("stocks.bars_failed", symbol=symbol, error=str(exc))
        return []
    if hist is None or hist.empty:
        return []

    bars: list[dict[str, Any]] = []
    for idx, row in hist.iterrows():
        try:
            o = float(row["Open"])
            h = float(row["High"])
            lo = float(row["Low"])
            c = float(row["Close"])
        except (KeyError, TypeError, ValueError):
            continue
        if any(v != v or v <= 0 for v in (o, h, lo, c)):
            continue
        vol_raw = row.get("Volume", 0.0)
        vol = float(vol_raw) if isinstance(vol_raw, (int, float)) else 0.0
        ts = idx.to_pydatetime() if hasattr(idx, "to_pydatetime") else idx
        if not isinstance(ts, datetime):
            continue
        if ts.tzinfo is not None:
            ts = ts.astimezone(UTC).replace(tzinfo=None)
        bars.append(
            {
                "ts": ts,
                "o": round(o, 4),
                "h": round(h, 4),
                "l": round(lo, 4),
                "c": round(c, 4),
                "v": round(vol, 2),
            }
        )
    return bars


def _fetch_profile_sync(symbol: str) -> dict[str, Any]:
    """Pull the focused ``Ticker.info`` subset used by the detail page."""
    try:
        info = yf.Ticker(symbol).info or {}
    except Exception as exc:
        logger.warning("stocks.profile_failed", symbol=symbol, error=str(exc))
        return {}

    summary = info.get("longBusinessSummary")
    if isinstance(summary, str):
        summary = summary.strip() or None
        if summary and len(summary) > 900:
            summary = f"{summary[:900].rsplit(' ', 1)[0]}…"

    profile: dict[str, Any] = {
        "sector": info.get("sector") or None,
        "industry": info.get("industry") or None,
        "summary": summary,
        "beta": _num(info.get("beta")),
        "dividend_yield_pct": _pct_field(info.get("dividendYield"), ceiling=25.0),
        "avg_volume": _num(info.get("averageVolume"), digits=0),
        "short_pct_float": _pct_field(info.get("shortPercentOfFloat"), ceiling=100.0, scale=True),
        "short_ratio": _num(info.get("shortRatio")),
        "forward_pe": _num(info.get("forwardPE")),
        "trailing_pe": _num(info.get("trailingPE")),
        "price_to_sales": _num(info.get("priceToSalesTrailing12Months")),
        "revenue_growth_pct": _num(info.get("revenueGrowth"), pct=True),
        "earnings_growth_pct": _num(info.get("earningsGrowth"), pct=True),
        "gross_margin_pct": _num(info.get("grossMargins"), pct=True),
        "profit_margin_pct": _num(info.get("profitMargins"), pct=True),
        "roe_pct": _num(info.get("returnOnEquity"), pct=True),
        "debt_to_equity": _num(info.get("debtToEquity")),
        "trailing_eps": _num(info.get("trailingEps")),
    }

    rec_key = info.get("recommendationKey")
    rec_key = rec_key if isinstance(rec_key, str) else None
    num_analysts = info.get("numberOfAnalystOpinions")
    analyst: dict[str, Any] = {
        "recommendation_key": rec_key,
        "recommendation_cn": _RECOMMENDATION_CN.get(rec_key or "", "无覆盖"),
        "num_analysts": int(num_analysts)
        if isinstance(num_analysts, (int, float)) and num_analysts > 0
        else None,
        "target_low": _num(info.get("targetLowPrice")),
        "target_mean": _num(info.get("targetMeanPrice")),
        "target_high": _num(info.get("targetHighPrice")),
        "target_median": _num(info.get("targetMedianPrice")),
    }
    return {"profile": profile, "analyst": analyst}


async def _load_bars(
    db: Any,
    symbol: str,
    min_as_of_date: str | None = None,
    *,
    allow_live: bool = True,
) -> tuple[list[dict[str, Any]], str]:
    """Return (bars, source) with a 6h Mongo cache in ``daily_bars``."""
    cached = (
        await db["daily_bars"]
        .find({"symbol": symbol})
        .sort("ts", 1)
        .to_list(length=400)
    )
    use_moomoo = is_moomoo_configured()
    now_dt = utc_now()
    session_now, _ = current_us_session(now_dt)
    bars_ttl = timedelta(minutes=5) if (use_moomoo and session_now == "regular") else BARS_TTL
    if cached:
        fetched_at = cached[-1].get("fetched_at")
        ts_val = cached[-1].get("ts")
        cached_provider = cached[-1].get("provider")
        last_bar_date = (
            ts_val.strftime("%Y-%m-%d")
            if isinstance(ts_val, datetime)
            else str(ts_val or "")[:10]
        )
        target_date = str(min_as_of_date or "")[:10]
        is_date_fresh = not target_date or last_bar_date >= target_date
        provider_ok = (not use_moomoo) or (cached_provider == "moomoo")
        if (
            provider_ok
            and is_date_fresh
            and isinstance(fetched_at, datetime)
            and (now_dt - ensure_utc(fetched_at)) < bars_ttl
        ):
            return cached, "cache"
        if not allow_live:
            return cached, "cache"

    if not allow_live:
        return [], "none"

    fresh: list[dict[str, Any]] = []
    provider_tag = "yahoo"
    if use_moomoo:
        fresh = await fetch_moomoo_daily_bars(symbol, num=260)
        if fresh:
            provider_tag = "moomoo"
    if not fresh:
        fresh = await asyncio.to_thread(_fetch_bars_sync, symbol)
    if not fresh:
        return cached, "cache" if cached else "none"

    now = utc_now()
    docs = [{**bar, "symbol": symbol, "provider": provider_tag, "fetched_at": now} for bar in fresh]
    try:
        await db["daily_bars"].delete_many({"symbol": symbol})
        await db["daily_bars"].insert_many(docs)
    except Exception as exc:  # cache write is best-effort, never fatal
        logger.warning("stocks.bars_cache_write_failed", symbol=symbol, error=str(exc))
    return docs, "live"


def _levels_from_bars(bars: list[dict[str, Any]]) -> Any:
    closes = [float(b["c"]) for b in bars]
    volumes = [float(b["v"]) for b in bars]
    return compute_ticker_levels(closes, volumes)


def _zone_to_dto(z: PriceZone | None) -> PriceZoneDTO | None:
    if z is None:
        return None
    return PriceZoneDTO(
        kind=z.kind,
        bottom=z.bottom,
        top=z.top,
        formed_date=z.formed_date,
        dist_pct=z.dist_pct,
        strength=z.strength,
    )


def _price_action_to_dto(pa: PriceActionProfile) -> PriceActionDTO:
    vp = pa.volume_profile
    return PriceActionDTO(
        structure=pa.structure,
        structure_cn=pa.structure_cn,
        last_break_level=pa.last_break_level,
        last_break_date=pa.last_break_date,
        volume_profile=VolumeProfileDTO(
            poc=vp.poc,
            vah=vp.vah,
            val=vp.val,
            dist_poc_pct=vp.dist_poc_pct,
            lookback_days=vp.lookback_days,
        )
        if vp is not None
        else None,
        nearest_bullish_ob=_zone_to_dto(pa.nearest_bullish_ob),
        nearest_bearish_ob=_zone_to_dto(pa.nearest_bearish_ob),
        nearest_bullish_fvg=_zone_to_dto(pa.nearest_bullish_fvg),
        nearest_bearish_fvg=_zone_to_dto(pa.nearest_bearish_fvg),
        stats=PriceActionStatsDTO(
            breakout_5d=RateStatDTO(
                rate_pct=pa.stats.breakout_5d.rate_pct,
                samples=pa.stats.breakout_5d.samples,
            ),
            fakeout_reclaim=RateStatDTO(
                rate_pct=pa.stats.fakeout_reclaim.rate_pct,
                samples=pa.stats.fakeout_reclaim.samples,
            ),
            gap_fill_5d=RateStatDTO(
                rate_pct=pa.stats.gap_fill_5d.rate_pct,
                samples=pa.stats.gap_fill_5d.samples,
            ),
            ema20_bounce=RateStatDTO(
                rate_pct=pa.stats.ema20_bounce.rate_pct,
                samples=pa.stats.ema20_bounce.samples,
            ),
            avg_daily_range_pct=pa.stats.avg_daily_range_pct,
        ),
        dna_tags=pa.dna_tags,
        active_signals=pa.active_signals,
        sample_bars=pa.sample_bars,
        pullback_signals=[
            IntradayBpaSignalDTO(
                t=s.t,
                bar_index=s.bar_index,
                kind=s.kind,
                label=s.label,
                direction=s.direction,
                price=s.price,
                stop_loss=s.stop_loss,
                target_2r=s.target_2r,
                ema20=s.ema20,
                ref_level=s.ref_level,
                quality=s.quality,
                summary=s.summary,
            )
            for s in pa.pullback_signals
        ],
    )


def _price_action_from_bars(bars: list[dict[str, Any]]) -> PriceActionDTO | None:
    if len(bars) < 20:
        return None
    dates = [
        b["ts"].strftime("%Y-%m-%d")
        if isinstance(b.get("ts"), datetime)
        else str(b.get("ts") or "")[:10]
        for b in bars
    ]
    pa = compute_price_action_profile(
        opens=[float(b["o"]) for b in bars],
        highs=[float(b["h"]) for b in bars],
        lows=[float(b["l"]) for b in bars],
        closes=[float(b["c"]) for b in bars],
        volumes=[float(b.get("v") or 0.0) for b in bars],
        dates=dates,
    )
    return _price_action_to_dto(pa)


def _bars_to_dto(bars: list[dict[str, Any]]) -> list[BarDTO]:
    out: list[BarDTO] = []
    for b in bars:
        ts = b.get("ts")
        day = ts.strftime("%Y-%m-%d") if isinstance(ts, datetime) else str(ts)[:10]
        out.append(
            BarDTO(
                t=day,
                o=float(b["o"]),
                h=float(b["h"]),
                l=float(b["l"]),
                c=float(b["c"]),
                v=float(b.get("v") or 0.0),
            )
        )
    return out


async def _load_profile(
    db: Any,
    symbol: str,
    doc: dict[str, Any],
    *,
    allow_live: bool = True,
) -> dict[str, Any]:
    """Return cached profile/analyst blobs, refreshing at most every 12h."""
    profile_at = doc.get("profile_at")
    cached_profile = doc.get("profile")
    cached_analyst = doc.get("analyst")
    fresh = (
        isinstance(profile_at, datetime)
        and (utc_now() - ensure_utc(profile_at)) < PROFILE_TTL
        and isinstance(cached_profile, dict)
        and bool(cached_profile)
    )
    if fresh:
        return {"profile": cached_profile, "analyst": cached_analyst or {}}

    if not allow_live:
        # Warm profile in background without blocking initial page render
        async def _bg_warm() -> None:
            with contextlib.suppress(Exception):
                await _load_profile(db, symbol, doc, allow_live=True)

        task = asyncio.create_task(_bg_warm())
        _bg_stock_tasks.add(task)
        task.add_done_callback(_bg_stock_tasks.discard)
        return {"profile": cached_profile or {}, "analyst": cached_analyst or {}}

    fetched = await tier3_flight.do(
        f"profile:{symbol}", lambda: asyncio.to_thread(_fetch_profile_sync, symbol)
    )
    if not fetched:
        return {"profile": cached_profile or {}, "analyst": cached_analyst or {}}

    update = {
        "profile": fetched["profile"],
        "analyst": fetched["analyst"],
        "profile_at": utc_now(),
    }
    await db["market_snapshots"].update_one({"symbol": symbol}, {"$set": update})
    return fetched


def _build_peer(d: dict[str, Any]) -> PeerDTO:
    quote = d.get("quote") or {}
    levels = d.get("levels") or {}
    returns = d.get("returns") or {}
    return PeerDTO(
        symbol=str(d["symbol"]),
        name=str(d.get("name") or d["symbol"]),
        price=float(quote.get("price") or 0.0),
        change_pct=_num(quote.get("change_pct")),
        ret_1m_pct=_num(returns.get("m1")),
        dist_ema20_pct=_num(levels.get("dist_ema20_pct")),
        dist_ma50_pct=_num(levels.get("dist_ma50_pct")),
        drawdown_52w_pct=_num(levels.get("drawdown_52w_pct")),
        market_cap=_num(d.get("market_cap")),
    )


async def _load_peers(db: Any, symbol: str, doc: dict[str, Any]) -> list[PeerDTO]:
    sector = doc.get("sector")
    query: dict[str, Any] = {"category": "equity", "symbol": {"$ne": symbol}}
    if sector:
        query["sector"] = sector
    elif doc.get("gics_sector"):
        query["gics_sector"] = doc["gics_sector"]
    else:
        return []

    cursor = (
        db["market_snapshots"]
        .find(
            query,
            {"symbol": 1, "name": 1, "quote": 1, "levels": 1, "returns": 1, "market_cap": 1},
        )
        .sort("market_cap", -1)
        .limit(PEER_LIMIT)
    )
    return [_build_peer(d) async for d in cursor]


def _ai_chain_lookup(symbol: str) -> tuple[str | None, str | None]:
    """Resolve (stage_cn, subsector_cn) from the curated AI-chain taxonomy."""
    cfg = load_ai_chain_config()
    for stage in cfg.stages:
        for sub in stage.subsectors:
            if symbol in sub.symbols:
                return stage.name_cn, sub.name_cn
    return None, None


@router.get(
    "/{symbol}",
    response_model=StockDetailResponse,
    operation_id="getStockDetail",
)
async def get_stock_detail(request: Request, symbol: str) -> StockDetailResponse:
    """Return the full Tab 1 payload for one ticker."""
    mongo = getattr(request.app.state, "mongo", None)
    if mongo is None:
        raise HTTPException(status_code=503, detail="Database unavailable")

    sym = symbol.strip().upper()
    if not _TICKER_RE.match(sym):
        raise HTTPException(status_code=400, detail="Invalid ticker symbol")

    doc = await mongo.db["market_snapshots"].find_one({"symbol": sym})
    if doc is None:
        doc = await tier3_flight.do(f"tier3:{sym}", lambda: fetch_tier3_symbol(mongo.db, sym))
    if doc is None:
        raise HTTPException(status_code=404, detail=f"Unknown symbol: {sym}")

    (bars, bars_source), qqq_doc, blob, peers = await asyncio.gather(
        _load_bars(
            mongo.db,
            sym,
            min_as_of_date=doc.get("as_of_date"),
            allow_live=True,
        ),
        mongo.db["market_snapshots"].find_one({"symbol": "QQQ"}, {"returns": 1}),
        _load_profile(mongo.db, sym, doc, allow_live=False),
        _load_peers(mongo.db, sym, doc),
    )
    lvl = _levels_from_bars(bars) if bars else None

    now_q = utc_now()
    await hydrate_quotes(mongo.db, [doc], now_q, ext_timeout=2.5)

    quote = doc.get("quote") or {}
    levels = doc.get("levels") or {}
    returns = doc.get("returns") or {}
    ext = current_ext_quote(doc, now_q)
    snapshot_val = doc.get("valuation") or {}

    # --- Price & levels: prefer fresher quote from market_snapshots (e.g. intraday full_sync),
    #     while using daily bars for technical levels when available.
    doc_as_of = str(doc.get("as_of_date") or "")[:10]
    bars_as_of = (
        (
            bars[-1]["ts"].strftime("%Y-%m-%d")
            if isinstance(bars[-1].get("ts"), datetime)
            else str(bars[-1].get("ts") or "")[:10]
        )
        if bars
        else ""
    )
    quote_price = _num(quote.get("price"))

    if lvl is not None:
        if quote_price is not None and doc_as_of >= bars_as_of:
            price = quote_price
            prev_close = _num(quote.get("prev_close")) or lvl.prev_close
            change_pct = _num(quote.get("change_pct"))
            if change_pct is None:
                change_pct = lvl.change_pct
            as_of_date = doc.get("as_of_date") or bars_as_of
        else:
            price = lvl.latest_close
            prev_close = lvl.prev_close
            change_pct = lvl.change_pct
            as_of_date = bars_as_of
            if bars_as_of and bars_as_of > doc_as_of:
                with contextlib.suppress(Exception):
                    await mongo.db["market_snapshots"].update_one(
                        {"symbol": sym},
                        {
                            "$set": {
                                "as_of_date": bars_as_of,
                                "quote.price": lvl.latest_close,
                                "quote.prev_close": lvl.prev_close,
                                "quote.change_pct": lvl.change_pct,
                                "quote.fetched_at": now_q,
                                "returns.w1": lvl.ret_1w_pct,
                                "returns.m1": lvl.ret_1m_pct,
                                "returns.m3": lvl.ret_3m_pct,
                                "levels.high_52w": lvl.high_52w,
                                "levels.low_52w": lvl.low_52w,
                                "levels.drawdown_52w_pct": lvl.drawdown_52w_pct,
                                "levels.ema20": lvl.ema20,
                                "levels.ma50": lvl.ma50,
                                "levels.ma200": lvl.ma200,
                                "levels.dist_ema20_pct": lvl.dist_ema20_pct,
                                "levels.dist_ma50_pct": lvl.dist_ma50_pct,
                                "levels.dist_ma200_pct": lvl.dist_ma200_pct,
                                "levels.vol_ratio_5_20": lvl.vol_ratio_5_20,
                                "sparkline_30d": lvl.sparkline_30d,
                                "updated_at": now_q,
                            }
                        },
                    )
        high_52w, low_52w = lvl.high_52w, lvl.low_52w
        drawdown_52w = lvl.drawdown_52w_pct
        ema20, ma50, ma200 = lvl.ema20, lvl.ma50, lvl.ma200
        dist_ema20 = lvl.dist_ema20_pct
        dist_ma50 = lvl.dist_ma50_pct
        dist_ma200 = lvl.dist_ma200_pct
        vol_ratio = lvl.vol_ratio_5_20
        ret_1w, ret_1m, ret_3m = lvl.ret_1w_pct, lvl.ret_1m_pct, lvl.ret_3m_pct
    else:
        price = float(quote.get("price") or 0.0)
        prev_close = _num(quote.get("prev_close"))
        change_pct = _num(quote.get("change_pct"))
        high_52w = float(levels.get("high_52w") or price)
        low_52w = float(levels.get("low_52w") or price)
        drawdown_52w = float(levels.get("drawdown_52w_pct") or 0.0)
        ema20 = _num(levels.get("ema20"))
        ma50 = _num(levels.get("ma50"))
        ma200 = _num(levels.get("ma200"))
        dist_ema20 = _num(levels.get("dist_ema20_pct"))
        dist_ma50 = _num(levels.get("dist_ma50_pct"))
        dist_ma200 = _num(levels.get("dist_ma200_pct"))
        vol_ratio = _num(levels.get("vol_ratio_5_20"))
        ret_1w = _num(returns.get("w1"))
        ret_1m = _num(returns.get("m1"))
        ret_3m = _num(returns.get("m3"))
        as_of_date = str(doc.get("as_of_date") or "")

    if ema20 is None:
        ema20 = _num(levels.get("ema20"))
    if dist_ema20 is None and ema20:
        dist_ema20 = round((price / ema20 - 1.0) * 100.0, 2)

    span = high_52w - low_52w
    pos_pct = round(max(0.0, min(100.0, (price - low_52w) / span * 100.0)), 1) if span > 0 else 50.0

    # --- RS vs QQQ
    qqq_ret_1m = _num((qqq_doc or {}).get("returns", {}).get("m1"))
    rs_vs_qqq = (
        round(ret_1m - qqq_ret_1m, 2)
        if ret_1m is not None and qqq_ret_1m is not None
        else None
    )

    # --- Quad signal: prefer real OHLC ADX / close RSI from the 1Y bar series
    closes = [float(b["c"]) for b in bars]
    if bars:
        highs = [float(b["h"]) for b in bars]
        lows = [float(b["l"]) for b in bars]
        adx14 = compute_adx(highs, lows, closes, period=14)
    else:
        adx14 = _num(doc.get("adx14"))
    rsi14 = compute_rsi(closes, period=14) if len(closes) > 14 else None
    adx14_label = classify_adx(adx14)
    rsi14_label = classify_rsi(rsi14)
    ma_structure, ma_structure_cn = classify_ma_structure(price, ema20, ma50, ma200)
    price_action = _price_action_from_bars(bars)
    if price_action is not None:
        signal_kind, signal_label = structure_badge(price_action.structure)
    else:
        pa_fallback = summarize_price_action_from_closes(doc.get("sparkline_30d") or [])
        signal_kind, signal_label = pa_fallback.badge_kind, pa_fallback.badge_label

    # --- Earnings / insider window
    next_ed = doc.get("next_earnings_date")
    days_to_ed, window_status, window_cn = _compute_insider_window(next_ed, utc_now().date())

    # --- Profile & analyst targets
    profile_raw = blob.get("profile") or {}
    analyst_raw = blob.get("analyst") or {}

    # Snapshot valuation is the cheaper cached fallback for PE / target mean
    profile = ProfileDTO(
        **{
            **profile_raw,
            "forward_pe": profile_raw.get("forward_pe") or _num(snapshot_val.get("forward_pe")),
            "trailing_pe": profile_raw.get("trailing_pe") or _num(snapshot_val.get("trailing_pe")),
        }
    )
    target_mean = analyst_raw.get("target_mean") or _num(snapshot_val.get("target_mean_price"))
    upside = round((target_mean - price) / price * 100.0, 1) if target_mean and price > 0 else None
    analyst = AnalystDTO(
        recommendation_key=analyst_raw.get("recommendation_key"),
        recommendation_cn=analyst_raw.get("recommendation_cn") or "无覆盖",
        num_analysts=analyst_raw.get("num_analysts"),
        target_low=analyst_raw.get("target_low"),
        target_mean=target_mean,
        target_high=analyst_raw.get("target_high"),
        target_median=analyst_raw.get("target_median"),
        upside_pct=upside,
    )

    ext_session_raw = ext.get("session")
    ext_session: Literal["pre", "post", "overnight"] | None = (
        ext_session_raw if ext_session_raw in ("pre", "post", "overnight") else None
    )

    ai_stage_cn, ai_sub_cn = _ai_chain_lookup(sym)
    if ai_stage_cn is None:
        ai_stage_cn = doc.get("ai_chain_stage_cn")
        ai_sub_cn = doc.get("ai_chain_subsector_cn")

    return StockDetailResponse(
        symbol=sym,
        name=str(doc.get("name") or sym),
        sector_key=doc.get("sector"),
        sector_cn=str(doc.get("sector_cn") or doc.get("gics_sector_cn") or "美股"),
        gics_sector_cn=doc.get("gics_sector_cn"),
        ai_chain_stage_cn=ai_stage_cn,
        ai_chain_subsector_cn=ai_sub_cn,
        is_core_leader=sym in CORE_LEADER_SYMBOLS,
        price=price,
        prev_close=prev_close,
        change_pct=change_pct,
        as_of_date=as_of_date,
        market_cap=_num(doc.get("market_cap")),
        ext_session=ext_session,
        ext_price=_num(ext.get("price")),
        ext_change_pct=_num(ext.get("change_pct")),
        quote=resolve_quote_dto(
            doc,
            now_q,
            price_override=price,
            change_pct_override=change_pct,
        ),
        high_52w=high_52w,
        low_52w=low_52w,
        range_52w_pos_pct=pos_pct,
        drawdown_52w_pct=drawdown_52w,
        ema20=ema20,
        ma50=ma50,
        ma200=ma200,
        dist_ema20_pct=dist_ema20,
        dist_ma50_pct=dist_ma50,
        dist_ma200_pct=dist_ma200,
        vol_ratio=vol_ratio,
        ret_1w_pct=ret_1w,
        ret_1m_pct=ret_1m,
        ret_3m_pct=ret_3m,
        rs_vs_qqq_1m=rs_vs_qqq,
        adx14=adx14,
        adx14_label=adx14_label,
        rsi14=rsi14,
        rsi14_label=rsi14_label,
        ma_structure=ma_structure,
        ma_structure_cn=ma_structure_cn,
        signal_kind=signal_kind,
        signal_label=signal_label,
        next_earnings_date=next_ed,
        days_to_earnings=days_to_ed,
        insider_window=window_status,
        insider_window_cn=window_cn,
        profile=profile,
        analyst=analyst,
        price_action=price_action,
        bars=_bars_to_dto(bars),
        bars_source=bars_source,
        bars_pending=(len(bars) == 0),
        peers=peers,
    )


@router.get(
    "/{symbol}/bars",
    response_model=DailyBarsResponse,
    operation_id="getStockDailyBars",
)
async def get_stock_daily_bars(symbol: str, request: Request) -> DailyBarsResponse:
    """Fetch 1Y daily OHLCV bars (6h Mongo cache, live yfinance fallback)."""
    sym = symbol.strip().upper()
    if not _TICKER_RE.match(sym):
        raise HTTPException(status_code=400, detail="Invalid ticker symbol")

    mongo = getattr(request.app.state, "mongo", None)
    if mongo is None:
        raise HTTPException(status_code=503, detail="Database unavailable")

    doc = await mongo.db["market_snapshots"].find_one({"symbol": sym}, {"as_of_date": 1})
    bars, source = await _load_bars(
        mongo.db,
        sym,
        min_as_of_date=(doc or {}).get("as_of_date"),
        allow_live=True,
    )
    return DailyBarsResponse(
        symbol=sym,
        bars=_bars_to_dto(bars),
        source=source,
    )


@router.get(
    "/{symbol}/price-action",
    response_model=StockPriceActionResponse,
    operation_id="getStockPriceAction",
)
async def get_stock_price_action(symbol: str, request: Request) -> StockPriceActionResponse:
    """Return SMC structure, Volume Profile, and 1Y Price Action DNA for one ticker."""
    sym = symbol.strip().upper()
    if not _TICKER_RE.match(sym):
        raise HTTPException(status_code=400, detail="Invalid ticker symbol")

    mongo = getattr(request.app.state, "mongo", None)
    if mongo is None:
        raise HTTPException(status_code=503, detail="Database unavailable")

    doc = await mongo.db["market_snapshots"].find_one({"symbol": sym}, {"as_of_date": 1})
    bars, source = await _load_bars(
        mongo.db,
        sym,
        min_as_of_date=(doc or {}).get("as_of_date"),
        allow_live=True,
    )
    return StockPriceActionResponse(
        symbol=sym,
        price_action=_price_action_from_bars(bars),
        bars_source=source,
    )


class EpsQuarterDTO(BaseModel):
    date: str
    eps_estimate: float | None = None
    eps_actual: float | None = None
    surprise_pct: float | None = None
    status: Literal["beat", "miss", "meet", "upcoming", "reported"]


class RevenueTrendPointDTO(BaseModel):
    period: str
    revenue: float | None = None
    net_income: float | None = None
    gross_margin_pct: float | None = None
    operating_margin_pct: float | None = None
    net_margin_pct: float | None = None


class StatementRowDTO(BaseModel):
    key: str
    label_cn: str
    values: list[float | None]


class FinancialStatementsBundleDTO(BaseModel):
    income_periods: list[str]
    income_rows: list[StatementRowDTO]
    balance_periods: list[str]
    balance_rows: list[StatementRowDTO]
    cashflow_periods: list[str]
    cashflow_rows: list[StatementRowDTO]


class StockFinancialsResponse(BaseModel):
    symbol: str
    eps_quarters: list[EpsQuarterDTO]
    revenue_trend: list[RevenueTrendPointDTO]
    quarterly: FinancialStatementsBundleDTO
    annual: FinancialStatementsBundleDTO
    cached_at: datetime | None = None


@router.get(
    "/{symbol}/financials",
    response_model=StockFinancialsResponse,
    operation_id="getStockFinancials",
)
async def get_stock_financials(symbol: str, request: Request) -> StockFinancialsResponse:
    sym = symbol.strip().upper()
    if not _TICKER_RE.match(sym):
        raise HTTPException(status_code=400, detail="Invalid ticker symbol")

    mongo = getattr(request.app.state, "mongo", None)
    if mongo is None:
        raise HTTPException(status_code=503, detail="Database unavailable")

    cached = await mongo.db["stock_financials"].find_one({"_id": sym})
    now = utc_now()
    if (
        cached
        and isinstance(cached.get("cached_at"), datetime)
        and now - ensure_utc(cached["cached_at"]) < FINANCIALS_TTL
    ):
        return StockFinancialsResponse(
            symbol=sym,
            eps_quarters=cached.get("eps_quarters", []),
            revenue_trend=cached.get("revenue_trend", []),
            quarterly=cached.get("quarterly", {}),
            annual=cached.get("annual", {}),
            cached_at=ensure_utc(cached["cached_at"]),
        )

    async def _refresh() -> dict[str, Any]:
        payload = await fetch_yfinance_financials(sym)
        payload["cached_at"] = utc_now()
        await mongo.db["stock_financials"].update_one(
            {"_id": sym},
            {"$set": payload},
            upsert=True,
        )
        return payload

    payload = await _financials_flight.do(f"fin:{sym}", _refresh)
    return StockFinancialsResponse(
        symbol=sym,
        eps_quarters=payload.get("eps_quarters", []),
        revenue_trend=payload.get("revenue_trend", []),
        quarterly=payload.get("quarterly", {}),
        annual=payload.get("annual", {}),
        cached_at=ensure_utc(payload["cached_at"]) if payload.get("cached_at") else now,
    )


INTRADAY_TTL = timedelta(minutes=2)
_intraday_flight = Singleflight()


def _intraday_ttl(interval: str, now: datetime) -> timedelta:
    """Dynamic intraday bar cache TTL: fast during live sessions, relaxed when closed."""
    session, _ = current_us_session(now)
    if session == "regular":
        if interval == "1m":
            return timedelta(seconds=15)
        if interval == "5m":
            return timedelta(seconds=30)
        return timedelta(seconds=60)
    if session in ("pre", "post"):
        return timedelta(seconds=30)
    return timedelta(minutes=5)


class PrevDaySummaryDTO(BaseModel):
    date: str
    o: float
    h: float
    l: float  # noqa: E741
    c: float


class IntradayResponse(BaseModel):
    symbol: str
    interval: str = "5m"
    as_of_date: str
    bars: list[BarDTO]
    premarket_bars: list[BarDTO] = []
    postmarket_bars: list[BarDTO] = []
    prev_day: PrevDaySummaryDTO | None = None
    ema20: list[float | None] = []
    bpa_signals: list[IntradayBpaSignalDTO] = []
    source: Literal["live", "cache", "none"]


def _et_minutes(ts_str: str) -> int | None:
    """Extract minutes since midnight from an ET ISO timestamp (YYYY-MM-DDTHH:MM...)."""
    if len(ts_str) < 16:
        return None
    try:
        return int(ts_str[11:13]) * 60 + int(ts_str[14:16])
    except ValueError:
        return None


def _fetch_intraday_sync(
    symbol: str,
    interval: str = "5m",
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[float], dict[str, Any] | None]:
    """Fetch latest regular-session intraday bars + 60m pre-market context & prior day OHLC.

    Returns ``(regular_bars, premarket_60m_bars, warmup_closes, prev_day)``.
    """
    period = "5d" if interval == "5m" else "2d"
    try:
        df = yf.Ticker(symbol).history(
            period=period,
            interval=interval,
            auto_adjust=True,
            prepost=True,
        )
    except Exception as exc:
        logger.warning("stocks.intraday_failed", symbol=symbol, interval=interval, error=str(exc))
        return [], [], [], None
    if df is None or df.empty:
        return [], [], [], None

    all_bars: list[dict[str, Any]] = []
    for idx, row in df.iterrows():
        o = _num(row.get("Open"), digits=4)
        h = _num(row.get("High"), digits=4)
        lo = _num(row.get("Low"), digits=4)
        c = _num(row.get("Close"), digits=4)
        if o is None or h is None or lo is None or c is None:
            continue
        ts_str = idx.isoformat() if hasattr(idx, "isoformat") else str(idx)
        all_bars.append(
            {
                "t": ts_str,
                "o": o,
                "h": h,
                "l": lo,
                "c": c,
                "v": _num(row.get("Volume"), digits=0) or 0.0,
            }
        )
    if not all_bars:
        return [], [], [], None

    # Anchor to the latest trading day that has regular-session bars (09:30–16:00 ET)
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

    return today_bars, premarket_bars, warmup_closes, prev_day


def _build_intraday_response(
    sym: str,
    interval: str,
    bars_raw: list[dict[str, Any]],
    premarket_raw: list[dict[str, Any]],
    warmup_closes: list[float],
    prev_day_raw: dict[str, Any] | None,
    source: Literal["live", "cache", "none"],
    postmarket_raw: list[dict[str, Any]] | None = None,
) -> IntradayResponse:
    bars_dto = [BarDTO(**b) for b in bars_raw]
    premarket_dto = [BarDTO(**b) for b in premarket_raw]
    postmarket_dto = [BarDTO(**b) for b in (postmarket_raw or [])]
    prev_day_dto = PrevDaySummaryDTO(**prev_day_raw) if prev_day_raw else None
    ema20_series: list[float | None] = []
    bpa_dtos: list[IntradayBpaSignalDTO] = []
    if interval == "5m" and bars_raw:
        ema20_series, bpa_signals = detect_intraday_bpa(
            timestamps=[str(b["t"]) for b in bars_raw],
            opens=[float(b["o"]) for b in bars_raw],
            highs=[float(b["h"]) for b in bars_raw],
            lows=[float(b["l"]) for b in bars_raw],
            closes=[float(b["c"]) for b in bars_raw],
            warmup_closes=warmup_closes,
        )
        bpa_dtos = [
            IntradayBpaSignalDTO(
                t=s.t,
                bar_index=s.bar_index,
                kind=s.kind,
                label=s.label,
                direction=s.direction,
                price=s.price,
                stop_loss=s.stop_loss,
                target_2r=s.target_2r,
                ema20=s.ema20,
                ref_level=s.ref_level,
                quality=s.quality,
                summary=s.summary,
            )
            for s in bpa_signals
        ]
    return IntradayResponse(
        symbol=sym,
        interval=interval,
        as_of_date=str(bars_raw[-1]["t"])[:10] if bars_raw else "",
        bars=bars_dto,
        premarket_bars=premarket_dto,
        postmarket_bars=postmarket_dto,
        prev_day=prev_day_dto,
        ema20=ema20_series,
        bpa_signals=bpa_dtos,
        source=source,
    )


def _fetch_multi_session_yahoo_sync(symbol: str, interval: str) -> list[dict[str, Any]]:
    period = "1mo" if interval == "15m" else "3mo"
    try:
        df = yf.Ticker(symbol).history(period=period, interval=interval, auto_adjust=True)
    except Exception as exc:
        logger.warning("stocks.multi_tf_yahoo_failed", symbol=symbol, interval=interval, error=str(exc))
        return []
    if df is None or df.empty:
        return []
    bars: list[dict[str, Any]] = []
    for idx, row in df.tail(160).iterrows():
        o = _num(row.get("Open"), digits=4)
        h = _num(row.get("High"), digits=4)
        lo = _num(row.get("Low"), digits=4)
        c = _num(row.get("Close"), digits=4)
        if o is None or h is None or lo is None or c is None:
            continue
        ts_str = idx.isoformat() if hasattr(idx, "isoformat") else str(idx)
        bars.append({"t": ts_str, "o": o, "h": h, "l": lo, "c": c, "v": _num(row.get("Volume"), digits=0) or 0.0})
    return bars


@router.get(
    "/{symbol}/intraday",
    response_model=IntradayResponse,
    operation_id="getStockIntraday",
)
async def get_stock_intraday(
    symbol: str,
    request: Request,
    interval: Literal["1m", "5m", "15m", "60m"] = "5m",
    refresh: bool = False,
) -> IntradayResponse:
    """Return intraday OHLCV bars (1m/5m single-day + ext, or 15m/60m multi-day)."""
    sym = symbol.strip().upper()
    if not _TICKER_RE.match(sym):
        raise HTTPException(status_code=400, detail="Invalid ticker symbol")

    mongo = getattr(request.app.state, "mongo", None)
    if mongo is None:
        raise HTTPException(status_code=503, detail="Database unavailable")

    use_moomoo = is_moomoo_configured()
    cache_id = f"moomoo:{sym}:{interval}" if use_moomoo else f"{sym}:{interval}"
    cached = await mongo.db["intraday_bars"].find_one({"_id": cache_id})
    now = utc_now()
    ttl = _intraday_ttl(interval, now)
    if (
        not refresh
        and cached
        and "premarket_bars" in cached
        and isinstance(cached.get("fetched_at"), datetime)
        and (now - ensure_utc(cached["fetched_at"])) < ttl
        and cached.get("bars")
    ):
        bars_raw = cached["bars"]
        premarket_raw = cached.get("premarket_bars") or []
        postmarket_raw = cached.get("postmarket_bars") or []
        warmup = [float(x) for x in (cached.get("warmup_closes") or [])]
        prev_day_raw = cached.get("prev_day")
        return _build_intraday_response(
            sym,
            interval,
            bars_raw,
            premarket_raw,
            warmup,
            prev_day_raw,
            "cache",
            postmarket_raw=postmarket_raw,
        )

    async def _fetch_intraday() -> tuple[
        list[dict[str, Any]],
        list[dict[str, Any]],
        list[dict[str, Any]],
        list[float],
        dict[str, Any] | None,
    ]:
        if interval in ("15m", "60m"):
            multi: list[dict[str, Any]] = []
            if use_moomoo:
                multi = await fetch_moomoo_multi_session_bars(sym, interval=interval, num=160)
            if not multi:
                multi = await asyncio.to_thread(_fetch_multi_session_yahoo_sync, sym, interval)
            return multi, [], [], [], None
        if use_moomoo:
            res = await fetch_moomoo_intraday(sym, interval)
            if res[0]:
                return res
        reg, pre, warm, pday = await asyncio.to_thread(_fetch_intraday_sync, sym, interval)
        return reg, pre, [], warm, pday

    fresh_bars, fresh_premarket, fresh_postmarket, fresh_warmup, fresh_prev_day = (
        await _intraday_flight.do(
            f"intra:{cache_id}",
            _fetch_intraday,
        )
    )
    if fresh_bars:
        await mongo.db["intraday_bars"].update_one(
            {"_id": cache_id},
            {
                "$set": {
                    "bars": fresh_bars,
                    "premarket_bars": fresh_premarket,
                    "postmarket_bars": fresh_postmarket,
                    "warmup_closes": fresh_warmup,
                    "prev_day": fresh_prev_day,
                    "fetched_at": now,
                }
            },
            upsert=True,
        )
        return _build_intraday_response(
            sym,
            interval,
            fresh_bars,
            fresh_premarket,
            fresh_warmup,
            fresh_prev_day,
            "live",
            postmarket_raw=fresh_postmarket,
        )

    fallback = (cached or {}).get("bars") or []
    fallback_premarket = (cached or {}).get("premarket_bars") or []
    fallback_postmarket = (cached or {}).get("postmarket_bars") or []
    fallback_warmup = [float(x) for x in ((cached or {}).get("warmup_closes") or [])]
    fallback_prev_day = (cached or {}).get("prev_day")
    return _build_intraday_response(
        sym,
        interval,
        fallback,
        fallback_premarket,
        fallback_warmup,
        fallback_prev_day,
        "cache" if fallback else "none",
        postmarket_raw=fallback_postmarket,
    )


class MtfTimeframeDTO(BaseModel):
    tf: Literal["1D", "1H", "15m", "5m"]
    bias: Literal["bull", "bear", "neutral"]
    label: str
    dist_ema20_pct: float | None = None


class StockMtfResponse(BaseModel):
    symbol: str
    items: list[MtfTimeframeDTO]
    alignment: Literal["bull", "bear", "mixed"]
    summary: str


_mtf_flight = Singleflight()
_mtf_cache: dict[str, tuple[datetime, StockMtfResponse]] = {}
_MTF_TTL = timedelta(seconds=90)


def _eval_tf_bias(
    tf: Literal["1D", "1H", "15m", "5m"],
    closes: list[float],
) -> MtfTimeframeDTO:
    if len(closes) < 22:
        return MtfTimeframeDTO(tf=tf, bias="neutral", label="数据不足", dist_ema20_pct=None)
    k = 2.0 / 21.0
    ema = sum(closes[:20]) / 20.0
    prev_ema = ema
    for idx in range(20, len(closes)):
        prev_ema = ema
        ema = closes[idx] * k + ema * (1.0 - k)
    last = closes[-1]
    dist = round(((last - ema) / ema) * 100.0, 2) if ema > 0 else 0.0
    slope_up = ema >= prev_ema
    if last >= ema and slope_up:
        label = "强多" if dist > 0.8 else "线上多"
        return MtfTimeframeDTO(tf=tf, bias="bull", label=label, dist_ema20_pct=dist)
    if last < ema and not slope_up:
        label = "强空" if dist < -0.8 else "线下空"
        return MtfTimeframeDTO(tf=tf, bias="bear", label=label, dist_ema20_pct=dist)
    if last < ema and slope_up:
        return MtfTimeframeDTO(tf=tf, bias="neutral", label="多头回调", dist_ema20_pct=dist)
    return MtfTimeframeDTO(tf=tf, bias="neutral", label="空头反抽", dist_ema20_pct=dist)


@router.get(
    "/{symbol}/mtf",
    response_model=StockMtfResponse,
    operation_id="getStockMtf",
)
async def get_stock_mtf(symbol: str, request: Request) -> StockMtfResponse:
    """Multi-timeframe (1D / 1H / 15m / 5m) EMA20 structure resonance summary."""
    sym = symbol.strip().upper()
    if not _TICKER_RE.match(sym):
        raise HTTPException(status_code=400, detail="Invalid ticker symbol")

    now = utc_now()
    cached = _mtf_cache.get(sym)
    if cached and (now - cached[0]) < _MTF_TTL:
        return cached[1]

    mongo = getattr(request.app.state, "mongo", None)
    use_moomoo = is_moomoo_configured()

    async def _compute() -> StockMtfResponse:
        async def _get_1d() -> list[float]:
            if mongo is not None:
                bars, _ = await _load_daily_bars(mongo.db, sym, allow_live=True)
                return [float(b["c"]) for b in bars]
            return []

        async def _get_multi(iv: str) -> list[float]:
            if use_moomoo:
                bars = await fetch_moomoo_multi_session_bars(sym, interval=iv, num=60)
                if bars:
                    return [float(b["c"]) for b in bars]
            bars = await asyncio.to_thread(_fetch_multi_session_yahoo_sync, sym, iv)
            return [float(b["c"]) for b in bars]

        async def _get_5m() -> list[float]:
            if use_moomoo:
                reg, _, _, warm, _ = await fetch_moomoo_intraday(sym, "5m")
                if reg:
                    return [*warm, *[float(b["c"]) for b in reg]]
            reg, _, warm, _ = await asyncio.to_thread(_fetch_intraday_sync, sym, "5m")
            return [*warm, *[float(b["c"]) for b in reg]]

        c_1d, c_1h, c_15m, c_5m = await asyncio.gather(
            _get_1d(), _get_multi("60m"), _get_multi("15m"), _get_5m()
        )
        items = [
            _eval_tf_bias("1D", c_1d),
            _eval_tf_bias("1H", c_1h),
            _eval_tf_bias("15m", c_15m),
            _eval_tf_bias("5m", c_5m),
        ]
        bulls = sum(1 for x in items if x.bias == "bull")
        bears = sum(1 for x in items if x.bias == "bear")
        if bulls >= 3:
            alignment: Literal["bull", "bear", "mixed"] = "bull"
            summary = f"{bulls}/4 多头共振"
        elif bears >= 3:
            alignment = "bear"
            summary = f"{bears}/4 空头共振"
        else:
            alignment = "mixed"
            summary = "多空分歧"
        res = StockMtfResponse(symbol=sym, items=items, alignment=alignment, summary=summary)
        _mtf_cache[sym] = (utc_now(), res)
        return res

    return await _mtf_flight.do(f"mtf:{sym}", _compute)


