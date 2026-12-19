import asyncio
import math
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from functools import partial
from typing import Any, Literal

import structlog
import yfinance as yf
from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel

from carlin_dash.application.services.quote_view import (
    QuoteDTO,
    hydrate_quotes,
    resolve_quote_dto,
)
from carlin_dash.application.services.symbol_sync import fetch_tier3_symbol, tier3_flight
from carlin_dash.core.security import get_active_user_id
from carlin_dash.core.time import ensure_utc, utc_now
from carlin_dash.domain.market_session import current_ext_quote
from carlin_dash.domain.metrics import (
    MaStructure,
    SignalBadgeKind,
    classify_adx,
    classify_ma_structure,
    classify_rsi,
    compute_adx,
    compute_adx_from_closes,
    compute_ema,
    compute_rsi,
)
from carlin_dash.domain.price_action import (
    MarketStructureKind,
    summarize_price_action,
    summarize_price_action_from_closes,
)

logger = structlog.get_logger(__name__)
_bg_tasks: set[asyncio.Task[None]] = set()
router = APIRouter(prefix="/watchlist", tags=["watchlist"])
_TICKER_RE = re.compile(r"^[A-Z0-9.\-^=]{1,12}$")
ENRICH_TTL = timedelta(hours=6)

InsiderWindowStatus = Literal["blackout", "approaching", "open", "unknown"]


class WatchlistItemDTO(BaseModel):
    symbol: str
    name: str
    sector_cn: str
    ai_chain_stage_cn: str | None = None
    ai_chain_subsector_cn: str | None = None
    price: float
    change_pct: float | None
    ext_session: Literal["pre", "post", "overnight"] | None = None
    ext_price: float | None = None
    ext_change_pct: float | None = None
    quote: QuoteDTO
    ret_1w_pct: float | None
    ret_1m_pct: float | None
    rs_vs_qqq_1m: float | None = None
    high_52w: float
    low_52w: float
    range_52w_pos_pct: float
    drawdown_52w_pct: float
    ema20: float | None = None
    ma50: float | None
    ma200: float | None
    dist_ema20_pct: float | None = None
    dist_ma50_pct: float | None
    dist_ma200_pct: float | None
    ma_structure: MaStructure = "consolidation"
    ma_structure_cn: str = "震荡整理"
    adx14: float | None = None
    adx14_label: str = "—"
    rsi14: float | None = None
    rsi14_label: str = "—"
    signal_kind: SignalBadgeKind = "neutral"
    signal_label: str = "震荡"
    pa_structure: MarketStructureKind = "ranging"
    pa_dist_poc_pct: float | None = None
    pa_near_bull_zone: bool = False
    pa_breakout_5d_rate: float | None = None
    vol_ratio: float | None = None
    market_cap: float | None
    forward_pe: float | None = None
    trailing_pe: float | None = None
    target_mean_price: float | None = None
    analyst_upside_pct: float | None = None
    next_earnings_date: str | None = None
    days_to_earnings: int | None = None
    insider_window: InsiderWindowStatus = "unknown"
    insider_window_cn: str = "—"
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


def _compute_insider_window(
    next_earnings_date: str | None, today: date
) -> tuple[int | None, InsiderWindowStatus, str]:
    if not next_earnings_date:
        return None, "unknown", "—"
    try:
        ed = date.fromisoformat(next_earnings_date[:10])
    except ValueError:
        return None, "unknown", "—"

    days = (ed - today).days
    if -2 <= days <= 14:
        return days, "blackout", "高管不能买卖"
    if 15 <= days <= 21:
        return days, "approaching", "即将进入静默期"
    if days > 21:
        return days, "open", "窗口开放"
    return days, "unknown", "—"


