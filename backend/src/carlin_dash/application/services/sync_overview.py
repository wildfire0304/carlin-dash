import asyncio
from dataclasses import asdict
from datetime import datetime
from statistics import median
from typing import Any, Literal
from uuid import uuid4

import structlog
from pydantic import BaseModel
from pymongo import UpdateOne
from pymongo.asynchronous.database import AsyncDatabase

from carlin_dash.adapters.providers.cnn import CnnSentimentProvider
from carlin_dash.adapters.providers.fred import FredMacroProvider
from carlin_dash.adapters.providers.seed_loader import load_ai_chain_config, load_seed_config
from carlin_dash.adapters.providers.sp500_loader import Sp500Constituent, load_sp500_constituents
from carlin_dash.adapters.providers.yahoo import YahooMarketProvider
from carlin_dash.application.services.live_quotes import apply_live_quotes
from carlin_dash.core.time import utc_now
from carlin_dash.domain.market_session import current_ext_quote
from carlin_dash.domain.metrics import compute_ema, compute_ticker_levels, compute_vix_stats
from carlin_dash.domain.models import JobStatus, MarketRegime
from carlin_dash.domain.rotation import SectorRotationInput, compute_sector_rotation
from carlin_dash.domain.sentiment import compute_four_factor_sentiment
from carlin_dash.domain.taxonomy import gics_sector_key

logger = structlog.get_logger(__name__)

_WS_BG_TASKS: set[asyncio.Task[None]] = set()


class MiniCandleDTO(BaseModel):
    o: float
    h: float
    l: float  # noqa: E741
    c: float


class AssetCardDTO(BaseModel):
    symbol: str
    name: str
    name_cn: str
    category: str
    price: float
    change_pct: float | None
    high_52w: float
    low_52w: float | None = None
    pos_52w_pct: float | None = None
    drawdown_52w_pct: float
    ema20: float | None = None
    ma50: float | None
    ma200: float | None
    dist_ema20_pct: float | None = None
    dist_ma50_pct: float | None
    dist_ma200_pct: float | None = None
    sparkline_30d: list[float]
    candles_30d: list[MiniCandleDTO] = []
    as_of_date: str


class SentimentFactorDTO(BaseModel):
    key: str
    label_cn: str
    weight: float
    score: float | None
    raw_value: float | None
    raw_display: str
    detail_cn: str


class CnnComparisonDTO(BaseModel):
    score: float
    rating: str
    previous_close: float | None
    previous_1_week: float | None
    previous_1_month: float | None


class SentimentOverviewDTO(BaseModel):
    composite_score: float
    regime: MarketRegime
    regime_cn: str
    factors: list[SentimentFactorDTO]
    degraded_factors: list[str]
    cnn: CnnComparisonDTO | None = None


class VixOverviewDTO(BaseModel):
    latest: float
    percentile_5y: float
    median_5y: float
    p75_5y: float
    p90_5y: float
    avg_30d: float
    sample_days: int


class BreadthOverviewDTO(BaseModel):
    total_tracked: int
    advancers: int
    decliners: int
    unchanged: int
    above_ma50_count: int
    above_ma50_pct: float


class SectorSummaryDTO(BaseModel):
    key: str
    name_cn: str
    name_en: str
    stock_count: int
    avg_change_pct: float
    avg_drawdown_52w_pct: float
    leader_symbol: str | None
    leader_change_pct: float | None
    laggard_symbol: str | None
    laggard_change_pct: float | None


class MoverDTO(BaseModel):
    symbol: str
    sector_cn: str
    price: float
    change_pct: float
    drawdown_52w_pct: float
    sparkline_30d: list[float]


class MacroMetricDTO(BaseModel):
    series_id: str
    label_cn: str
    obs_date: str
    value: float
    display_value: str
    delta: float | None
    delta_display: str


class DashboardOverviewResponse(BaseModel):
    synced: bool
    updated_at_utc: datetime | None
    trade_date: str | None
    benchmarks: list[AssetCardDTO]
    sentiment: SentimentOverviewDTO | None
    vix: VixOverviewDTO | None
    breadth: BreadthOverviewDTO | None
    sectors: list[SectorSummaryDTO]
    top_gainers: list[MoverDTO]
    top_losers: list[MoverDTO]
    macro: list[MacroMetricDTO]


class SectorConstituentDTO(BaseModel):
    symbol: str
    name: str | None = None
    sector_key: str
    sector_cn: str
    price: float
    change_pct: float | None
    ret_1w_pct: float | None
    ret_1m_pct: float | None
    ret_3m_pct: float | None
    high_52w: float
    drawdown_52w_pct: float
    ma50: float | None
    ma200: float | None
    dist_ma50_pct: float | None
    market_cap: float | None
    cap_share_pct: float | None = None
    gross_margin_pct: float | None = None
    ext_session: Literal["pre", "post", "overnight"] | None = None
    ext_price: float | None = None
    ext_change_pct: float | None = None
    vol_ratio_5_20: float | None
    sparkline_30d: list[float]


class SectorDetailDTO(BaseModel):
    key: str
    name_cn: str
    name_en: str
    stock_count: int
    avg_change_pct: float
    avg_ret_1w_pct: float | None
    avg_ret_1m_pct: float | None
    avg_drawdown_52w_pct: float
    constituents: list[SectorConstituentDTO]


class RotationRankDTO(BaseModel):
    sector_key: str
    name_cn: str
    name_en: str
    stock_count: int
    sector_return_pct: float
    rel_return_vs_spx_pct: float
    avg_vol_ratio_5_20: float
    breadth_delta_pct: float
    heat_score: float
    regime_tag: str


class SupplyLinkTargetDTO(BaseModel):
    symbol: str
    name: str | None = None
    change_pct: float | None = None


class SupplyLinkDTO(BaseModel):
    from_symbol: str
    from_name: str | None = None
    from_change_pct: float | None = None
    targets: list[SupplyLinkTargetDTO] = []
    note_cn: str


class AiSubsectorDTO(BaseModel):
    key: str
    name_cn: str
    stock_count: int
    total_market_cap: float = 0.0
    leader_symbol: str | None = None
    leader_cap_share_pct: float | None = None
    runner_up_symbol: str | None = None
    median_gross_margin_pct: float | None = None
    avg_change_pct: float
    avg_ret_1w_pct: float | None
    avg_ret_1m_pct: float | None
    avg_drawdown_52w_pct: float
    constituents: list[SectorConstituentDTO]


