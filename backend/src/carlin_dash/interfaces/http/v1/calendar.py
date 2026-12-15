import asyncio
import math
from datetime import UTC, date, datetime, timedelta
from typing import Any, Literal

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
from carlin_dash.application.singleflight import Singleflight
from carlin_dash.core.time import ensure_utc, utc_now
from carlin_dash.interfaces.http.v1.screener import CORE_LEADER_SYMBOLS

logger = structlog.get_logger(__name__)
router = APIRouter(prefix="/calendar", tags=["calendar"])
_calendar_sync_flight = Singleflight()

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
    items = await fetch_nasdaq_earnings_for_dates(dates)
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

    if cal_ops:
        await mongo.db["calendar_events"].bulk_write(cal_ops, ordered=False)
    if snap_ops:
        await mongo.db["market_snapshots"].bulk_write(snap_ops, ordered=False)
    if items:
        await mongo.db["calendar_month_sync"].update_one(
            {"_id": target_month},
            {"$set": {"synced_at": now, "count": len(items)}},
            upsert=True,
        )
    return len(items)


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
    target_month = (
        month.strip() if month and len(month.strip()) == 7 else today.strftime("%Y-%m")
    )

    await _ensure_nasdaq_month_synced(mongo, target_month, today)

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
        merged_events[(sym, ed_str)] = CalendarEarningsEventDTO(
            symbol=sym,
            name=name,
            sector_cn=sector_cn,
            report_date=ed_str,
            days_until=days_until,
            in_universe=True,
            is_core_leader=sym in leader_set,
            market_cap=_clean_float(doc.get("market_cap")),
            price=_clean_float(doc.get("price")),
            change_pct=_clean_float(doc.get("change_pct")),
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
        name, sector_cn = meta_map.get(sym, (str(doc.get("name") or sym), "全市场大盘"))
        rtime: ReportTimeKind = (
            "pre"
            if doc.get("report_time") == "pre"
            else "post"
            if doc.get("report_time") == "post"
            else "unknown"
        )
        merged_events[(sym, ed_str)] = CalendarEarningsEventDTO(
            symbol=sym,
            name=name,
            sector_cn=sector_cn,
            report_date=ed_str,
            days_until=(ed_date - today).days,
            report_time=rtime,
            eps_forecast=doc.get("eps_forecast"),
            in_universe=in_univ,
            is_core_leader=sym in leader_set,
            market_cap=_clean_float(snap_doc.get("market_cap")) or mcap,
            price=_clean_float(snap_doc.get("price")),
            change_pct=_clean_float(snap_doc.get("change_pct")),
        )

    events = [dto for (_, ed_str), dto in merged_events.items() if ed_str.startswith(target_month)]
    upcoming_7d = [dto for dto in merged_events.values() if 0 <= dto.days_until <= 7]

    events.sort(key=lambda e: (e.report_date, -(e.market_cap or 0.0)))
    upcoming_7d.sort(key=lambda e: (e.report_date, -(e.market_cap or 0.0)))

    arch_cursor = (
        mongo.db["earnings_archive"]
        .find({})
        .sort([("report_date", -1), ("symbol", 1)])
        .limit(120)
    )
    archive: list[EarningsArchiveItemDTO] = []
    last_synced: datetime | None = None
    async for doc in arch_cursor:
        sym = str(doc.get("symbol") or "").upper()
        name, sector_cn = meta_map.get(sym, (sym, "其他"))
        s_at = doc.get("synced_at")
        if isinstance(s_at, datetime):
            utc_s = ensure_utc(s_at)
            if last_synced is None or utc_s > last_synced:
                last_synced = utc_s
        archive.append(
            EarningsArchiveItemDTO(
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
        )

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
        archive=archive,
        macro=macro,
        last_synced_at=last_synced,
    )


@router.post(
    "/sync",
    response_model=CalendarSyncResponse,
    operation_id="syncCalendarEarnings",
)
async def sync_calendar_earnings(request: Request) -> CalendarSyncResponse:
    mongo = getattr(request.app.state, "mongo", None)
    if mongo is None:
        raise HTTPException(status_code=503, detail="Database unavailable")

    today = date.today()
    cur_month = today.strftime("%Y-%m")

    async def _full_sync() -> CalendarSyncResponse:
        nasdaq_res, arch_res = await asyncio.gather(
            _sync_nasdaq_month(mongo, cur_month, today),
            _run_calendar_sync(mongo, list(CORE_LEADER_SYMBOLS)),
        )
        return CalendarSyncResponse(
            synced_symbols=arch_res.synced_symbols,
            upserted_archive=arch_res.upserted_archive,
            updated_upcoming=arch_res.updated_upcoming + nasdaq_res,
            synced_at=arch_res.synced_at,
        )

    return await _calendar_sync_flight.do("calendar-full-sync", _full_sync)


@router.get("/feed.ics", operation_id="getCalendarIcsFeed")
async def get_calendar_ics_feed(
    request: Request,
    symbols: str | None = Query(
        default=None,
        description="Optional comma-separated ticker filter, e.g. NVDA,AAPL",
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

    query: dict[str, Any] = {"next_earnings_date": {"$ne": None}}
    if filter_set is not None:
        query["symbol"] = {"$in": sorted(filter_set)}

    cursor = mongo.db["market_snapshots"].find(
        query,
        {"symbol": 1, "name": 1, "sector_cn": 1, "next_earnings_date": 1},
    )

    now_stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Carlin Dash//Earnings Calendar//ZH",
        "CALSCALE:GREGORIAN",
        "X-WR-CALNAME:Carlin Dash 美股财报日历",
    ]

    async for doc in cursor:
        sym = str(doc.get("symbol") or "").upper()
        raw_ed = str(doc.get("next_earnings_date") or "")[:10]
        if not sym or len(raw_ed) != 10:
            continue
        try:
            d_start = date.fromisoformat(raw_ed)
        except ValueError:
            continue
        d_end = d_start + timedelta(days=1)
        name = str(doc.get("name") or sym)
        sector = str(doc.get("sector_cn") or "")
        lines.extend(
            [
                "BEGIN:VEVENT",
                f"UID:carlin-earnings-{sym}-{raw_ed}@carlin-dash",
                f"DTSTAMP:{now_stamp}",
                f"DTSTART;VALUE=DATE:{d_start.strftime('%Y%m%d')}",
                f"DTEND;VALUE=DATE:{d_end.strftime('%Y%m%d')}",
                f"SUMMARY:{sym} 财报发布日 ({name})",
                f"DESCRIPTION:板块: {sector}",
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