def _fetch_enrichment_single(symbol: str) -> tuple[str, dict[str, Any]]:
    """Fetch earnings date, valuation snapshot and ADX for one ticker.

    Extended-hours quotes are fetched separately via the batch quote endpoint
    (``refresh_ext_quotes``) so every symbol gets a session-validated quote.
    """
    result: dict[str, Any] = {}
    try:
        t = yf.Ticker(symbol)
        info = t.info or {}

        if info.get("shortName"):
            result["short_name"] = str(info["shortName"])

        # Valuation snapshot (zero extra API cost, already in t.info)
        val: dict[str, float | None] = {}
        for src_key, dst_key in (
            ("forwardPE", "forward_pe"),
            ("trailingPE", "trailing_pe"),
            ("targetMeanPrice", "target_mean_price"),
        ):
            raw = info.get(src_key)
            if isinstance(raw, (int, float)) and raw > 0 and raw < 100_000:
                val[dst_key] = round(float(raw), 2)
        if val:
            result["valuation"] = val

        # Next earnings date from calendar
        cal = t.calendar
        next_ed: str | None = None
        if isinstance(cal, dict):
            ed_val = cal.get("Earnings Date")
            if isinstance(ed_val, list) and ed_val:
                first = ed_val[0]
                next_ed = (
                    first.strftime("%Y-%m-%d")
                    if isinstance(first, (date, datetime))
                    else str(first)[:10]
                )
            elif isinstance(ed_val, (date, datetime)):
                next_ed = ed_val.strftime("%Y-%m-%d")
        if next_ed:
            result["next_earnings_date"] = next_ed

        # Real OHLC Wilder ADX(14) from 3-month daily bars (cached 6h in MongoDB)
        hist = t.history(period="3mo")
        if hist is not None and not hist.empty and len(hist) >= 29:
            highs = [float(x) for x in hist["High"].dropna().tolist()]
            lows = [float(x) for x in hist["Low"].dropna().tolist()]
            closes = [float(x) for x in hist["Close"].dropna().tolist()]
            adx_val = compute_adx(highs, lows, closes, period=14)
            if adx_val is not None:
                result["adx14"] = adx_val
    except Exception as exc:
        logger.debug("watchlist.enrich_failed", symbol=symbol, error=str(exc))

    return symbol, result


def _fetch_enrichments_sync(symbols: list[str]) -> dict[str, dict[str, Any]]:
    out: dict[str, dict[str, Any]] = {}
    with ThreadPoolExecutor(max_workers=6) as pool:
        for sym, data in pool.map(_fetch_enrichment_single, symbols):
            out[sym] = data
    return out


