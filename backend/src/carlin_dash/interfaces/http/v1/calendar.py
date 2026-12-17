import asyncio
import math
from datetime import UTC, date, datetime, timedelta
from typing import Any, Literal
from zoneinfo import ZoneInfo

import structlog
import yfinance as yf
from fastapi import APIRouter, HTTPException, Query, Request, Response
from pydantic import BaseModel
from pymongo import UpdateOne

from carlin_dash.adapters.providers.nasdaq_calendar import (
    ReportTimeKind,
    fetch_nasdaq_earnings_for_dates,
    weekdays_for_month_and_upcoming,
)
from carlin_dash.adapters.providers.us_macro_calendar import (
    MacroImpact,
    SessionKind,
    fetch_us_macro_for_dates,
    get_us_market_notices,
)
from carlin_dash.application.singleflight import Singleflight
from carlin_dash.core.time import ensure_utc, utc_now
from carlin_dash.interfaces.http.v1.screener import CORE_LEADER_SYMBOLS

logger = structlog.get_logger(__name__)
router = APIRouter(prefix="/calendar", tags=["calendar"])
public_router = APIRouter(prefix="/calendar", tags=["calendar"])
_calendar_sync_flight = Singleflight()
_bg_tasks: set[asyncio.Task[None]] = set()

BeatMissStatus = Literal["beat", "miss", "meet", "reported"]
DivergenceKind = Literal["beat_drop", "miss_rally", "aligned", "unknown"]
CALENDAR_MONTH_TTL = timedelta(hours=6)


class CalendarEarningsEventDTO(BaseModel):
    symbol: str
    name: str
    sector_cn: str
    report_date: str
    days_until: int
    report_time: ReportTimeKind = "unknown"
    eps_forecast: str | None = None
    in_universe: bool = False
    is_core_leader: bool = False
    market_cap: float | None = None
    price: float | None = None
    change_pct: float | None = None
    eps_actual: float | None = None
    surprise_pct: float | None = None
    beat_miss: BeatMissStatus | None = None
    post_change_pct: float | None = None
    divergence: DivergenceKind | None = None


class CalendarMacroEventDTO(BaseModel):
    event_id: str
    title: str
    report_date: str
    time_et: str
    session: SessionKind
    impact: MacroImpact
    actual: str | None = None
    consensus: str | None = None
    previous: str | None = None
    description: str | None = None


class CalendarCompanyEventDTO(BaseModel):
    external_id: str
    symbol: str
    title: str
    report_date: str
    session: SessionKind = "all_day"
    url: str = ""


class CalendarDailySignalDTO(BaseModel):
    report_date: str
    count: int
    top_symbols: list[str]
    highlights: list[str]


class CalendarMarketNoticeDTO(BaseModel):
    report_date: str
    kind: Literal["holiday", "early_close", "witching"]
    label: str


class EarningsArchiveItemDTO(BaseModel):
    symbol: str
    name: str
    sector_cn: str
    report_date: str
    eps_estimate: float | None = None
    eps_actual: float | None = None
    surprise_pct: float | None = None
    beat_miss: BeatMissStatus
    post_change_pct: float | None = None
    divergence: DivergenceKind


class CalendarMacroItemDTO(BaseModel):
    series_id: str
    label_cn: str
    display_value: str
    obs_date: str
    delta_display: str


class CalendarOverviewResponse(BaseModel):
    month: str
    events: list[CalendarEarningsEventDTO]
    upcoming_7d: list[CalendarEarningsEventDTO]
    macro_events: list[CalendarMacroEventDTO]
    company_events: list[CalendarCompanyEventDTO]
    daily_signals: list[CalendarDailySignalDTO]
    market_notices: list[CalendarMarketNoticeDTO]
    archive: list[EarningsArchiveItemDTO]
    macro: list[CalendarMacroItemDTO]
    last_synced_at: datetime | None = None


class CalendarSyncResponse(BaseModel):
    synced_symbols: int
    upserted_archive: int
    updated_upcoming: int
    synced_at: datetime


def _clean_float(val: Any) -> float | None:
    if val is None:
        return None
    try:
        f = float(val)
    except (TypeError, ValueError):
        return None
    if math.isnan(f) or math.isinf(f):
        return None
    return f


def _classify_divergence(
    beat_miss: BeatMissStatus,
    post_change_pct: float | None,
) -> DivergenceKind:
    if post_change_pct is None:
        return "unknown"
    if beat_miss == "beat" and post_change_pct <= -1.0:
        return "beat_drop"
    if beat_miss == "miss" and post_change_pct >= 1.0:
        return "miss_rally"
    return "aligned"


