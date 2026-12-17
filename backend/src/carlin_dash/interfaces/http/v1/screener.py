import asyncio
import contextlib
from datetime import datetime
from typing import Any, Literal

import structlog
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from carlin_dash.adapters.providers.seed_loader import load_ai_chain_config, load_seed_config
from carlin_dash.application.services.ext_quotes import (
    EXT_QUOTE_TTL,
    is_ext_stale,
    refresh_ext_quotes,
)
from carlin_dash.application.services.live_quotes import apply_live_quotes
from carlin_dash.core.time import ensure_utc, utc_now
from carlin_dash.domain.market_session import current_ext_quote
from carlin_dash.domain.metrics import (
    SignalBadgeKind,
    classify_quad_signal,
    compute_adx_from_closes,
    compute_ema,
    compute_rsi,
)
from carlin_dash.domain.taxonomy import UNCLASSIFIED_KEY

logger = structlog.get_logger(__name__)

router = APIRouter(prefix="/screener", tags=["screener"])
_bg_tasks: set[asyncio.Task[None]] = set()

# Curated 45 high-attention bellwether US stocks for Tab 1 (核心龙头点位)
CORE_LEADER_SYMBOLS: tuple[str, ...] = (
    # Mega-cap Tech & Cloud
    "NVDA",
    "AAPL",
    "MSFT",
    "AMZN",
    "GOOGL",
    "META",
    "TSLA",
    "AVGO",
    "ORCL",
    "NFLX",
    # Semiconductors, Foundry, Memory & Equipment
    "TSM",
    "AMD",
    "MU",
    "INTC",
    "QCOM",
    "ARM",
    "MRVL",
    "ASML",
    "LRCX",
    "KLAC",
    "AMAT",
    # AI Infra, Networking, Cooling & Neocloud
    "ANET",
    "VRT",
    "SMCI",
    "CRWV",
    "NBIS",
    "ALAB",
    "COHR",
    "LITE",
    # AI Software & Cybersecurity
    "ANT",
    "PLTR",
    "CRM",
    "NOW",
    "CRWD",
    "PANW",
    "APP",
    # Power, Nuclear & Space
    "CEG",
    "VST",
    "GEV",
    "BE",
    "SPCX",
    "RKLB",
    # Crypto, Biotech, Finance & Consumer Bellwethers
    "COIN",
    "MSTR",
    "LLY",
    "JPM",
    "COST",
)
_CORE_LEADER_RANK: dict[str, int] = {sym: idx for idx, sym in enumerate(CORE_LEADER_SYMBOLS)}


class FilterOptionDTO(BaseModel):
    key: str
    label: str
    count: int


class ScreenerItemDTO(BaseModel):
    symbol: str
    name: str
    sector_key: str | None = None
    sector_cn: str
    ai_chain_stage_key: str | None = None
    ai_chain_stage_cn: str | None = None
    ai_chain_subsector_cn: str | None = None
    is_core_leader: bool
    is_etf: bool = False
    core_leader_rank: int | None = None
    price: float
    change_pct: float | None = None
    ext_session: Literal["pre", "post", "overnight"] | None = None
    ext_price: float | None = None
    ext_change_pct: float | None = None
    ret_1w_pct: float | None = None
    ret_1m_pct: float | None = None
    ret_3m_pct: float | None = None
    rs_vs_qqq_1m: float | None = None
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
    adx14: float | None = None
    rsi14: float | None = None
    signal_kind: SignalBadgeKind = "neutral"
    signal_label: str = "观察整理"
    vol_ratio: float | None = None
    market_cap: float | None = None
    forward_pe: float | None = None
    trailing_pe: float | None = None
    sparkline_30d: list[float]
    as_of_date: str


class ScreenerUniverseResponse(BaseModel):
    total_count: int
    core_leader_count: int
    etf_count: int = 0
    as_of_date: str | None = None
    updated_at: datetime | None = None
    sectors: list[FilterOptionDTO]
    ai_stages: list[FilterOptionDTO]
    items: list[ScreenerItemDTO]