class AiStageDTO(BaseModel):
    key: str
    order: int
    type: str
    name_cn: str
    name_en: str
    desc_cn: str
    stock_count: int
    subsector_count: int
    total_market_cap: float = 0.0
    leader_symbol: str | None = None
    leader_cap_share_pct: float | None = None
    runner_up_symbol: str | None = None
    median_gross_margin_pct: float | None = None
    avg_change_pct: float
    avg_ret_1w_pct: float | None
    avg_ret_1m_pct: float | None
    avg_drawdown_52w_pct: float
    subsectors: list[AiSubsectorDTO]
    supply_links: list[SupplyLinkDTO] = []


class SectorsWorkspaceResponse(BaseModel):
    synced: bool
    trade_date: str | None
    updated_at_utc: datetime | None
    total_universe_count: int = 0
    sectors: list[SectorDetailDTO]
    sp500_sectors: list[SectorDetailDTO] = []
    ai_chain: list[AiStageDTO] = []
    rotation_1w: list[RotationRankDTO]
    rotation_1m: list[RotationRankDTO]
    rotation_3m: list[RotationRankDTO]


class SyncResultResponse(BaseModel):
    run_id: str
    status: JobStatus
    duration_ms: int
    processed_symbols: int
    failed_symbols: list[str]
    updated_at_utc: datetime


def _classify_sp500_to_theme(item: Sp500Constituent) -> str:
    """Deterministically map any S&P 500 stock into one of the 12 Core Themes."""
    sub = item.gics_sub_industry.lower()
    sec = item.gics_sector.lower()

    if "semiconductor" in sub:
        return "ai_semiconductors"
    if "aerospace" in sub or "defense" in sub:
        return "aerospace_defense"
    if any(
        k in sub
        for k in ("communications equipment", "technology hardware", "electronic", "data center")
    ):
        return "datacenter_infra"
    if any(k in sub for k in ("software", "it consulting", "internet services & infrastructure")):
        return "cloud_ai_software"
    if any(
        k in sub
        for k in (
            "automobile",
            "automotive",
            "rail",
            "airline",
            "freight",
            "passenger ground",
            "cargo",
        )
    ):
        return "ev_clean_mobility"
    if sec in ("utilities", "energy"):
        return "power_energy_infra"
    if sec == "real estate":
        return "datacenter_infra"
    if sec == "health care":
        return "biotech_healthcare"
    if sec == "materials":
        return "mining_strategic_resources"
    if sec == "financials":
        return "finance_fintech"
    if sec == "industrials":
        return "industrial_robotics"
    if sec in ("consumer discretionary", "consumer staples", "communication services"):
        return "consumer_internet"
    return "cloud_ai_software"