def _sync_symbol_earnings_sync(symbol: str) -> tuple[str | None, list[dict[str, Any]]]:
    """Fetch next earnings date and historical earnings + post-report move for one ticker."""
    ticker = yf.Ticker(symbol)
    next_ed: str | None = None
    try:
        cal = ticker.calendar
        if isinstance(cal, dict):
            raw_ed = cal.get("Earnings Date")
            if isinstance(raw_ed, list) and raw_ed:
                raw_ed = raw_ed[0]
            if raw_ed is not None and hasattr(raw_ed, "strftime"):
                next_ed = str(raw_ed.strftime("%Y-%m-%d"))
            elif raw_ed:
                next_ed = str(raw_ed)[:10]
    except Exception:
        next_ed = None

    archive_rows: list[dict[str, Any]] = []
    try:
        ed_df = ticker.get_earnings_dates(limit=8)
    except Exception:
        ed_df = None
    if ed_df is None or ed_df.empty:
        return next_ed, archive_rows

    try:
        hist = ticker.history(period="1y", interval="1d", auto_adjust=False)
    except Exception:
        hist = None

    closes_by_date: list[tuple[str, float]] = []
    if hist is not None and not hist.empty and "Close" in hist.columns:
        for idx, row in hist.iterrows():
            c_val = _clean_float(row.get("Close"))
            if c_val is not None:
                d_str = idx.strftime("%Y-%m-%d") if hasattr(idx, "strftime") else str(idx)[:10]
                closes_by_date.append((d_str, c_val))
        closes_by_date.sort(key=lambda x: x[0])

    today_str = date.today().isoformat()
    for idx, row in ed_df.iterrows():
        rep_date = idx.strftime("%Y-%m-%d") if hasattr(idx, "strftime") else str(idx)[:10]
        est = _clean_float(row.get("EPS Estimate"))
        act = _clean_float(row.get("Reported EPS"))
        if act is None:
            if rep_date >= today_str and (next_ed is None or rep_date < next_ed):
                next_ed = rep_date
            continue

        surp: float | None = None
        if est is not None and abs(est) > 1e-9:
            surp = round(((act - est) / abs(est)) * 100.0, 2)
        else:
            raw_surp = _clean_float(row.get("Surprise(%)"))
            if raw_surp is not None:
                surp = round(raw_surp, 2)

        beat_miss: BeatMissStatus = "reported"
        if est is not None:
            if act > est + 1e-6:
                beat_miss = "beat"
            elif act < est - 1e-6:
                beat_miss = "miss"
            else:
                beat_miss = "meet"

        # Find first trading day on/after rep_date vs previous close
        post_chg: float | None = None
        if closes_by_date:
            for pos, (d_str, close_val) in enumerate(closes_by_date):
                if d_str > rep_date and pos > 0:
                    prev_close = closes_by_date[pos - 1][1]
                    if prev_close > 0:
                        post_chg = round(((close_val - prev_close) / prev_close) * 100.0, 2)
                    break

        archive_rows.append(
            {
                "symbol": symbol,
                "report_date": rep_date,
                "eps_estimate": round(est, 3) if est is not None else None,
                "eps_actual": round(act, 3) if act is not None else None,
                "surprise_pct": surp,
                "beat_miss": beat_miss,
                "post_change_pct": post_chg,
                "divergence": _classify_divergence(beat_miss, post_chg),
            }
        )

    return next_ed, archive_rows


async def _run_calendar_sync(mongo: Any, symbols: list[str]) -> CalendarSyncResponse:
    sem = asyncio.Semaphore(6)
    now = utc_now()

    async def _worker(sym: str) -> tuple[str, str | None, list[dict[str, Any]]]:
        async with sem:
            next_ed, rows = await asyncio.to_thread(_sync_symbol_earnings_sync, sym)
            return sym, next_ed, rows

    results = await asyncio.gather(*[_worker(s) for s in symbols], return_exceptions=True)

    archive_ops: list[UpdateOne] = []
    snapshot_ops: list[UpdateOne] = []
    synced_count = 0

    for res in results:
        if isinstance(res, BaseException):
            continue
        sym, next_ed, rows = res
        synced_count += 1
        if next_ed:
            snapshot_ops.append(
                UpdateOne(
                    {"symbol": sym},
                    {"$set": {"next_earnings_date": next_ed}},
                    upsert=False,
                )
            )
        for r in rows:
            doc_id = f"{sym}:{r['report_date']}"
            archive_ops.append(
                UpdateOne(
                    {"_id": doc_id},
                    {"$set": {**r, "synced_at": now}},
                    upsert=True,
                )
            )

    upserted_archive = 0
    if archive_ops:
        res_arch = await mongo.db["earnings_archive"].bulk_write(archive_ops, ordered=False)
        upserted_archive = int(res_arch.upserted_count + res_arch.modified_count)

    updated_upcoming = 0
    if snapshot_ops:
        res_snap = await mongo.db["market_snapshots"].bulk_write(snapshot_ops, ordered=False)
        updated_upcoming = int(res_snap.modified_count)

    return CalendarSyncResponse(
        synced_symbols=synced_count,
        upserted_archive=upserted_archive,
        updated_upcoming=updated_upcoming,
        synced_at=now,
    )