def _doc_to_item(
    d: dict[str, Any],
    today: date,
    qqq_ret_1m: float | None,
    bars: list[dict[str, Any]] | None = None,
) -> WatchlistItemDTO:
    lvls = d.get("levels") or {}
    rets = d.get("returns") or {}
    ext = current_ext_quote(d)
    val = d.get("valuation") or {}
    price = float(d["quote"]["price"])
    hi = float(lvls["high_52w"])
    lo = float(lvls["low_52w"])
    pos_pct = round(((price - lo) / (hi - lo)) * 100.0, 1) if hi > lo else 50.0
    pos_pct = max(0.0, min(100.0, pos_pct))

    next_ed = d.get("next_earnings_date")
    days_to_ed, window_status, window_cn = _compute_insider_window(next_ed, today)

    ext_sess_raw = ext.get("session")
    ext_session: Literal["pre", "post", "overnight"] | None = (
        ext_sess_raw if ext_sess_raw in ("pre", "post", "overnight") else None
    )

    ret_1m = rets.get("m1")
    rs_vs_qqq_1m: float | None = (
        round(float(ret_1m) - qqq_ret_1m, 2)
        if ret_1m is not None and qqq_ret_1m is not None
        else None
    )

    target_mean = val.get("target_mean_price")
    analyst_upside: float | None = (
        round((float(target_mean) - price) / price * 100.0, 1)
        if target_mean is not None and price > 0
        else None
    )

    sparkline = d.get("sparkline_30d", [])
    ema20: float | None = lvls.get("ema20")
    if ema20 is None and len(sparkline) >= 20:
        ema20 = compute_ema(sparkline, span=20)
    dist_ema20_pct: float | None = lvls.get("dist_ema20_pct")
    if dist_ema20_pct is None and ema20 is not None and ema20 > 0:
        dist_ema20_pct = round(((price / ema20) - 1.0) * 100.0, 2)

    ma50 = lvls.get("ma50")
    ma200 = lvls.get("ma200")
    ma_struct, ma_struct_cn = classify_ma_structure(price, ema20, ma50, ma200)
    adx14: float | None = d.get("adx14")
    if adx14 is None and len(sparkline) >= 28:
        adx14 = compute_adx_from_closes(sparkline, period=14)
    adx14_label = classify_adx(adx14)
    rsi14 = compute_rsi(sparkline, period=14)
    rsi14_label = classify_rsi(rsi14)
    if bars and len(bars) >= 20:
        pa_summary = summarize_price_action(
            opens=[float(b["o"]) for b in bars],
            highs=[float(b["h"]) for b in bars],
            lows=[float(b["l"]) for b in bars],
            closes=[float(b["c"]) for b in bars],
            volumes=[float(b.get("v") or 0.0) for b in bars],
        )
    else:
        pa_summary = summarize_price_action_from_closes(sparkline)

    return WatchlistItemDTO(
        symbol=d["symbol"],
        name=d.get("name") or d["symbol"],
        sector_cn=d.get("sector_cn") or d.get("gics_sector_cn") or "其他",
        ai_chain_stage_cn=d.get("ai_chain_stage_cn"),
        ai_chain_subsector_cn=d.get("ai_chain_subsector_cn"),
        price=price,
        change_pct=d["quote"].get("change_pct"),
        ext_session=ext_session,
        ext_price=ext.get("price"),
        ext_change_pct=ext.get("change_pct"),
        quote=resolve_quote_dto(d),
        ret_1w_pct=rets.get("w1"),
        ret_1m_pct=ret_1m,
        rs_vs_qqq_1m=rs_vs_qqq_1m,
        high_52w=hi,
        low_52w=lo,
        range_52w_pos_pct=pos_pct,
        drawdown_52w_pct=float(lvls["drawdown_52w_pct"]),
        ema20=ema20,
        ma50=ma50,
        ma200=ma200,
        dist_ema20_pct=dist_ema20_pct,
        dist_ma50_pct=lvls.get("dist_ma50_pct"),
        dist_ma200_pct=lvls.get("dist_ma200_pct"),
        ma_structure=ma_struct,
        ma_structure_cn=ma_struct_cn,
        adx14=adx14,
        adx14_label=adx14_label,
        rsi14=rsi14,
        rsi14_label=rsi14_label,
        signal_kind=pa_summary.badge_kind,
        signal_label=pa_summary.badge_label,
        pa_structure=pa_summary.structure,
        pa_dist_poc_pct=pa_summary.dist_poc_pct,
        pa_near_bull_zone=pa_summary.near_bull_zone,
        pa_breakout_5d_rate=pa_summary.breakout_5d_rate,
        vol_ratio=float(lvls["vol_ratio_5_20"]) if lvls.get("vol_ratio_5_20") is not None else None,
        market_cap=d.get("market_cap"),
        forward_pe=val.get("forward_pe"),
        trailing_pe=val.get("trailing_pe"),
        target_mean_price=target_mean,
        analyst_upside_pct=analyst_upside,
        next_earnings_date=next_ed,
        days_to_earnings=days_to_ed,
        insider_window=window_status,
        insider_window_cn=window_cn,
        sparkline_30d=sparkline,
        as_of_date=d.get("as_of_date", ""),
    )