def _build_item(
    doc: dict[str, Any],
    qqq_ret_1m: float | None,
    ai_lookup: dict[str, tuple[str, str, str]],
) -> ScreenerItemDTO:
    sym = str(doc["symbol"])
    quote = doc.get("quote") or {}
    levels = doc.get("levels") or {}
    returns = doc.get("returns") or {}
    ext = current_ext_quote(doc)
    val = doc.get("valuation") or {}
    sparkline: list[float] = doc.get("sparkline_30d") or []

    price = float(quote.get("price") or 0.0)
    high_52w = float(levels.get("high_52w") or price)
    low_52w = float(levels.get("low_52w") or price)
    span = high_52w - low_52w
    pos_pct = round(max(0.0, min(100.0, (price - low_52w) / span * 100.0)), 1) if span > 0 else 50.0

    ema20 = levels.get("ema20")
    if ema20 is None and len(sparkline) >= 20:
        ema20 = compute_ema(sparkline, 20)
    dist_ema20 = levels.get("dist_ema20_pct")
    if dist_ema20 is None and ema20 and ema20 > 0:
        dist_ema20 = round((price / float(ema20) - 1.0) * 100.0, 2)

    ma50 = levels.get("ma50")
    dist_ma50 = levels.get("dist_ma50_pct")
    if dist_ma50 is None and ma50 and float(ma50) > 0:
        dist_ma50 = round((price / float(ma50) - 1.0) * 100.0, 2)

    ma200 = levels.get("ma200")
    dist_ma200 = levels.get("dist_ma200_pct")
    if dist_ma200 is None and ma200 and float(ma200) > 0:
        dist_ma200 = round((price / float(ma200) - 1.0) * 100.0, 2)

    ret_1m = returns.get("m1")
    rs_vs_qqq: float | None = None
    if ret_1m is not None and qqq_ret_1m is not None:
        rs_vs_qqq = round(float(ret_1m) - qqq_ret_1m, 2)

    adx14: float | None = doc.get("adx14")
    if adx14 is None and len(sparkline) >= 16:
        adx14 = compute_adx_from_closes(sparkline, 14)

    rsi14 = levels.get("rsi14")
    if rsi14 is None and len(sparkline) >= 15:
        rsi14 = compute_rsi(sparkline, 14)

    signal_kind, signal_label = classify_quad_signal(
        rs_vs_qqq_1m=rs_vs_qqq,
        dist_ema20_pct=dist_ema20,
        adx14=adx14,
        rsi14=rsi14,
    )

    ai_stage_key: str | None = None
    ai_stage_cn: str | None = None
    ai_sub_cn: str | None = None
    if sym in ai_lookup:
        ai_stage_key, ai_stage_cn, ai_sub_cn = ai_lookup[sym]
    elif doc.get("ai_chain_stage_cn"):
        ai_stage_cn = str(doc["ai_chain_stage_cn"])
        ai_sub_cn = doc.get("ai_chain_subsector_cn")

    ext_session_raw = ext.get("session")
    ext_session: Literal["pre", "post", "overnight"] | None = (
        ext_session_raw if ext_session_raw in ("pre", "post", "overnight") else None
    )

    core_rank = _CORE_LEADER_RANK.get(sym)

    return ScreenerItemDTO(
        symbol=sym,
        name=str(doc.get("name") or sym),
        sector_key=doc.get("sector"),
        sector_cn=str(doc.get("sector_cn") or "其他"),
        ai_chain_stage_key=ai_stage_key,
        ai_chain_stage_cn=ai_stage_cn,
        ai_chain_subsector_cn=ai_sub_cn,
        is_core_leader=core_rank is not None,
        is_etf=doc.get("category") == "etf",
        core_leader_rank=core_rank,
        price=price,
        change_pct=quote.get("change_pct"),
        ext_session=ext_session,
        ext_price=ext.get("price"),
        ext_change_pct=ext.get("change_pct"),
        ret_1w_pct=returns.get("w1"),
        ret_1m_pct=ret_1m,
        ret_3m_pct=returns.get("m3"),
        rs_vs_qqq_1m=rs_vs_qqq,
        high_52w=high_52w,
        low_52w=low_52w,
        range_52w_pos_pct=pos_pct,
        drawdown_52w_pct=float(levels.get("drawdown_52w_pct") or 0.0),
        ema20=float(ema20) if ema20 is not None else None,
        ma50=float(ma50) if ma50 is not None else None,
        ma200=float(ma200) if ma200 is not None else None,
        dist_ema20_pct=float(dist_ema20) if dist_ema20 is not None else None,
        dist_ma50_pct=float(dist_ma50) if dist_ma50 is not None else None,
        dist_ma200_pct=float(dist_ma200) if dist_ma200 is not None else None,
        adx14=float(adx14) if adx14 is not None else None,
        rsi14=float(rsi14) if rsi14 is not None else None,
        signal_kind=signal_kind,
        signal_label=signal_label,
        vol_ratio=float(levels["vol_ratio_5_20"])
        if levels.get("vol_ratio_5_20") is not None
        else None,
        market_cap=float(doc["market_cap"]) if doc.get("market_cap") is not None else None,
        forward_pe=val.get("forward_pe"),
        trailing_pe=val.get("trailing_pe"),
        sparkline_30d=sparkline,
        as_of_date=str(doc.get("as_of_date") or ""),
    )