async def _sync_nasdaq_month(mongo: Any, target_month: str, today: date) -> int:
    dates = weekdays_for_month_and_upcoming(target_month, today)
    items, macro_items = await asyncio.gather(
        fetch_nasdaq_earnings_for_dates(dates),
        fetch_us_macro_for_dates(dates),
    )
    now = utc_now()
    today_iso = today.isoformat()

    cal_ops: list[UpdateOne] = []
    snap_ops: list[UpdateOne] = []
    for item in items:
        cal_ops.append(
            UpdateOne(
                {"_id": f"{item.symbol}:{item.report_date}"},
                {
                    "$set": {
                        "symbol": item.symbol,
                        "name": item.name,
                        "report_date": item.report_date,
                        "report_time": item.report_time,
                        "market_cap": item.market_cap,
                        "eps_forecast": item.eps_forecast,
                        "eps_actual": item.eps_actual,
                        "surprise_pct": item.surprise_pct,
                        "synced_at": now,
                    }
                },
                upsert=True,
            )
        )
        if item.report_date >= today_iso:
            snap_ops.append(
                UpdateOne(
                    {"symbol": item.symbol},
                    {"$set": {"next_earnings_date": item.report_date}},
                    upsert=False,
                )
            )

    macro_ops: list[UpdateOne] = [
        UpdateOne(
            {"_id": m.event_id},
            {
                "$set": {
                    "event_id": m.event_id,
                    "title": m.title,
                    "report_date": m.report_date,
                    "time_et": m.time_et,
                    "session": m.session,
                    "impact": m.impact,
                    "actual": m.actual,
                    "consensus": m.consensus,
                    "previous": m.previous,
                    "description": m.description,
                    "synced_at": now,
                }
            },
            upsert=True,
        )
        for m in macro_items
    ]

    if cal_ops:
        await mongo.db["calendar_events"].bulk_write(cal_ops, ordered=False)
    if macro_ops:
        await mongo.db["calendar_macro_events"].bulk_write(macro_ops, ordered=False)
    if snap_ops:
        await mongo.db["market_snapshots"].bulk_write(snap_ops, ordered=False)
    if items or macro_items:
        await mongo.db["calendar_month_sync"].update_one(
            {"_id": target_month},
            {"$set": {"synced_at": now, "count": len(items), "macro_count": len(macro_items)}},
            upsert=True,
        )
    return len(items)


def _shift_month(ym: str, delta: int) -> str:
    year_s, mon_s = ym.split("-")
    year, mon = int(year_s), int(mon_s)
    total = year * 12 + (mon - 1) + delta
    ny, nm = divmod(total, 12)
    return f"{ny:04d}-{nm + 1:02d}"


async def _ensure_nasdaq_month_synced(mongo: Any, target_month: str, today: date) -> None:
    cache_doc = await mongo.db["calendar_month_sync"].find_one({"_id": target_month})
    if (
        cache_doc
        and isinstance(cache_doc.get("synced_at"), datetime)
        and utc_now() - ensure_utc(cache_doc["synced_at"]) < CALENDAR_MONTH_TTL
    ):
        return
    try:
        await _calendar_sync_flight.do(
            f"nasdaq-month:{target_month}",
            lambda: _sync_nasdaq_month(mongo, target_month, today),
        )
    except Exception as exc:
        logger.warning("nasdaq_month_sync_failed", month=target_month, error=str(exc))


def _prewarm_future_months(mongo: Any, target_month: str, today: date, ahead: int = 3) -> None:
    for offset in range(1, ahead + 1):
        fut_month = _shift_month(target_month, offset)

        async def _job(m: str = fut_month) -> None:
            await _ensure_nasdaq_month_synced(mongo, m, today)

        task = asyncio.create_task(_job())
        _bg_tasks.add(task)
        task.add_done_callback(_bg_tasks.discard)