@router.get(
    "/quotes",
    response_model=WatchlistQuotesResponse,
    operation_id="getWatchlistQuotes",
)
async def get_watchlist_quotes(
    request: Request,
    symbols: str = Query(default="", description="Comma-separated ticker symbols"),
    refresh_events: bool = Query(default=False, description="Force refresh earnings & ext-hours"),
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
            fetched = await tier3_flight.do(
                f"tier3:{sym}", partial(fetch_tier3_symbol, mongo.db, sym)
            )
            if fetched is not None:
                found[sym] = fetched
            else:
                missing.append(sym)

    # Refresh stale extended-hours quotes (2m TTL, CNBC batch + Yahoo fallback) and
    # earnings/valuation enrichments (6h TTL). Every watchlist symbol gets its extended
    # quote refreshed so non-leader tickers never keep a stale quote from an old session.
    now = utc_now()
    to_enrich: list[str] = []
    for sym in unique_syms:
        doc = found.get(sym)
        if not doc:
            continue
        enriched_at = doc.get("enriched_at")
        is_enrich_fresh = (
            isinstance(enriched_at, datetime)
            and (now - ensure_utc(enriched_at)) < ENRICH_TTL
            and "valuation" in doc
        )
        if refresh_events or not is_enrich_fresh:
            to_enrich.append(sym)

    async def _run_enrich() -> None:
        enrich_key = f"enrich:{','.join(sorted(to_enrich))}"
        enriched_map = await tier3_flight.do(
            enrich_key, partial(asyncio.to_thread, _fetch_enrichments_sync, to_enrich)
        )
        for sym, info in enriched_map.items():
            update_fields: dict[str, Any] = {
                "enriched_at": now,
                "valuation": info.get("valuation") or {},
            }
            if info.get("next_earnings_date"):
                update_fields["next_earnings_date"] = info["next_earnings_date"]
            if info.get("adx14") is not None:
                update_fields["adx14"] = info["adx14"]
            if info.get("short_name") and found[sym].get("name") == sym:
                update_fields["name"] = info["short_name"]

            await mongo.db["market_snapshots"].update_one(
                {"symbol": sym}, {"$set": update_fields}
            )
            found[sym].update(update_fields)

    if to_enrich:
        if refresh_events:
            await _run_enrich()
        else:
            task = asyncio.create_task(_run_enrich())
            _bg_tasks.add(task)
            task.add_done_callback(_bg_tasks.discard)

    # Fetch QQQ 1M return benchmark for RS vs QQQ calculation
    qqq_doc = found.get("QQQ") or await mongo.db["market_snapshots"].find_one({"symbol": "QQQ"})
    if qqq_doc is None:
        qqq_doc = await tier3_flight.do("tier3:QQQ", partial(fetch_tier3_symbol, mongo.db, "QQQ"))
    qqq_ret_1m: float | None = None
    if qqq_doc and isinstance(qqq_doc.get("returns"), dict):
        raw_m1 = qqq_doc["returns"].get("m1")
        if raw_m1 is not None:
            qqq_ret_1m = float(raw_m1)

    today = now.date()
    overlay_docs = [found[s] for s in unique_syms if s in found]
    if qqq_doc is not None and qqq_doc is not found.get("QQQ"):
        overlay_docs.append(qqq_doc)
    await hydrate_quotes(
        mongo.db,
        overlay_docs,
        now,
        ext_timeout=None if refresh_events else 2.5,
    )
    if qqq_doc is not None and isinstance(qqq_doc.get("returns"), dict):
        raw_m1_live = qqq_doc["returns"].get("m1")
        if raw_m1_live is not None:
            qqq_ret_1m = float(raw_m1_live)
    found_syms = [s for s in unique_syms if s in found]
    bars_by_sym: dict[str, list[dict[str, Any]]] = {}
    if found_syms:
        bar_cursor = (
            mongo.db["daily_bars"]
            .find(
                {"symbol": {"$in": found_syms}},
                {"symbol": 1, "ts": 1, "o": 1, "h": 1, "l": 1, "c": 1, "v": 1, "_id": 0},
            )
            .sort([("symbol", 1), ("ts", 1)])
        )
        async for b in bar_cursor:
            bars_by_sym.setdefault(str(b["symbol"]), []).append(b)

    items = [
        _doc_to_item(found[s], today, qqq_ret_1m, bars=bars_by_sym.get(s))
        for s in found_syms
    ]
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
                "category": {"$in": ["equity", "etf"]},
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


class WatchlistPlanInput(BaseModel):
    group: str | None = None
    target_buy: float | None = None
    stop_loss: float | None = None
    note: str | None = None


class WatchlistSyncSymbolsRequest(BaseModel):
    symbols: list[str]
    plans: dict[str, WatchlistPlanInput] | None = None


class WatchlistSyncSymbolsResponse(BaseModel):
    count: int


def _clean_plan(plan: WatchlistPlanInput) -> dict[str, Any]:
    """Normalize a plan to the fields we persist (empty plan -> {})."""
    cleaned: dict[str, Any] = {}
    if plan.group in ("holding", "buy_dip"):
        cleaned["group_name"] = plan.group
    for key, raw in (("target_buy", plan.target_buy), ("stop_loss", plan.stop_loss)):
        if raw is not None and math.isfinite(raw) and 0 < raw < 1_000_000_000:
            cleaned[key] = round(float(raw), 4)
    if plan.note and plan.note.strip():
        cleaned["note"] = plan.note.strip()[:500]
    return cleaned


@router.put(
    "/symbols",
    response_model=WatchlistSyncSymbolsResponse,
    operation_id="syncWatchlistSymbols",
)
async def sync_watchlist_symbols(
    request: Request,
    body: WatchlistSyncSymbolsRequest,
) -> WatchlistSyncSymbolsResponse:
    """Persist the active watchlist tickers + trading plans to MongoDB for the signed-in user.

    Each document in ``user_watchlists`` represents one symbol: ``in_watchlist`` marks whether it
    belongs to the watchlist (and ``sort_order`` preserves its position), while the plan fields
    (``group_name`` / ``target_buy`` / ``stop_loss`` / ``note``) are stored on the same document.
    Plans may also exist for symbols that are not currently in the watchlist.
    """
    mongo = getattr(request.app.state, "mongo", None)
    if mongo is None:
        raise HTTPException(status_code=503, detail="Database unavailable")

    clean = list(
        dict.fromkeys(
            s.strip().upper()
            for s in body.symbols
            if s.strip() and _TICKER_RE.match(s.strip().upper())
        )
    )[:50]

    plans: dict[str, dict[str, Any]] | None = None
    if body.plans is not None:
        plans = {}
        for raw_symbol, raw_plan in body.plans.items():
            sym = raw_symbol.strip().upper()
            if not sym or not _TICKER_RE.match(sym):
                continue
            cleaned = _clean_plan(raw_plan)
            if cleaned:
                plans[sym] = cleaned

    now = utc_now()
    user_id = get_active_user_id(request)
    coll = mongo.db["user_watchlists"]

    watch_set = set(clean)
    plan_syms = set(plans or {})
    all_syms = sorted(watch_set | plan_syms)

    await coll.delete_many({"user_id": user_id, "symbol": {"$nin": all_syms}})
    for sym in all_syms:
        fields: dict[str, Any] = {
            "user_id": user_id,
            "symbol": sym,
            "in_watchlist": sym in watch_set,
            "sort_order": clean.index(sym) if sym in watch_set else None,
            "updated_at": now,
        }
        update: dict[str, Any] = {"$set": fields}
        if plans is not None:
            fields["plans_synced_at"] = now
            plan = plans.get(sym, {})
            unset: dict[str, str] = {}
            for key in ("group_name", "target_buy", "stop_loss", "note"):
                if key in plan:
                    fields[key] = plan[key]
                else:
                    unset[key] = ""
            if unset:
                update["$unset"] = unset
        await coll.update_one({"user_id": user_id, "symbol": sym}, update, upsert=True)
    return WatchlistSyncSymbolsResponse(count=len(clean))
