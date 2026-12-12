from dataclasses import asdict
from datetime import datetime
from typing import Any
from uuid import uuid4

import structlog
from pydantic import BaseModel
from pymongo import UpdateOne
from pymongo.asynchronous.database import AsyncDatabase

from carlin_dash.adapters.providers.cnn import CnnSentimentProvider
from carlin_dash.adapters.providers.fred import FredMacroProvider
from carlin_dash.adapters.providers.seed_loader import load_seed_config
from carlin_dash.adapters.providers.yahoo import YahooMarketProvider
from carlin_dash.core.time import utc_now
from carlin_dash.domain.metrics import compute_ticker_levels, compute_vix_stats
from carlin_dash.domain.models import JobStatus, MarketRegime
from carlin_dash.domain.sentiment import compute_four_factor_sentiment

logger = structlog.get_logger(__name__)


class AssetCardDTO(BaseModel):
    symbol: str
    name: str
    name_cn: str
    category: str
    price: float
    change_pct: float | None
    high_52w: float
    drawdown_52w_pct: float
    ma50: float | None
    ma200: float | None
    dist_ma50_pct: float | None
    sparkline_30d: list[float]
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


class SyncResultResponse(BaseModel):
    run_id: str
    status: JobStatus
    duration_ms: int
    processed_symbols: int
    failed_symbols: list[str]
    updated_at_utc: datetime


class OverviewSyncService:
    """Precomputation sync pipeline and fast MongoDB read service for Market Overview."""

    def __init__(self, db: AsyncDatabase[dict[str, Any]]) -> None:
        self._db = db
        self._yahoo = YahooMarketProvider()
        self._fred = FredMacroProvider()
        self._cnn = CnnSentimentProvider()

    async def sync_all(self) -> SyncResultResponse:
        run_id = uuid4().hex[:12]
        started_at = utc_now()
        seed = load_seed_config()

        bench_syms = [b.symbol for b in seed.benchmarks]
        sector_syms = [s for sec in seed.sectors for s in sec.symbols]
        all_syms = list(dict.fromkeys([*bench_syms, *sector_syms]))

        symbol_to_sector: dict[str, tuple[str, str]] = {}
        for sec in seed.sectors:
            for sym in sec.symbols:
                symbol_to_sector[sym] = (sec.key, sec.name_cn)

        bench_meta = {b.symbol: b for b in seed.benchmarks}

        # 1. Fetch 1Y daily closes for all symbols + 5Y VIX + FRED macro + CNN in parallel
        batch_1y = await self._yahoo.fetch_daily_closes(all_syms, period="1y")
        vix_5y_batch = await self._yahoo.fetch_daily_closes(["^VIX"], period="5y")
        macro_metrics, hy_oas_history = await self._fred.fetch_macro_bundle()
        cnn_fg = await self._cnn.fetch()

        now = utc_now()

        # 2. Upsert symbols & market_snapshots
        snapshot_ops: list[UpdateOne] = []
        symbol_ops: list[UpdateOne] = []
        levels_by_symbol: dict[str, dict[str, Any]] = {}

        for sym, closes in batch_1y.closes_by_symbol.items():
            lvl = compute_ticker_levels(closes)
            as_of_date = batch_1y.latest_date_by_symbol[sym]
            b_meta = bench_meta.get(sym)
            sec_info = symbol_to_sector.get(sym)

            doc = {
                "symbol": sym,
                "name": b_meta.name if b_meta else sym,
                "name_cn": b_meta.name_cn if b_meta else sym,
                "category": b_meta.category if b_meta else "equity",
                "sector": sec_info[0] if sec_info else None,
                "sector_cn": sec_info[1] if sec_info else None,
                "as_of_date": as_of_date,
                "quote": {
                    "price": lvl.latest_close,
                    "prev_close": lvl.prev_close,
                    "change_pct": lvl.change_pct,
                    "fetched_at": now,
                },
                "levels": {
                    "high_52w": lvl.high_52w,
                    "low_52w": lvl.low_52w,
                    "drawdown_52w_pct": lvl.drawdown_52w_pct,
                    "ma50": lvl.ma50,
                    "ma200": lvl.ma200,
                    "dist_ma50_pct": lvl.dist_ma50_pct,
                    "dist_ma200_pct": lvl.dist_ma200_pct,
                },
                "sparkline_30d": lvl.sparkline_30d,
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

        # 3. Compute Market Breadth across core equity pool
        equity_docs = [
            levels_by_symbol[sym] for sym in dict.fromkeys(sector_syms) if sym in levels_by_symbol
        ]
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

        trade_date = (
            batch_1y.latest_date_by_symbol.get("^GSPC")
            or next(iter(batch_1y.latest_date_by_symbol.values()), now.strftime("%Y-%m-%d"))
        )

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
                    "cnn": asdict(cnn_fg) if cnn_fg else None,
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

        # 5. Compute 11 Sector Summaries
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
        status = (
            JobStatus.SUCCEEDED
            if not batch_1y.failed_symbols
            else JobStatus.DEGRADED
        )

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

    async def get_overview(self) -> DashboardOverviewResponse:
        """Fast read-only query against precomputed MongoDB collections."""
        seed = load_seed_config()
        bench_order = [b.symbol for b in seed.benchmarks]

        sent_doc = await self._db["market_sentiment_daily"].find_one(
            {}, sort=[("trade_date", -1)]
        )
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

        # Benchmarks
        bench_cursor = self._db["market_snapshots"].find({"symbol": {"$in": bench_order}})
        bench_docs = {d["symbol"]: d async for d in bench_cursor}
        benchmarks: list[AssetCardDTO] = []
        for sym in bench_order:
            d = bench_docs.get(sym)
            if not d:
                continue
            benchmarks.append(
                AssetCardDTO(
                    symbol=d["symbol"],
                    name=d["name"],
                    name_cn=d["name_cn"],
                    category=d["category"],
                    price=d["quote"]["price"],
                    change_pct=d["quote"]["change_pct"],
                    high_52w=d["levels"]["high_52w"],
                    drawdown_52w_pct=d["levels"]["drawdown_52w_pct"],
                    ma50=d["levels"]["ma50"],
                    ma200=d["levels"]["ma200"],
                    dist_ma50_pct=d["levels"]["dist_ma50_pct"],
                    sparkline_30d=d.get("sparkline_30d", []),
                    as_of_date=d["as_of_date"],
                )
            )

        # Sectors
        sec_order = {s.key: idx for idx, s in enumerate(seed.sectors)}
        sec_cursor = self._db["sector_rotation_daily"].find(
            {"trade_date": trade_date, "horizon": "1d"}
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

        # Top gainers & losers across core equity pool
        eq_cursor = self._db["market_snapshots"].find(
            {"category": "equity", "quote.change_pct": {"$ne": None}}
        )
        equities = [d async for d in eq_cursor]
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

        # Latest macro indicator per series_id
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
        breadth_dto = (
            BreadthOverviewDTO(**sent_doc["breadth"]) if sent_doc.get("breadth") else None
        )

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