@router.get(
    "/earnings",
    response_model=CalendarOverviewResponse,
    operation_id="getCalendarEarnings",
)
async def get_calendar_earnings(
    request: Request,
    month: str | None = Query(default=None, description="Month YYYY-MM"),
) -> CalendarOverviewResponse:
    mongo = getattr(request.app.state, "mongo", None)
    if mongo is None:
        raise HTTPException(status_code=503, detail="Database unavailable")

    today = date.today()
    target_month = month.strip() if month and len(month.strip()) == 7 else today.strftime("%Y-%m")

    await _ensure_nasdaq_month_synced(mongo, target_month, today)
    _prewarm_future_months(mongo, target_month, today, ahead=3)

    arch_count = await mongo.db["earnings_archive"].count_documents({})
    if arch_count == 0:
        try:
            await _calendar_sync_flight.do(
                "calendar-init",
                lambda: _run_calendar_sync(mongo, list(CORE_LEADER_SYMBOLS[:16])),
            )
        except Exception as exc:
            logger.warning("calendar_initial_sync_failed", error=str(exc))

    leader_set = set(CORE_LEADER_SYMBOLS)
    snap_cursor = mongo.db["market_snapshots"].find(
        {},
        {
            "symbol": 1,
            "name": 1,
            "sector_cn": 1,
            "market_cap": 1,
            "quote": 1,
            "price": 1,
            "change_pct": 1,
            "next_earnings_date": 1,
        },
    )

    meta_map: dict[str, tuple[str, str]] = {}
    snap_info: dict[str, dict[str, Any]] = {}
    merged_events: dict[tuple[str, str], CalendarEarningsEventDTO] = {}

    async for doc in snap_cursor:
        sym = str(doc.get("symbol") or "").upper()
        if not sym:
            continue
        name = str(doc.get("name") or sym)
        sector_cn = str(doc.get("sector_cn") or "其他")
        meta_map[sym] = (name, sector_cn)
        snap_info[sym] = doc

        raw_ed = doc.get("next_earnings_date")
        if not raw_ed:
            continue
        ed_str = str(raw_ed)[:10]
        try:
            ed_date = date.fromisoformat(ed_str)
        except ValueError:
            continue

        days_until = (ed_date - today).days
        q_doc = doc.get("quote") or {}
        q_price = q_doc.get("price") if isinstance(q_doc, dict) else None
        q_chg = q_doc.get("change_pct") if isinstance(q_doc, dict) else None
        merged_events[(sym, ed_str)] = CalendarEarningsEventDTO(
            symbol=sym,
            name=name,
            sector_cn=sector_cn,
            report_date=ed_str,
            days_until=days_until,
            in_universe=True,
            is_core_leader=sym in leader_set,
            market_cap=_clean_float(doc.get("market_cap")),
            price=_clean_float(q_price if q_price is not None else doc.get("price")),
            change_pct=_clean_float(q_chg if q_chg is not None else doc.get("change_pct")),
        )

    # Merge Nasdaq calendar_events (universe symbols OR >= $1B market cap)
    end_7d_str = (today + timedelta(days=7)).isoformat()
    today_str = today.isoformat()
    cal_cursor = mongo.db["calendar_events"].find(
        {
            "$or": [
                {"report_date": {"$regex": f"^{target_month}"}},
                {"report_date": {"$gte": today_str, "$lte": end_7d_str}},
            ]
        }
    )
    async for doc in cal_cursor:
        sym = str(doc.get("symbol") or "").upper()
        ed_str = str(doc.get("report_date") or "")[:10]
        if not sym or len(ed_str) != 10:
            continue
        in_univ = sym in snap_info
        mcap = _clean_float(doc.get("market_cap"))
        if not in_univ and (mcap is None or mcap < 1_000_000_000):
            continue
        try:
            ed_date = date.fromisoformat(ed_str)
        except ValueError:
            continue

        snap_doc = snap_info.get(sym, {})
        snap_q = snap_doc.get("quote") or {}
        snap_price = snap_q.get("price") if isinstance(snap_q, dict) else None
        snap_chg = snap_q.get("change_pct") if isinstance(snap_q, dict) else None
        name, sector_cn = meta_map.get(sym, (str(doc.get("name") or sym), "全市场大盘"))
        rtime: ReportTimeKind = (
            "pre"
            if doc.get("report_time") == "pre"
            else "post"
            if doc.get("report_time") == "post"
            else "unknown"
        )
        eps_act = _clean_float(doc.get("eps_actual"))
        surp_pct = _clean_float(doc.get("surprise_pct"))
        bm_status: BeatMissStatus | None = None
        if eps_act is not None:
            if surp_pct is not None:
                bm_status = "beat" if surp_pct > 0 else "miss" if surp_pct < 0 else "meet"
            else:
                bm_status = "reported"
        merged_events[(sym, ed_str)] = CalendarEarningsEventDTO(
            symbol=sym,
            name=name,
            sector_cn=sector_cn,
            report_date=ed_str,
            days_until=(ed_date - today).days,
            report_time=rtime,
            eps_forecast=doc.get("eps_forecast"),
            eps_actual=eps_act,
            surprise_pct=surp_pct,
            beat_miss=bm_status,
            in_universe=in_univ,
            is_core_leader=sym in leader_set,
            market_cap=_clean_float(snap_doc.get("market_cap")) or mcap,
            price=_clean_float(snap_price if snap_price is not None else snap_doc.get("price")),
            change_pct=_clean_float(
                snap_chg if snap_chg is not None else snap_doc.get("change_pct")
            ),
        )

    events = [dto for (_, ed_str), dto in merged_events.items() if ed_str.startswith(target_month)]
    upcoming_7d = [dto for dto in merged_events.values() if 0 <= dto.days_until <= 7]

    events.sort(key=lambda e: (e.report_date, -(e.market_cap or 0.0)))
    upcoming_7d.sort(key=lambda e: (e.report_date, -(e.market_cap or 0.0)))

    arch_cursor = (
        mongo.db["earnings_archive"].find({}).sort([("report_date", -1), ("symbol", 1)]).limit(150)
    )
    archive: list[EarningsArchiveItemDTO] = []
    archive_by_key: dict[tuple[str, str], EarningsArchiveItemDTO] = {}
    last_synced: datetime | None = None
    async for doc in arch_cursor:
        sym = str(doc.get("symbol") or "").upper()
        name, sector_cn = meta_map.get(sym, (sym, "其他"))
        s_at = doc.get("synced_at")
        if isinstance(s_at, datetime):
            utc_s = ensure_utc(s_at)
            if last_synced is None or utc_s > last_synced:
                last_synced = utc_s
        arch_dto = EarningsArchiveItemDTO(
            symbol=sym,
            name=name,
            sector_cn=sector_cn,
            report_date=str(doc.get("report_date") or ""),
            eps_estimate=_clean_float(doc.get("eps_estimate")),
            eps_actual=_clean_float(doc.get("eps_actual")),
            surprise_pct=_clean_float(doc.get("surprise_pct")),
            beat_miss=doc.get("beat_miss", "reported"),
            post_change_pct=_clean_float(doc.get("post_change_pct")),
            divergence=doc.get("divergence", "unknown"),
        )
        archive.append(arch_dto)
        archive_by_key[(sym, arch_dto.report_date)] = arch_dto

    # Enrich earnings events with landed EPS/post-move when archive exists
    for ev in events:
        hit = archive_by_key.get((ev.symbol, ev.report_date))
        if hit:
            if ev.eps_actual is None:
                ev.eps_actual = hit.eps_actual
            if ev.surprise_pct is None:
                ev.surprise_pct = hit.surprise_pct
            if ev.beat_miss is None:
                ev.beat_miss = hit.beat_miss
            ev.post_change_pct = hit.post_change_pct
            ev.divergence = hit.divergence

    # Macro economic events for target month
    macro_ev_cursor = (
        mongo.db["calendar_macro_events"]
        .find({"report_date": {"$regex": f"^{target_month}"}})
        .sort([("report_date", 1), ("impact", 1)])
    )
    macro_events = [
        CalendarMacroEventDTO(
            event_id=str(m.get("event_id") or ""),
            title=str(m.get("title") or ""),
            report_date=str(m.get("report_date") or ""),
            time_et=str(m.get("time_et") or "全天"),
            session=m.get("session", "all_day"),
            impact=m.get("impact", "medium"),
            actual=m.get("actual"),
            consensus=m.get("consensus"),
            previous=m.get("previous"),
            description=m.get("description"),
        )
        async for m in macro_ev_cursor
    ]

    # Company 8-K events from wire_items for target month (mapped to US Eastern date)
    et_tz = ZoneInfo("America/New_York")
    sec_cursor = (
        mongo.db["wire_items"].find({"source": "sec_8k"}).sort("published_at", -1).limit(200)
    )
    company_events: list[CalendarCompanyEventDTO] = []
    async for w in sec_cursor:
        pub = w.get("published_at")
        if not isinstance(pub, datetime):
            continue
        dt_et = ensure_utc(pub).astimezone(et_tz)
        ed_str = dt_et.strftime("%Y-%m-%d")
        if not ed_str.startswith(target_month):
            continue
        syms = [str(s).upper() for s in w.get("symbols", [])]
        sym = syms[0] if syms else ""
        if not sym:
            continue
        mins = dt_et.hour * 60 + dt_et.minute
        sess: SessionKind = (
            "pre" if mins < 9 * 60 + 30 else "intraday" if mins < 16 * 60 else "post"
        )
        company_events.append(
            CalendarCompanyEventDTO(
                external_id=str(w.get("external_id") or ""),
                symbol=sym,
                title=str(w.get("text") or ""),
                report_date=ed_str,
                session=sess,
                url=str(w.get("url") or ""),
            )
        )

    # Daily chip/insider signals aggregated from insider_trades for target month
    sig_cursor = mongo.db["insider_trades"].find(
        {"transaction_date": {"$regex": f"^{target_month}"}},
        {
            "symbol": 1,
            "transaction_date": 1,
            "source_type": 1,
            "transaction_code": 1,
            "value_usd": 1,
        },
    )
    sig_groups: dict[str, dict[str, Any]] = {}
    async for tr in sig_cursor:
        tdate = str(tr.get("transaction_date") or "")[:10]
        sym = str(tr.get("symbol") or "").upper()
        if not tdate or not sym:
            continue
        is_congress = tr.get("source_type") == "congress"
        val = float(tr.get("value_usd") or 0.0)
        is_buy = tr.get("transaction_code") == "P"
        if not is_congress and not (is_buy and val >= 100_000):
            continue
        bucket = sig_groups.setdefault(tdate, {"count": 0, "syms": [], "seen": set()})
        bucket["count"] += 1
        if sym not in bucket["seen"]:
            bucket["seen"].add(sym)
            bucket["syms"].append(sym)

    daily_signals = [
        CalendarDailySignalDTO(
            report_date=tdate,
            count=int(info["count"]),
            top_symbols=list(info["syms"][:4]),
            highlights=[f"{info['count']} 笔内部人买入/政客披露"],
        )
        for tdate, info in sorted(sig_groups.items())
    ]

    market_notices = [
        CalendarMarketNoticeDTO(
            report_date=n.report_date,
            kind=n.kind,
            label=n.label,
        )
        for n in get_us_market_notices(target_month)
    ]

    macro_cursor = mongo.db["macro_snapshots"].find({}).sort("series_id", 1)
    macro: list[CalendarMacroItemDTO] = [
        CalendarMacroItemDTO(
            series_id=str(m.get("series_id") or ""),
            label_cn=str(m.get("label_cn") or ""),
            display_value=str(m.get("display_value") or "—"),
            obs_date=str(m.get("obs_date") or ""),
            delta_display=str(m.get("delta_display") or ""),
        )
        async for m in macro_cursor
    ]

    return CalendarOverviewResponse(
        month=target_month,
        events=events,
        upcoming_7d=upcoming_7d,
        macro_events=macro_events,
        company_events=company_events,
        daily_signals=daily_signals,
        market_notices=market_notices,
        archive=archive,
        macro=macro,
        last_synced_at=last_synced,
    )