@router.get(
    "/universe",
    response_model=ScreenerUniverseResponse,
    operation_id="getScreenerUniverse",
)
async def get_screener_universe(request: Request) -> ScreenerUniverseResponse:
    """Return precomputed 573-stock universe for Key Leaders & Multi-Factor Screener."""
    mongo = getattr(request.app.state, "mongo", None)
    if mongo is None:
        raise HTTPException(status_code=503, detail="Database unavailable")

    # 1. QQQ 1M return benchmark for RS vs QQQ
    qqq_ret_1m: float | None = None
    qqq_doc = await mongo.db["market_snapshots"].find_one({"symbol": "QQQ"}, {"returns": 1})
    if qqq_doc and qqq_doc.get("returns", {}).get("m1") is not None:
        qqq_ret_1m = float(qqq_doc["returns"]["m1"])
    else:
        ndx_doc = await mongo.db["market_snapshots"].find_one({"symbol": "^NDX"}, {"returns": 1})
        if ndx_doc and ndx_doc.get("returns", {}).get("m1") is not None:
            qqq_ret_1m = float(ndx_doc["returns"]["m1"])

    # 2. Load AI Chain & Seed Sector taxonomy
    ai_cfg = load_ai_chain_config()
    ai_lookup: dict[str, tuple[str, str, str]] = {}
    ai_stage_order: list[tuple[str, str]] = []
    for stage in ai_cfg.stages:
        ai_stage_order.append((stage.key, stage.name_cn))
        for sub in stage.subsectors:
            for s in sub.symbols:
                if s not in ai_lookup:
                    ai_lookup[s] = (stage.key, stage.name_cn, sub.name_cn)

    seed = load_seed_config()
    sector_order: list[tuple[str, str]] = [(sec.key, sec.name_cn) for sec in seed.sectors]

    # 3. Query all equity & etf snapshots from MongoDB (fast read-only)
    cursor = mongo.db["market_snapshots"].find(
        {"category": {"$in": ["equity", "etf"]}},
        {
            "symbol": 1,
            "name": 1,
            "category": 1,
            "sector": 1,
            "sector_cn": 1,
            "ai_chain_stage_cn": 1,
            "ai_chain_subsector_cn": 1,
            "quote": 1,
            "ext_quote": 1,
            "levels": 1,
            "returns": 1,
            "valuation": 1,
            "adx14": 1,
            "market_cap": 1,
            "sparkline_30d": 1,
            "as_of_date": 1,
            "updated_at": 1,
        },
    )

    docs_list: list[dict[str, Any]] = [doc async for doc in cursor]

    # Refresh extended-hours quotes for every stale symbol (2m TTL, CNBC batch + Yahoo fallback).
    # Batch fetch covers the full ~600-ticker universe in a few HTTP calls, so non-leader
    # tickers (e.g. recent IPOs) never keep a stale quote from an earlier session.
    now = utc_now()
    stale_syms: list[str] = []
    docs_by_sym: dict[str, dict[str, Any]] = {}
    for doc in docs_list:
        sym = str(doc["symbol"])
        docs_by_sym[sym] = doc
        if is_ext_stale(doc, now, EXT_QUOTE_TTL):
            stale_syms.append(sym)

    if stale_syms:

        async def _refresh_ext_bg() -> None:
            try:
                fresh = await refresh_ext_quotes(mongo.db, stale_syms, now)
            except Exception as exc:
                logger.debug("screener.ext_refresh_failed", error=str(exc))
                return
            for sym, quote in fresh.items():
                doc = docs_by_sym.get(sym)
                if doc is not None:
                    doc["ext_quote"] = quote
                    doc["ext_checked_at"] = now

        task = asyncio.create_task(_refresh_ext_bg())
        _bg_tasks.add(task)
        task.add_done_callback(_bg_tasks.discard)
        # Give the batch refresh a short window so the first response after the TTL
        # already carries fresh quotes; if upstream is slow the task keeps running in
        # the background and the next poll picks it up.
        with contextlib.suppress(Exception):
            await asyncio.wait_for(asyncio.shield(task), timeout=4.0)

    # Regular session: overlay live CNBC quotes so the table never shows the prior
    # close / prior day's change while the 5-10 min cron snapshot catches up.
    await apply_live_quotes(docs_list, now)

    items: list[ScreenerItemDTO] = []
    sector_counts: dict[str, int] = {}
    stage_counts: dict[str, int] = {}
    latest_date: str | None = None
    latest_updated_at: datetime | None = None

    for doc in docs_list:
        item = _build_item(doc, qqq_ret_1m, ai_lookup)
        items.append(item)
        if not item.is_etf:
            if item.sector_key:
                sector_counts[item.sector_key] = sector_counts.get(item.sector_key, 0) + 1
            if item.ai_chain_stage_key:
                stage_counts[item.ai_chain_stage_key] = (
                    stage_counts.get(item.ai_chain_stage_key, 0) + 1
                )
        if item.as_of_date and (latest_date is None or item.as_of_date > latest_date):
            latest_date = item.as_of_date
        for ts in (
            doc.get("updated_at"),
            (doc.get("quote") or {}).get("fetched_at"),
            (doc.get("ext_quote") or {}).get("fetched_at"),
        ):
            if isinstance(ts, datetime):
                ts_utc = ensure_utc(ts)
                if latest_updated_at is None or ts_utc > latest_updated_at:
                    latest_updated_at = ts_utc

    # Default sort: market_cap desc (None last)
    items.sort(key=lambda x: x.market_cap or -1.0, reverse=True)

    curated_keys = {k for k, _ in sector_order}
    sector_label: dict[str, str] = {}
    for item in items:
        if item.sector_key and not item.is_etf:
            sector_label.setdefault(item.sector_key, item.sector_cn)

    sector_options = [
        FilterOptionDTO(key=k, label=lbl, count=sector_counts.get(k, 0))
        for k, lbl in sector_order
        if sector_counts.get(k, 0) > 0
    ]
    # GICS fallback buckets (and any legacy key outside the seed) trail the curated 12.
    sector_options += [
        FilterOptionDTO(key=k, label=sector_label.get(k, k), count=n)
        for k, n in sorted(sector_counts.items(), key=lambda kv: -kv[1])
        if k not in curated_keys
    ]
    unclassified_count = sum(1 for item in items if not item.is_etf and not item.sector_key)
    if unclassified_count:
        sector_options.append(
            FilterOptionDTO(key=UNCLASSIFIED_KEY, label="未分类", count=unclassified_count)
        )
    stage_options = [
        FilterOptionDTO(key=k, label=lbl, count=stage_counts.get(k, 0))
        for k, lbl in ai_stage_order
        if stage_counts.get(k, 0) > 0
    ]
    core_leader_count = sum(1 for it in items if it.is_core_leader)
    etf_count = sum(1 for it in items if it.is_etf)

    return ScreenerUniverseResponse(
        total_count=len(items) - etf_count,
        core_leader_count=core_leader_count,
        etf_count=etf_count,
        as_of_date=latest_date,
        updated_at=latest_updated_at,
        sectors=sector_options,
        ai_stages=stage_options,
        items=items,
    )