class OverviewSyncService:
    """Precomputation sync pipeline and fast MongoDB read service."""

    def __init__(self, db: AsyncDatabase[dict[str, Any]]) -> None:
        self._db = db
        self._yahoo = YahooMarketProvider()
        self._fred = FredMacroProvider()
        self._cnn = CnnSentimentProvider()

    async def sync_all(self) -> SyncResultResponse:
        run_id = uuid4().hex[:12]
        started_at = utc_now()
        seed = load_seed_config()
        ai_chain = load_ai_chain_config()
        sp500_list = await load_sp500_constituents()

        bench_syms = [b.symbol for b in seed.benchmarks]
        sector_syms = list(dict.fromkeys(s for sec in seed.sectors for s in sec.symbols))
        ai_syms = list(
            dict.fromkeys(
                s for stage in ai_chain.stages for sub in stage.subsectors for s in sub.symbols
            )
        )
        etf_syms = [e.symbol for e in seed.etfs]
        sp500_syms = [item.symbol for item in sp500_list]
        equity_universe = list(dict.fromkeys([*sector_syms, *ai_syms, *sp500_syms]))
        all_syms = list(dict.fromkeys([*bench_syms, *equity_universe, *etf_syms]))

        symbol_to_sector: dict[str, tuple[str, str]] = {}
        for sec in seed.sectors:
            for sym in sec.symbols:
                symbol_to_sector[sym] = (sec.key, sec.name_cn)

        symbol_to_ai: dict[str, tuple[str, str, str]] = {}
        for stage in ai_chain.stages:
            for sub in stage.subsectors:
                for sym in sub.symbols:
                    symbol_to_ai.setdefault(sym, (stage.key, stage.name_cn, sub.name_cn))

        sp500_meta = {item.symbol: item for item in sp500_list}
        bench_meta = {b.symbol: b for b in seed.benchmarks}
        etf_meta = {e.symbol: e for e in seed.etfs}

        cap_universe = list(dict.fromkeys([*equity_universe, *etf_syms]))

        # Reuse cached market caps / ETF AUM from MongoDB; only fetch missing ones
        existing_caps_cursor = self._db["market_snapshots"].find(
            {"symbol": {"$in": cap_universe}, "market_cap": {"$gt": 0}},
            {"symbol": 1, "market_cap": 1},
        )
        market_caps: dict[str, float] = {
            d["symbol"]: float(d["market_cap"]) async for d in existing_caps_cursor
        }
        missing_cap_syms = [s for s in cap_universe if s not in market_caps]

        # 1. Fetch 1Y OHLCV + 5Y VIX + missing market caps + FRED macro + CNN
        batch_1y = await self._yahoo.fetch_daily_closes(all_syms, period="1y")
        vix_5y_batch = await self._yahoo.fetch_daily_closes(["^VIX"], period="5y")
        if missing_cap_syms:
            fetched_caps = await self._yahoo.fetch_market_caps(missing_cap_syms)
            market_caps.update(fetched_caps)
        macro_metrics, hy_oas_history = await self._fred.fetch_macro_bundle()
        cnn_fg = await self._cnn.fetch()

        now = utc_now()

        # 2. Upsert symbols & market_snapshots
        snapshot_ops: list[UpdateOne] = []
        symbol_ops: list[UpdateOne] = []
        levels_by_symbol: dict[str, dict[str, Any]] = {}

        for sym, closes in batch_1y.closes_by_symbol.items():
            vols = batch_1y.volumes_by_symbol.get(sym)
            lvl = compute_ticker_levels(closes, vols)
            as_of_date = batch_1y.latest_date_by_symbol[sym]
            b_meta = bench_meta.get(sym)
            etf_item = etf_meta.get(sym)
            sec_info = symbol_to_sector.get(sym)
            ai_info = symbol_to_ai.get(sym)
            sp_item = sp500_meta.get(sym)
            mcap = market_caps.get(sym)
            gics_key = gics_sector_key(sp_item.gics_sector if sp_item else None)

            if b_meta:
                cat = b_meta.category
                disp_name = b_meta.name
                disp_cn = b_meta.name_cn
                sec_key = sec_info[0] if sec_info else gics_key
                sec_cn = sec_info[1] if sec_info else (sp_item.gics_sector_cn if sp_item else None)
            elif etf_item and sym not in sp500_meta:
                cat = "etf"
                disp_name = etf_item.name
                disp_cn = etf_item.name_cn
                sec_key = None
                sec_cn = etf_item.group_cn
            else:
                cat = "equity"
                disp_name = sp_item.name if sp_item else sym
                disp_cn = sym
                sec_key = sec_info[0] if sec_info else gics_key
                sec_cn = sec_info[1] if sec_info else (sp_item.gics_sector_cn if sp_item else None)

            doc = {
                "symbol": sym,
                "name": disp_name,
                "name_cn": disp_cn,
                "category": cat,
                # Curated 12-theme sector wins; everything else falls back to its GICS
                # bucket so the 主题赛道 filter can see the whole universe, not just 100.
                "sector": sec_key,
                "sector_cn": sec_cn,
                "gics_sector": sp_item.gics_sector if sp_item else None,
                "gics_sector_cn": sp_item.gics_sector_cn if sp_item else None,
                "ai_chain_stage_key": ai_info[0] if ai_info else None,
                "ai_chain_stage_cn": ai_info[1] if ai_info else None,
                "ai_chain_subsector_cn": ai_info[2] if ai_info else None,
                "is_sp500": sp_item is not None,
                "market_cap": mcap,
                "as_of_date": as_of_date,
                "quote": {
                    "price": lvl.latest_close,
                    "prev_close": lvl.prev_close,
                    "change_pct": lvl.change_pct,
                    "fetched_at": now,
                },
                "returns": {
                    "w1": lvl.ret_1w_pct,
                    "m1": lvl.ret_1m_pct,
                    "m3": lvl.ret_3m_pct,
                },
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
                    "above_ma50_prev_1w": lvl.above_ma50_prev_1w,
                    "above_ma50_prev_1m": lvl.above_ma50_prev_1m,
                    "above_ma50_prev_3m": lvl.above_ma50_prev_3m,
                },
                "sparkline_30d": lvl.sparkline_30d,
                "candles_30d": batch_1y.candles_30d_by_symbol.get(sym, []),
                "updated_at": now,
            }
            levels_by_symbol[sym] = doc
            snapshot_ops.append(UpdateOne({"symbol": sym}, {"$set": doc}, upsert=True))
            symbol_ops.append(
                UpdateOne(
                    {"symbol": sym},
                    {
                        "$set": {
                            "symbol": sym,
                            "name": doc["name"],
                            "name_cn": doc["name_cn"],
                            "sector": doc["sector"],
                            "market_cap": mcap,
                            "tier": 1,
                            "updated_at": now,
                        }
                    },
                    upsert=True,
                )
            )

        if symbol_ops:
            await self._db["symbols"].bulk_write(symbol_ops, ordered=False)
        if snapshot_ops:
            await self._db["market_snapshots"].bulk_write(snapshot_ops, ordered=False)

        # Remove stale sector docs not in current seed taxonomy
        valid_sector_keys = [s.key for s in seed.sectors]

        # 3. Compute Market Breadth across full ~550-stock equity universe
        equity_docs = [levels_by_symbol[sym] for sym in equity_universe if sym in levels_by_symbol]
        advancers = sum(1 for d in equity_docs if (d["quote"]["change_pct"] or 0.0) > 0)
        decliners = sum(1 for d in equity_docs if (d["quote"]["change_pct"] or 0.0) < 0)
        unchanged = len(equity_docs) - advancers - decliners
        with_ma50 = [d for d in equity_docs if d["levels"]["ma50"] is not None]
        above_ma50_count = sum(
            1 for d in with_ma50 if d["quote"]["price"] > float(d["levels"]["ma50"])
        )
        above_ma50_pct = (
            round((above_ma50_count / len(with_ma50)) * 100.0, 1) if with_ma50 else 50.0
        )

        # 4. Compute 4-factor Sentiment & VIX 5Y stats
        vix_1y = batch_1y.closes_by_symbol.get("^VIX", [])
        vix_5y = vix_5y_batch.closes_by_symbol.get("^VIX", vix_1y)
        vix_stats = compute_vix_stats(vix_5y) if vix_5y else None

        spx_doc = levels_by_symbol.get("^GSPC")
        spx_close = spx_doc["quote"]["price"] if spx_doc else None
        spx_ma200 = spx_doc["levels"]["ma200"] if spx_doc else None

        sentiment = compute_four_factor_sentiment(
            vix_1y_closes=vix_1y,
            spx_close=spx_close,
            spx_ma200=spx_ma200,
            breadth_ma50_pct=above_ma50_pct if with_ma50 else None,
            hy_oas_1y_values=hy_oas_history,
        )

        trade_date = batch_1y.latest_date_by_symbol.get("^GSPC") or next(
            iter(batch_1y.latest_date_by_symbol.values()), now.strftime("%Y-%m-%d")
        )

        cnn_payload: dict[str, Any] | None = asdict(cnn_fg) if cnn_fg else None
        if cnn_payload is None:
            prev_with_cnn = await self._db["market_sentiment_daily"].find_one(
                {"cnn": {"$ne": None}}, sort=[("trade_date", -1)]
            )
            if prev_with_cnn and isinstance(prev_with_cnn.get("cnn"), dict):
                cnn_payload = prev_with_cnn["cnn"]

        await self._db["market_sentiment_daily"].update_one(
            {"trade_date": trade_date},
            {
                "$set": {
                    "trade_date": trade_date,
                    "composite_score": sentiment.composite_score,
                    "regime": sentiment.regime.value,
                    "regime_cn": sentiment.regime_cn,
                    "factors": [asdict(f) for f in sentiment.factors],
                    "degraded_factors": sentiment.degraded_factors,
                    "cnn": cnn_payload,
                    "vix": asdict(vix_stats) if vix_stats else None,
                    "breadth": {
                        "total_tracked": len(equity_docs),
                        "advancers": advancers,
                        "decliners": decliners,
                        "unchanged": unchanged,
                        "above_ma50_count": above_ma50_count,
                        "above_ma50_pct": above_ma50_pct,
                    },
                    "updated_at": now,
                }
            },
            upsert=True,
        )

        # 5. Compute 1d Sector Summaries + 1w/1m/3m Sector Rotation Heat Scores
        await self._db["sector_rotation_daily"].delete_many(
            {"trade_date": trade_date, "sector_key": {"$nin": valid_sector_keys}}
        )
        sector_ops: list[UpdateOne] = []
        for sec in seed.sectors:
            sec_docs = [levels_by_symbol[s] for s in sec.symbols if s in levels_by_symbol]
            if not sec_docs:
                continue
            changes = [float(d["quote"]["change_pct"] or 0.0) for d in sec_docs]
            dds = [float(d["levels"]["drawdown_52w_pct"]) for d in sec_docs]
            ranked = sorted(
                sec_docs, key=lambda d: float(d["quote"]["change_pct"] or 0.0), reverse=True
            )
            leader = ranked[0]
            laggard = ranked[-1]
            sector_ops.append(
                UpdateOne(
                    {"trade_date": trade_date, "sector_key": sec.key, "horizon": "1d"},
                    {
                        "$set": {
                            "trade_date": trade_date,
                            "sector_key": sec.key,
                            "horizon": "1d",
                            "name_cn": sec.name_cn,
                            "name_en": sec.name_en,
                            "stock_count": len(sec_docs),
                            "avg_change_pct": round(sum(changes) / len(changes), 2),
                            "avg_drawdown_52w_pct": round(sum(dds) / len(dds), 2),
                            "leader_symbol": leader["symbol"],
                            "leader_change_pct": leader["quote"]["change_pct"],
                            "laggard_symbol": laggard["symbol"],
                            "laggard_change_pct": laggard["quote"]["change_pct"],
                            "updated_at": now,
                        }
                    },
                    upsert=True,
                )
            )

        horizon_specs = [
            ("1w", "w1", "above_ma50_prev_1w"),
            ("1m", "m1", "above_ma50_prev_1m"),
            ("3m", "m3", "above_ma50_prev_3m"),
        ]
        for horizon, ret_key, prev_b_key in horizon_specs:
            spx_ret = float((spx_doc["returns"][ret_key] if spx_doc else 0.0) or 0.0)
            rot_inputs: list[SectorRotationInput] = []
            for sec in seed.sectors:
                sec_docs = [levels_by_symbol[s] for s in sec.symbols if s in levels_by_symbol]
                if not sec_docs:
                    continue
                rets = [
                    float(d["returns"][ret_key])
                    for d in sec_docs
                    if d["returns"][ret_key] is not None
                ]
                if not rets:
                    continue
                vols = [
                    float(d["levels"]["vol_ratio_5_20"])
                    for d in sec_docs
                    if d["levels"]["vol_ratio_5_20"] is not None
                ]
                ma50_now_docs = [d for d in sec_docs if d["levels"]["ma50"] is not None]
                b_now = (
                    (
                        sum(
                            1
                            for d in ma50_now_docs
                            if d["quote"]["price"] > float(d["levels"]["ma50"])
                        )
                        / len(ma50_now_docs)
                    )
                    * 100.0
                    if ma50_now_docs
                    else 50.0
                )
                prev_flags = [
                    bool(d["levels"][prev_b_key])
                    for d in sec_docs
                    if d["levels"][prev_b_key] is not None
                ]
                b_prev = (
                    (sum(1 for f in prev_flags if f) / len(prev_flags)) * 100.0
                    if prev_flags
                    else b_now
                )

                rot_inputs.append(
                    SectorRotationInput(
                        sector_key=sec.key,
                        name_cn=sec.name_cn,
                        name_en=sec.name_en,
                        stock_count=len(sec_docs),
                        sector_return_pct=sum(rets) / len(rets),
                        benchmark_return_pct=spx_ret,
                        avg_vol_ratio_5_20=(sum(vols) / len(vols)) if vols else 1.0,
                        breadth_now_pct=b_now,
                        breadth_prev_pct=b_prev,
                    )
                )

            for r in compute_sector_rotation(rot_inputs):
                sector_ops.append(
                    UpdateOne(
                        {"trade_date": trade_date, "sector_key": r.sector_key, "horizon": horizon},
                        {
                            "$set": {
                                **asdict(r),
                                "trade_date": trade_date,
                                "horizon": horizon,
                                "updated_at": now,
                            }
                        },
                        upsert=True,
                    )
                )

        if sector_ops:
            await self._db["sector_rotation_daily"].bulk_write(sector_ops, ordered=False)

        # 6. Upsert FRED macro metrics
        macro_ops = [
            UpdateOne(
                {"series_id": m.series_id, "obs_date": m.obs_date},
                {"$set": {**asdict(m), "updated_at": now}},
                upsert=True,
            )
            for m in macro_metrics
        ]
        if macro_ops:
            await self._db["macro_fred_series"].bulk_write(macro_ops, ordered=False)

        duration_ms = int((utc_now() - started_at).total_seconds() * 1000)
        status = JobStatus.SUCCEEDED if not batch_1y.failed_symbols else JobStatus.DEGRADED

        await self._db["job_runs"].insert_one(
            {
                "job_name": "sync_overview",
                "run_id": run_id,
                "started_at": started_at,
                "finished_at": utc_now(),
                "duration_ms": duration_ms,
                "status": status.value,
                "processed_count": len(levels_by_symbol),
                "failed_symbols": batch_1y.failed_symbols,
                "error_message": None,
            }
        )

        logger.info(
            "overview.sync_completed",
            run_id=run_id,
            status=status.value,
            processed=len(levels_by_symbol),
            failed=batch_1y.failed_symbols,
            duration_ms=duration_ms,
        )

        return SyncResultResponse(
            run_id=run_id,
            status=status,
            duration_ms=duration_ms,
            processed_symbols=len(levels_by_symbol),
            failed_symbols=batch_1y.failed_symbols,
            updated_at_utc=now,
        )

    async def sync_hot(self) -> dict[str, int]:
        """Fast refresh for core leaders, user watchlists, and market benchmarks."""
        from carlin_dash.interfaces.http.v1.screener import CORE_LEADER_SYMBOLS
        from carlin_dash.interfaces.http.v1.watchlist import _fetch_enrichments_sync

        seed = load_seed_config()
        bench_syms = [b.symbol for b in seed.benchmarks]
        wl_cursor = self._db["user_watchlists"].find(
            {"in_watchlist": {"$ne": False}}, {"symbol": 1}
        )
        wl_syms = [str(d["symbol"]) async for d in wl_cursor]

        hot_equities = list(dict.fromkeys([*CORE_LEADER_SYMBOLS, *wl_syms, "QQQ", "SPY"]))
        all_hot = list(dict.fromkeys([*bench_syms, *hot_equities]))

        batch_1y = await self._yahoo.fetch_daily_closes(all_hot, period="1y")

        now = utc_now()
        ops: list[UpdateOne] = []
        for sym, closes in batch_1y.closes_by_symbol.items():
            vols = batch_1y.volumes_by_symbol.get(sym)
            lvl = compute_ticker_levels(closes, vols)
            as_of_date = batch_1y.latest_date_by_symbol[sym]
            update_fields: dict[str, Any] = {
                "as_of_date": as_of_date,
                "quote": {
                    "price": lvl.latest_close,
                    "prev_close": lvl.prev_close,
                    "change_pct": lvl.change_pct,
                    "fetched_at": now,
                },
                "returns": {
                    "w1": lvl.ret_1w_pct,
                    "m1": lvl.ret_1m_pct,
                    "m3": lvl.ret_3m_pct,
                },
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
                    "above_ma50_prev_1w": lvl.above_ma50_prev_1w,
                    "above_ma50_prev_1m": lvl.above_ma50_prev_1m,
                    "above_ma50_prev_3m": lvl.above_ma50_prev_3m,
                },
                "sparkline_30d": lvl.sparkline_30d,
                "candles_30d": batch_1y.candles_30d_by_symbol.get(sym, []),
                "updated_at": now,
            }
            ops.append(UpdateOne({"symbol": sym}, {"$set": update_fields}, upsert=False))

        # Persist quotes before the slow fundamentals enrichment so a 9:30 ET run never
        # holds the price snapshot hostage to dozens of yfinance info calls.
        if ops:
            await self._db["market_snapshots"].bulk_write(ops, ordered=False)

        enrichments = await asyncio.to_thread(_fetch_enrichments_sync, hot_equities)
        enrich_ops = [
            UpdateOne({"symbol": sym}, {"$set": {"enriched_at": now}}, upsert=False)
            for sym in enrichments
        ]
        if enrich_ops:
            await self._db["market_snapshots"].bulk_write(enrich_ops, ordered=False)

        # Refresh extended-hours quotes for the full equity/ETF universe via the batch
        # quote endpoint (a handful of HTTP calls) so every ticker — not just core
        # leaders — carries a current-session, date-validated ext_quote.
        from carlin_dash.application.services.ext_quotes import refresh_ext_quotes
        from carlin_dash.domain.market_session import current_us_session

        if current_us_session(now)[0] in ("pre", "post", "overnight"):
            all_ext_syms = [
                str(d["symbol"])
                async for d in self._db["market_snapshots"].find(
                    {"category": {"$in": ["equity", "etf"]}}, {"symbol": 1}
                )
            ]
            try:
                await refresh_ext_quotes(self._db, all_ext_syms, now)
            except Exception as exc:
                logger.debug("sync_hot.ext_refresh_failed", error=str(exc))

        return {
            "processed": len(batch_1y.closes_by_symbol),
            "failed": len(batch_1y.failed_symbols),
        }

    async def get_overview(self) -> DashboardOverviewResponse:
        """Fast read-only query against precomputed MongoDB collections."""
        seed = load_seed_config()
        bench_order = [b.symbol for b in seed.benchmarks]

        sent_doc = await self._db["market_sentiment_daily"].find_one({}, sort=[("trade_date", -1)])
        if sent_doc is None:
            return DashboardOverviewResponse(
                synced=False,
                updated_at_utc=None,
                trade_date=None,
                benchmarks=[],
                sentiment=None,
                vix=None,
                breadth=None,
                sectors=[],
                top_gainers=[],
                top_losers=[],
                macro=[],
            )

        trade_date: str = sent_doc["trade_date"]
        updated_at: datetime = sent_doc["updated_at"]

        bench_cursor = self._db["market_snapshots"].find({"symbol": {"$in": bench_order}})
        bench_docs = {d["symbol"]: d async for d in bench_cursor}
        await apply_live_quotes(list(bench_docs.values()), utc_now())
        benchmarks: list[AssetCardDTO] = []
        for sym in bench_order:
            d = bench_docs.get(sym)
            if not d:
                continue
            levels = d["levels"]
            price = float(d["quote"]["price"])
            high_52w = float(levels["high_52w"])
            raw_low_52w = levels.get("low_52w")
            low_52w = float(raw_low_52w) if raw_low_52w is not None else None
            pos_52w_pct: float | None = None
            if low_52w is not None and high_52w > low_52w:
                pos_52w_pct = round(
                    max(0.0, min(100.0, (price - low_52w) / (high_52w - low_52w) * 100.0)), 1
                )
            ma200 = float(levels["ma200"]) if levels.get("ma200") is not None else None
            dist_ma200_pct = (
                float(levels["dist_ma200_pct"])
                if levels.get("dist_ma200_pct") is not None
                else (round((price / ma200 - 1.0) * 100.0, 2) if ma200 and ma200 > 0 else None)
            )
            # 老快照没有写 ema20，回落到 30 日收盘序列自算，保证点位表三线齐全
            raw_ema20 = levels.get("ema20")
            ema20 = (
                float(raw_ema20)
                if raw_ema20 is not None
                else compute_ema(d.get("sparkline_30d") or [], 20)
            )
            dist_ema20_pct = (
                float(levels["dist_ema20_pct"])
                if levels.get("dist_ema20_pct") is not None
                else (round((price / ema20 - 1.0) * 100.0, 2) if ema20 and ema20 > 0 else None)
            )
            benchmarks.append(
                AssetCardDTO(
                    symbol=d["symbol"],
                    name=d["name"],
                    name_cn=d["name_cn"],
                    category=d["category"],
                    price=price,
                    change_pct=d["quote"]["change_pct"],
                    high_52w=high_52w,
                    low_52w=low_52w,
                    pos_52w_pct=pos_52w_pct,
                    drawdown_52w_pct=levels["drawdown_52w_pct"],
                    ema20=ema20,
                    ma50=levels["ma50"],
                    ma200=ma200,
                    dist_ema20_pct=dist_ema20_pct,
                    dist_ma50_pct=levels["dist_ma50_pct"],
                    dist_ma200_pct=dist_ma200_pct,
                    sparkline_30d=d.get("sparkline_30d", []),
                    candles_30d=[
                        MiniCandleDTO(**c)
                        for c in (d.get("candles_30d") or [])
                        if isinstance(c, dict)
                    ],
                    as_of_date=d["as_of_date"],
                )
            )

        sec_order = {s.key: idx for idx, s in enumerate(seed.sectors)}
        sec_cursor = self._db["sector_rotation_daily"].find(
            {"trade_date": trade_date, "horizon": "1d", "sector_key": {"$in": list(sec_order)}}
        )
        raw_sectors = [d async for d in sec_cursor]
        raw_sectors.sort(key=lambda d: sec_order.get(d["sector_key"], 999))
        sectors = [
            SectorSummaryDTO(
                key=d["sector_key"],
                name_cn=d["name_cn"],
                name_en=d["name_en"],
                stock_count=d["stock_count"],
                avg_change_pct=d["avg_change_pct"],
                avg_drawdown_52w_pct=d["avg_drawdown_52w_pct"],
                leader_symbol=d.get("leader_symbol"),
                leader_change_pct=d.get("leader_change_pct"),
                laggard_symbol=d.get("laggard_symbol"),
                laggard_change_pct=d.get("laggard_change_pct"),
            )
            for d in raw_sectors
        ]

        valid_equity_syms = [s for sec in seed.sectors for s in sec.symbols]
        eq_cursor = self._db["market_snapshots"].find(
            {"symbol": {"$in": valid_equity_syms}, "quote.change_pct": {"$ne": None}}
        )
        equities = [d async for d in eq_cursor]
        await apply_live_quotes(equities, utc_now())
        equities_sorted = sorted(
            equities, key=lambda d: float(d["quote"]["change_pct"]), reverse=True
        )

        def _to_mover(d: dict[str, Any]) -> MoverDTO:
            return MoverDTO(
                symbol=d["symbol"],
                sector_cn=d.get("sector_cn") or "其他",
                price=d["quote"]["price"],
                change_pct=float(d["quote"]["change_pct"]),
                drawdown_52w_pct=d["levels"]["drawdown_52w_pct"],
                sparkline_30d=d.get("sparkline_30d", []),
            )

        top_gainers = [_to_mover(d) for d in equities_sorted[:5]]
        top_losers = [_to_mover(d) for d in reversed(equities_sorted[-5:])]

        macro_order = ["DGS10", "DFF", "CPIAUCSL", "UNRATE", "BAMLH0A0HYM2", "UMCSENT"]
        macro: list[MacroMetricDTO] = []
        for sid in macro_order:
            mdoc = await self._db["macro_fred_series"].find_one(
                {"series_id": sid}, sort=[("obs_date", -1)]
            )
            if mdoc:
                macro.append(
                    MacroMetricDTO(
                        series_id=mdoc["series_id"],
                        label_cn=mdoc["label_cn"],
                        obs_date=mdoc["obs_date"],
                        value=mdoc["value"],
                        display_value=mdoc["display_value"],
                        delta=mdoc.get("delta"),
                        delta_display=mdoc["delta_display"],
                    )
                )

        sentiment_dto = SentimentOverviewDTO(
            composite_score=sent_doc["composite_score"],
            regime=MarketRegime(sent_doc["regime"]),
            regime_cn=sent_doc["regime_cn"],
            factors=[SentimentFactorDTO(**f) for f in sent_doc.get("factors", [])],
            degraded_factors=sent_doc.get("degraded_factors", []),
            cnn=CnnComparisonDTO(**sent_doc["cnn"]) if sent_doc.get("cnn") else None,
        )
        vix_dto = VixOverviewDTO(**sent_doc["vix"]) if sent_doc.get("vix") else None
        breadth_dto = BreadthOverviewDTO(**sent_doc["breadth"]) if sent_doc.get("breadth") else None

        return DashboardOverviewResponse(
            synced=True,
            updated_at_utc=updated_at,
            trade_date=trade_date,
            benchmarks=benchmarks,
            sentiment=sentiment_dto,
            vix=vix_dto,
            breadth=breadth_dto,
            sectors=sectors,
            top_gainers=top_gainers,
            top_losers=top_losers,
            macro=macro,
        )

    async def get_sectors_workspace(self) -> SectorsWorkspaceResponse:
        """Fast read-only query for AI Chain (8x35), S&P 500 (~550), and 12 Core Sectors."""
        seed = load_seed_config()
        ai_chain_cfg = load_ai_chain_config()
        sp500_list = await load_sp500_constituents()
        sent_doc = await self._db["market_sentiment_daily"].find_one({}, sort=[("trade_date", -1)])
        if sent_doc is None:
            return SectorsWorkspaceResponse(
                synced=False,
                trade_date=None,
                updated_at_utc=None,
                total_universe_count=0,
                sectors=[],
                sp500_sectors=[],
                ai_chain=[],
                rotation_1w=[],
                rotation_1m=[],
                rotation_3m=[],
            )

        trade_date: str = sent_doc["trade_date"]
        updated_at: datetime = sent_doc["updated_at"]

        snap_cursor = self._db["market_snapshots"].find({"category": "equity"})
        snaps = {d["symbol"]: d async for d in snap_cursor}

        # Kick off a background refresh for stale extended-hours quotes (SectorsPage polls
        # every 60s, so the next poll picks up fresh values).
        from carlin_dash.application.services.ext_quotes import is_ext_stale, refresh_ext_quotes

        ws_now = utc_now()
        # Regular session: overlay live quotes so constituents, sector averages and the
        # treemap reflect the current tape instead of the last cron snapshot.
        await apply_live_quotes(list(snaps.values()), ws_now)
        stale_ext_syms = [sym for sym, d in snaps.items() if is_ext_stale(d, ws_now)]
        if stale_ext_syms:

            async def _refresh_ws_ext() -> None:
                try:
                    await refresh_ext_quotes(self._db, stale_ext_syms, ws_now)
                except Exception as exc:
                    logger.debug("sectors.ext_refresh_failed", error=str(exc))

            _task = asyncio.create_task(_refresh_ws_ext())
            _WS_BG_TASKS.add(_task)
            _task.add_done_callback(_WS_BG_TASKS.discard)

        fin_cursor = self._db["stock_financials"].find(
            {}, {"_id": 1, "revenue_trend": {"$slice": -1}}
        )
        gm_map: dict[str, float] = {}
        async for fdoc in fin_cursor:
            trend = fdoc.get("revenue_trend")
            if isinstance(trend, list) and trend:
                gm_val = trend[-1].get("gross_margin_pct")
                if gm_val is not None:
                    gm_map[str(fdoc["_id"])] = float(gm_val)

        def _build_constituent(
            sym: str, sector_key: str, sector_cn: str
        ) -> SectorConstituentDTO | None:
            d = snaps.get(sym)
            if not d:
                return None
            rets = d.get("returns") or {}
            lvls = d.get("levels") or {}
            ext = current_ext_quote(d)
            ext_session_raw = ext.get("session")
            ext_session: Literal["pre", "post", "overnight"] | None = (
                ext_session_raw if ext_session_raw in ("pre", "post", "overnight") else None
            )
            gm = gm_map.get(sym)
            if gm is None:
                prof_gm = (d.get("profile") or {}).get("gross_margin_pct")
                if prof_gm is not None:
                    gm = float(prof_gm)
            return SectorConstituentDTO(
                symbol=sym,
                name=str(d.get("name") or sym),
                sector_key=sector_key,
                sector_cn=sector_cn,
                price=d["quote"]["price"],
                change_pct=d["quote"]["change_pct"],
                ret_1w_pct=rets.get("w1"),
                ret_1m_pct=rets.get("m1"),
                ret_3m_pct=rets.get("m3"),
                high_52w=lvls["high_52w"],
                drawdown_52w_pct=lvls["drawdown_52w_pct"],
                ma50=lvls.get("ma50"),
                ma200=lvls.get("ma200"),
                dist_ma50_pct=lvls.get("dist_ma50_pct"),
                market_cap=d.get("market_cap"),
                gross_margin_pct=round(gm, 1) if gm is not None else None,
                ext_session=ext_session,
                ext_price=ext.get("price"),
                ext_change_pct=ext.get("change_pct"),
                vol_ratio_5_20=lvls.get("vol_ratio_5_20"),
                sparkline_30d=d.get("sparkline_30d", []),
            )

        def _enrich_group_stats(
            consts: list[SectorConstituentDTO],
        ) -> tuple[
            list[SectorConstituentDTO],
            float,
            str | None,
            float | None,
            str | None,
            float | None,
        ]:
            ordered = sorted(consts, key=lambda c: c.market_cap or 0.0, reverse=True)
            total_mcap = sum(c.market_cap or 0.0 for c in ordered)
            enriched = [
                c.model_copy(
                    update={
                        "cap_share_pct": (
                            round((c.market_cap / total_mcap) * 100.0, 1)
                            if total_mcap > 0 and c.market_cap
                            else None
                        )
                    }
                )
                for c in ordered
            ]
            leader_sym = (
                enriched[0].symbol if enriched and (enriched[0].market_cap or 0.0) > 0 else None
            )
            leader_share = enriched[0].cap_share_pct if leader_sym else None
            runner_up_sym = (
                enriched[1].symbol
                if len(enriched) > 1 and (enriched[1].market_cap or 0.0) > 0
                else None
            )
            gms = [c.gross_margin_pct for c in enriched if c.gross_margin_pct is not None]
            med_gm = round(float(median(gms)), 1) if gms else None
            return enriched, total_mcap, leader_sym, leader_share, runner_up_sym, med_gm

        def _avg(vals: list[float]) -> float:
            return round(sum(vals) / len(vals), 2) if vals else 0.0

        # 1. 12 Core Themes — curated seed symbols + ALL remaining ~500 S&P 500 mapped cleanly
        curated_theme_by_sym: dict[str, str] = {}
        theme_symbols: dict[str, list[str]] = {}
        for sec in seed.sectors:
            theme_symbols[sec.key] = list(sec.symbols)
            for sym in sec.symbols:
                curated_theme_by_sym[sym] = sec.key

        for sp_item in sp500_list:
            if sp_item.symbol in curated_theme_by_sym:
                continue
            target_key = _classify_sp500_to_theme(sp_item)
            if target_key in theme_symbols:
                theme_symbols[target_key].append(sp_item.symbol)

        sectors_out: list[SectorDetailDTO] = []
        for sec in seed.sectors:
            dedup_syms = list(dict.fromkeys(theme_symbols.get(sec.key, sec.symbols)))
            constituents = [
                c
                for s in dedup_syms
                if (c := _build_constituent(s, sec.key, sec.name_cn)) is not None
            ]
            if not constituents:
                continue
            constituents, *_ = _enrich_group_stats(constituents)
            chg_vals = [c.change_pct for c in constituents if c.change_pct is not None]
            w1_vals = [c.ret_1w_pct for c in constituents if c.ret_1w_pct is not None]
            m1_vals = [c.ret_1m_pct for c in constituents if c.ret_1m_pct is not None]
            sectors_out.append(
                SectorDetailDTO(
                    key=sec.key,
                    name_cn=sec.name_cn,
                    name_en=sec.name_en,
                    stock_count=len(constituents),
                    avg_change_pct=_avg(chg_vals),
                    avg_ret_1w_pct=_avg(w1_vals) if w1_vals else None,
                    avg_ret_1m_pct=_avg(m1_vals) if m1_vals else None,
                    avg_drawdown_52w_pct=_avg([c.drawdown_52w_pct for c in constituents]),
                    constituents=constituents,
                )
            )

        # 2. S&P 500 (~500+ stocks grouped by 11 GICS sectors)
        gics_groups: dict[str, tuple[str, list[str]]] = {}
        for item in sp500_list:
            key = item.gics_sector.lower().replace(" ", "_")
            if key not in gics_groups:
                gics_groups[key] = (item.gics_sector_cn, [])
            gics_groups[key][1].append(item.symbol)

        sp500_sectors_out: list[SectorDetailDTO] = []
        for key, (name_cn, syms) in gics_groups.items():
            constituents = [
                c for s in syms if (c := _build_constituent(s, key, name_cn)) is not None
            ]
            if not constituents:
                continue
            constituents, *_ = _enrich_group_stats(constituents)
            chg_vals = [c.change_pct for c in constituents if c.change_pct is not None]
            w1_vals = [c.ret_1w_pct for c in constituents if c.ret_1w_pct is not None]
            m1_vals = [c.ret_1m_pct for c in constituents if c.ret_1m_pct is not None]
            sp500_sectors_out.append(
                SectorDetailDTO(
                    key=key,
                    name_cn=name_cn,
                    name_en=key,
                    stock_count=len(constituents),
                    avg_change_pct=_avg(chg_vals),
                    avg_ret_1w_pct=_avg(w1_vals) if w1_vals else None,
                    avg_ret_1m_pct=_avg(m1_vals) if m1_vals else None,
                    avg_drawdown_52w_pct=_avg([c.drawdown_52w_pct for c in constituents]),
                    constituents=constituents,
                )
            )
        sp500_sectors_out.sort(
            key=lambda s: sum(c.market_cap or 0.0 for c in s.constituents), reverse=True
        )

        # 3. AI Industry Chain (8 Primary Stages x 35 Secondary Subsectors)
        ai_chain_out: list[AiStageDTO] = []
        for stage in sorted(ai_chain_cfg.stages, key=lambda st: st.order):
            subs_out: list[AiSubsectorDTO] = []
            stage_unique: dict[str, SectorConstituentDTO] = {}
            for sub in stage.subsectors:
                sub_consts = [
                    c
                    for s in sub.symbols
                    if (c := _build_constituent(s, sub.key, sub.name_cn)) is not None
                ]
                if not sub_consts:
                    continue
                for c in sub_consts:
                    stage_unique[c.symbol] = c
                (
                    sub_enriched,
                    sub_mcap,
                    sub_leader,
                    sub_leader_share,
                    sub_runner_up,
                    sub_med_gm,
                ) = _enrich_group_stats(sub_consts)
                sub_chg = [c.change_pct for c in sub_enriched if c.change_pct is not None]
                sub_w1 = [c.ret_1w_pct for c in sub_enriched if c.ret_1w_pct is not None]
                sub_m1 = [c.ret_1m_pct for c in sub_enriched if c.ret_1m_pct is not None]
                subs_out.append(
                    AiSubsectorDTO(
                        key=sub.key,
                        name_cn=sub.name_cn,
                        stock_count=len(sub_enriched),
                        total_market_cap=sub_mcap,
                        leader_symbol=sub_leader,
                        leader_cap_share_pct=sub_leader_share,
                        runner_up_symbol=sub_runner_up,
                        median_gross_margin_pct=sub_med_gm,
                        avg_change_pct=_avg(sub_chg),
                        avg_ret_1w_pct=_avg(sub_w1) if sub_w1 else None,
                        avg_ret_1m_pct=_avg(sub_m1) if sub_m1 else None,
                        avg_drawdown_52w_pct=_avg([c.drawdown_52w_pct for c in sub_enriched]),
                        constituents=sub_enriched,
                    )
                )
            (
                st_enriched,
                st_mcap,
                st_leader,
                st_leader_share,
                st_runner_up,
                st_med_gm,
            ) = _enrich_group_stats(list(stage_unique.values()))
            st_chg = [c.change_pct for c in st_enriched if c.change_pct is not None]
            st_w1 = [c.ret_1w_pct for c in st_enriched if c.ret_1w_pct is not None]
            st_m1 = [c.ret_1m_pct for c in st_enriched if c.ret_1m_pct is not None]

            stage_links: list[SupplyLinkDTO] = []
            for link in stage.supply_links:
                from_snap = snaps.get(link.from_symbol)
                from_quote = (from_snap or {}).get("quote") or {}
                targets_out: list[SupplyLinkTargetDTO] = []
                for tgt_sym in link.to:
                    tgt_snap = snaps.get(tgt_sym)
                    tgt_quote = (tgt_snap or {}).get("quote") or {}
                    targets_out.append(
                        SupplyLinkTargetDTO(
                            symbol=tgt_sym,
                            name=(tgt_snap or {}).get("name") or tgt_sym,
                            change_pct=tgt_quote.get("change_pct"),
                        )
                    )
                stage_links.append(
                    SupplyLinkDTO(
                        from_symbol=link.from_symbol,
                        from_name=(from_snap or {}).get("name") or link.from_symbol,
                        from_change_pct=from_quote.get("change_pct"),
                        targets=targets_out,
                        note_cn=link.note_cn,
                    )
                )

            ai_chain_out.append(
                AiStageDTO(
                    key=stage.key,
                    order=stage.order,
                    type=stage.type,
                    name_cn=stage.name_cn,
                    name_en=stage.name_en,
                    desc_cn=stage.desc_cn,
                    stock_count=len(st_enriched),
                    subsector_count=len(subs_out),
                    total_market_cap=st_mcap,
                    leader_symbol=st_leader,
                    leader_cap_share_pct=st_leader_share,
                    runner_up_symbol=st_runner_up,
                    median_gross_margin_pct=st_med_gm,
                    avg_change_pct=_avg(st_chg),
                    avg_ret_1w_pct=_avg(st_w1) if st_w1 else None,
                    avg_ret_1m_pct=_avg(st_m1) if st_m1 else None,
                    avg_drawdown_52w_pct=_avg([c.drawdown_52w_pct for c in st_enriched]),
                    subsectors=subs_out,
                    supply_links=stage_links,
                )
            )
        ai_chain_out.sort(key=lambda st: st.total_market_cap, reverse=True)

        async def _load_rotation(horizon: str) -> list[RotationRankDTO]:
            cur = self._db["sector_rotation_daily"].find(
                {"trade_date": trade_date, "horizon": horizon}
            )
            docs = [d async for d in cur]
            docs.sort(key=lambda d: float(d.get("heat_score", 0.0)), reverse=True)
            return [
                RotationRankDTO(
                    sector_key=d["sector_key"],
                    name_cn=d["name_cn"],
                    name_en=d["name_en"],
                    stock_count=d["stock_count"],
                    sector_return_pct=d["sector_return_pct"],
                    rel_return_vs_spx_pct=d["rel_return_vs_spx_pct"],
                    avg_vol_ratio_5_20=d["avg_vol_ratio_5_20"],
                    breadth_delta_pct=d["breadth_delta_pct"],
                    heat_score=d["heat_score"],
                    regime_tag=d["regime_tag"],
                )
                for d in docs
            ]

        return SectorsWorkspaceResponse(
            synced=True,
            trade_date=trade_date,
            updated_at_utc=updated_at,
            total_universe_count=len(snaps),
            sectors=sectors_out,
            sp500_sectors=sp500_sectors_out,
            ai_chain=ai_chain_out,
            rotation_1w=await _load_rotation("1w"),
            rotation_1m=await _load_rotation("1m"),
            rotation_3m=await _load_rotation("3m"),
        )