async def run_full_calendar_sync(mongo: Any) -> CalendarSyncResponse:
    today = date.today()
    cur_month = today.strftime("%Y-%m")

    async def _full_sync() -> CalendarSyncResponse:
        months = [_shift_month(cur_month, offset) for offset in range(4)]
        nasdaq_counts, arch_res = await asyncio.gather(
            asyncio.gather(*[_sync_nasdaq_month(mongo, m, today) for m in months]),
            _run_calendar_sync(mongo, list(CORE_LEADER_SYMBOLS)),
        )
        return CalendarSyncResponse(
            synced_symbols=arch_res.synced_symbols,
            upserted_archive=arch_res.upserted_archive,
            updated_upcoming=arch_res.updated_upcoming + sum(nasdaq_counts),
            synced_at=arch_res.synced_at,
        )

    return await _calendar_sync_flight.do("calendar-full-sync", _full_sync)


@router.post(
    "/sync",
    response_model=CalendarSyncResponse,
    operation_id="syncCalendarEarnings",
)
async def sync_calendar_earnings(request: Request) -> CalendarSyncResponse:
    mongo = getattr(request.app.state, "mongo", None)
    if mongo is None:
        raise HTTPException(status_code=503, detail="Database unavailable")

    return await run_full_calendar_sync(mongo)


def _ics_escape(text: str) -> str:
    return (
        text.replace("\\", "\\\\")
        .replace(";", "\\;")
        .replace(",", "\\,")
        .replace("\r\n", "\\n")
        .replace("\n", "\\n")
    )


def _format_report_time_cn(rtime: str | None) -> str:
    if rtime in ("pre", "bmo"):
        return "盘前 BMO"
    if rtime in ("post", "amc"):
        return "盘后 AMC"
    if rtime == "dmh":
        return "盘中"
    return "时段待定"


def _et_dtstart_dtend(d: date, hour: int, minute: int, duration_min: int = 30) -> tuple[str, str]:
    et_tz = ZoneInfo("America/New_York")
    start_utc = datetime(d.year, d.month, d.day, hour, minute, tzinfo=et_tz).astimezone(UTC)
    end_utc = start_utc + timedelta(minutes=duration_min)
    return (
        f"DTSTART:{start_utc.strftime('%Y%m%dT%H%M%SZ')}",
        f"DTEND:{end_utc.strftime('%Y%m%dT%H%M%SZ')}",
    )


def _parse_hhmm_et(time_et: str) -> tuple[int, int] | None:
    cleaned = time_et.replace("ET", "").strip()
    if ":" not in cleaned:
        return None
    parts = cleaned.split(":", 1)
    try:
        h, m = int(parts[0][:2]), int(parts[1][:2])
        if 0 <= h <= 23 and 0 <= m <= 59:
            return h, m
    except ValueError:
        return None
    return None


@public_router.get("/feed.ics", operation_id="getCalendarIcsFeed")
async def get_calendar_ics_feed(
    request: Request,
    symbols: str | None = Query(
        default=None,
        description="Optional comma-separated ticker filter, e.g. NVDA,AAPL",
    ),
    include_earnings: bool = Query(default=True, description="Include earnings events"),
    include_macro: bool = Query(default=False, description="Include macro economic events"),
    include_8k: bool = Query(default=False, description="Include SEC 8-K filings"),
    scope: Literal["all", "universe"] = Query(
        default="all",
        description=(
            "Earnings scope: 'all' keeps every symbol, 'universe' limits earnings to the "
            "tracked market_snapshots pool (追踪池)"
        ),
    ),
    past_days: int = Query(
        default=7,
        ge=0,
        le=60,
        description="Include events up to N days before today (ET); older history is omitted",
    ),
    future_days: int = Query(
        default=90,
        ge=1,
        le=365,
        description="Include events up to N days after today (ET)",
    ),
) -> Response:
    mongo = getattr(request.app.state, "mongo", None)
    if mongo is None:
        raise HTTPException(status_code=503, detail="Database unavailable")

    filter_set: set[str] | None = None
    if symbols:
        parsed = {s.strip().upper() for s in symbols.split(",") if s.strip()}
        if parsed:
            filter_set = parsed

    from carlin_dash.core.config import get_settings

    settings = get_settings()
    req_base = str(request.base_url).rstrip("/")
    if settings.public_base_url:
        base_url = settings.public_base_url.rstrip("/")
    elif "sslip.io" in req_base or request.headers.get("x-amz-cf-id"):
        base_url = "https://d3f65tk4pdtgo6.cloudfront.net"
    else:
        base_url = req_base
    now_stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
    et_tz = ZoneInfo("America/New_York")
    today_et = datetime.now(et_tz).date()
    window_start = today_et - timedelta(days=past_days)
    window_end = today_et + timedelta(days=future_days)

    # Calendar-level identity: dedicated single-kind feeds get their own name + color so
    # iOS Calendar (which colors by calendar, not per event) shows earnings vs macro in
    # two distinct colors when subscribed as two calendars.
    only_earnings = include_earnings and not include_macro and not include_8k
    only_macro = include_macro and not include_earnings and not include_8k
    if only_earnings:
        cal_name = "Carlin Dash · 财报日历"
        cal_desc = "Carlin Dash 追踪池财报日历（美东时间）"
        cal_color = "#2563EB"
    elif only_macro:
        cal_name = "Carlin Dash · 宏观数据"
        cal_desc = "Carlin Dash 美国宏观数据与事件日历（美东时间）"
        cal_color = "#F59E0B"
    else:
        cal_name = "Carlin Dash 美股投研日历"
        cal_desc = "Carlin Dash 美股投研日历 - 财报、宏观数据与 SEC 8-K 催化"
        cal_color = "#3B82F6"

    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Carlin Dash//Market Calendar//ZH",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        f"X-WR-CALNAME:{cal_name}",
        f"X-WR-CALDESC:{cal_desc}",
        f"COLOR:{cal_color}",
        f"X-APPLE-CALENDAR-COLOR:{cal_color}",
        "X-PUBLISHED-TTL:PT1H",
        "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
    ]

    if include_earnings:
        snap_query: dict[str, Any] = {}
        if filter_set is not None:
            snap_query["symbol"] = {"$in": sorted(filter_set)}
        snap_map: dict[str, dict[str, Any]] = {}
        async for doc in mongo.db["market_snapshots"].find(
            snap_query,
            {
                "symbol": 1,
                "name": 1,
                "sector_cn": 1,
                "next_earnings_date": 1,
                "price": 1,
                "market_cap": 1,
            },
        ):
            sym = str(doc.get("symbol") or "").upper()
            if sym:
                snap_map[sym] = doc

        merged_earnings: dict[tuple[str, str], dict[str, Any]] = {}
        ev_query: dict[str, Any] = {}
        if filter_set is not None:
            ev_query["symbol"] = {"$in": sorted(filter_set)}
        async for doc in mongo.db["calendar_events"].find(ev_query):
            sym = str(doc.get("symbol") or "").upper()
            ed = str(doc.get("report_date") or "")[:10]
            if sym and len(ed) == 10:
                merged_earnings[(sym, ed)] = doc

        for sym, snap in snap_map.items():
            ed = str(snap.get("next_earnings_date") or "")[:10]
            if len(ed) == 10 and (sym, ed) not in merged_earnings:
                merged_earnings[(sym, ed)] = {
                    "symbol": sym,
                    "name": snap.get("name") or sym,
                    "sector_cn": snap.get("sector_cn") or "",
                    "report_date": ed,
                    "report_time": "unknown",
                }

        for (sym, raw_ed), doc in sorted(merged_earnings.items(), key=lambda kv: kv[0][1]):
            if scope == "universe" and sym not in snap_map:
                # 追踪池订阅：只保留 market_snapshots 覆盖的标的，剔除 ≥$1B 的全市场补录
                continue
            try:
                d_start = date.fromisoformat(raw_ed)
            except ValueError:
                continue
            if d_start < window_start or d_start > window_end:
                continue
            d_end = d_start + timedelta(days=1)
            snap = snap_map.get(sym, {})
            name = str(doc.get("name") or snap.get("name") or sym)
            sector = str(doc.get("sector_cn") or snap.get("sector_cn") or "")
            raw_rtime = str(doc.get("report_time") or "unknown").lower()
            rtime_cn = _format_report_time_cn(raw_rtime)

            desc_parts = [f"公司: {name}"]
            if sector:
                desc_parts.append(f"板块: {sector}")
            desc_parts.append(f"发布时段: {rtime_cn}")
            eps_fc = doc.get("eps_forecast")
            if eps_fc is not None and str(eps_fc).strip():
                desc_parts.append(f"EPS 预期: {eps_fc}")
            eps_act = _clean_float(doc.get("eps_actual"))
            surp = _clean_float(doc.get("surprise_pct"))
            if eps_act is not None:
                surp_txt = f" ({surp:+.1f}%)" if surp is not None else ""
                desc_parts.append(f"EPS 实际: {eps_act:.2f}{surp_txt}")
            price = _clean_float(snap.get("price"))
            if price is not None:
                desc_parts.append(f"参考现价: ${price:.2f}")

            summary = f"{sym} 财报 · {rtime_cn} ({name})"
            event_url = f"{base_url}/stock/{sym}?tab=calendar"
            desc_parts.append(event_url)
            if raw_rtime in ("pre", "bmo"):
                dt_s, dt_e = _et_dtstart_dtend(d_start, 8, 0, 30)
                timed = True
            elif raw_rtime in ("post", "amc"):
                dt_s, dt_e = _et_dtstart_dtend(d_start, 16, 5, 30)
                timed = True
            elif raw_rtime == "dmh":
                dt_s, dt_e = _et_dtstart_dtend(d_start, 12, 0, 30)
                timed = True
            else:
                dt_s = f"DTSTART;VALUE=DATE:{d_start.strftime('%Y%m%d')}"
                dt_e = f"DTEND;VALUE=DATE:{d_end.strftime('%Y%m%d')}"
                timed = False

            lines.extend(
                [
                    "BEGIN:VEVENT",
                    f"UID:carlin-earnings-{sym}-{raw_ed}@carlin-dash",
                    f"DTSTAMP:{now_stamp}",
                    dt_s,
                    dt_e,
                    f"SUMMARY:{_ics_escape(summary)}",
                    f"DESCRIPTION:{_ics_escape(chr(10).join(desc_parts))}",
                    f"URL:{event_url}",
                    f"CATEGORIES:{sym},earnings",
                    "COLOR:#2563EB",
                ]
            )
            if timed:
                lines.extend(
                    [
                        "BEGIN:VALARM",
                        "ACTION:DISPLAY",
                        f"DESCRIPTION:{_ics_escape(summary)}",
                        "TRIGGER:-PT15M",
                        "END:VALARM",
                    ]
                )
            lines.append("END:VEVENT")

    if include_macro:
        seen_macro: set[tuple[str, str]] = set()
        async for m in mongo.db["calendar_macro_events"].find({}).sort("report_date", 1):
            raw_ed = str(m.get("report_date") or "")[:10]
            if len(raw_ed) != 10:
                continue
            try:
                d_start = date.fromisoformat(raw_ed)
            except ValueError:
                continue
            if d_start < window_start or d_start > window_end:
                continue
            d_end = d_start + timedelta(days=1)
            ev_id = str(m.get("event_id") or raw_ed)
            title = str(m.get("title") or "宏观事件")
            time_et = str(m.get("time_et") or "全天")
            impact = str(m.get("impact") or "medium")
            impact_cn = {"high": "高影响", "medium": "中影响", "low": "低影响"}.get(impact, impact)

            desc_parts = [f"重要度: {impact_cn}", f"美东时间: {time_et}"]
            if m.get("consensus"):
                desc_parts.append(f"市场预期: {m['consensus']}")
            if m.get("previous"):
                desc_parts.append(f"前值: {m['previous']}")
            if m.get("actual"):
                desc_parts.append(f"实际公布: {m['actual']}")
            if m.get("description"):
                desc_parts.append(str(m["description"]))

            time_tag = f" ({time_et})" if time_et and time_et != "全天" else ""
            summary = f"[宏观·{impact_cn}] {title}{time_tag}"
            macro_url = f"{base_url}/calendar"
            desc_parts.append(macro_url)
            hm = _parse_hhmm_et(time_et)
            if hm is not None:
                dt_s, dt_e = _et_dtstart_dtend(d_start, hm[0], hm[1], 30)
                timed = True
            else:
                dt_s = f"DTSTART;VALUE=DATE:{d_start.strftime('%Y%m%d')}"
                dt_e = f"DTEND;VALUE=DATE:{d_end.strftime('%Y%m%d')}"
                timed = False

            # Collapse duplicate rows (same start time + title) left behind by older syncs
            dedupe_key = (dt_s, summary)
            if dedupe_key in seen_macro:
                continue
            seen_macro.add(dedupe_key)

            lines.extend(
                [
                    "BEGIN:VEVENT",
                    f"UID:carlin-macro-{ev_id}-{raw_ed}@carlin-dash",
                    f"DTSTAMP:{now_stamp}",
                    dt_s,
                    dt_e,
                    f"SUMMARY:{_ics_escape(summary)}",
                    f"DESCRIPTION:{_ics_escape(chr(10).join(desc_parts))}",
                    f"URL:{macro_url}",
                    f"CATEGORIES:MACRO,{impact}",
                    "COLOR:#F59E0B",
                ]
            )
            if timed:
                lines.extend(
                    [
                        "BEGIN:VALARM",
                        "ACTION:DISPLAY",
                        f"DESCRIPTION:{_ics_escape(summary)}",
                        "TRIGGER:-PT15M",
                        "END:VALARM",
                    ]
                )
            lines.append("END:VEVENT")

    if include_8k:
        sec_query: dict[str, Any] = {"source": "sec_8k"}
        if filter_set is not None:
            sec_query["symbols"] = {"$in": sorted(filter_set)}
        async for w in mongo.db["wire_items"].find(sec_query).sort("published_at", -1).limit(120):
            pub = w.get("published_at")
            if not isinstance(pub, datetime):
                continue
            d_start = ensure_utc(pub).astimezone(et_tz).date()
            if d_start < window_start or d_start > window_end:
                continue
            d_end = d_start + timedelta(days=1)
            syms = [str(s).upper() for s in (w.get("symbols") or []) if s]
            sym_label = "/".join(syms[:2]) if syms else "SEC"
            title = str(w.get("title") or "SEC 8-K 重大公告")
            item_id = str(w.get("external_id") or w.get("_id"))
            desc_parts = [title]
            if w.get("url"):
                desc_parts.append(f"原文: {w['url']}")
            lines.extend(
                [
                    "BEGIN:VEVENT",
                    f"UID:carlin-8k-{item_id}@carlin-dash",
                    f"DTSTAMP:{now_stamp}",
                    f"DTSTART;VALUE=DATE:{d_start.strftime('%Y%m%d')}",
                    f"DTEND;VALUE=DATE:{d_end.strftime('%Y%m%d')}",
                    f"SUMMARY:{_ics_escape(f'[{sym_label}] SEC 8-K: {title[:60]}')}",
                    f"DESCRIPTION:{_ics_escape(chr(10).join(desc_parts))}",
                    "COLOR:#94A3B8",
                    "END:VEVENT",
                ]
            )

    lines.append("END:VCALENDAR")
    ics_body = "\r\n".join(lines) + "\r\n"
    return Response(
        content=ics_body,
        media_type="text/calendar; charset=utf-8",
        headers={"Content-Disposition": 'inline; filename="carlin-earnings.ics"'},
    )
