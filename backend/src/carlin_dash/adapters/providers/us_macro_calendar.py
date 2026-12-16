"""Zero-key US macro economic calendar (Nasdaq) + deterministic NYSE holidays & witching."""

from __future__ import annotations

import asyncio
import html
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Any, Literal
from zoneinfo import ZoneInfo

from curl_cffi.requests import AsyncSession

from carlin_dash.adapters.providers.translator import translate_batch_en_to_zh

NASDAQ_ECON_URL = "https://api.nasdaq.com/api/calendar/economicevents"
_ET_TZ = ZoneInfo("America/New_York")

MacroImpact = Literal["high", "medium", "low"]
SessionKind = Literal["pre", "intraday", "post", "all_day"]


@dataclass(frozen=True, slots=True)
class UsMacroEventItem:
    """Normalized US macro economic event."""

    event_id: str
    title: str
    report_date: str
    time_et: str
    session: SessionKind
    impact: MacroImpact
    actual: str | None
    consensus: str | None
    previous: str | None
    description: str | None = None


@dataclass(frozen=True, slots=True)
class MarketNoticeItem:
    """Deterministic US equity market holiday, early close, or witching notice."""

    report_date: str
    kind: Literal["holiday", "early_close", "witching"]
    label: str


_HIGH_IMPACT_PATTERNS = (
    "fomc",
    "fed interest rate",
    "interest rate decision",
    "cpi",
    "consumer price",
    "ppi",
    "producer price",
    "pce",
    "nonfarm",
    "non-farm",
    "unemployment rate",
    "gdp",
    "retail sales",
    "ism manufacturing",
    "ism services",
    "ism non-manufacturing",
    "powell",
)

_MEDIUM_IMPACT_PATTERNS = (
    "jobless claims",
    "jolts",
    "adp",
    "durable goods",
    "consumer confidence",
    "michigan consumer sentiment",
    "industrial production",
    "pmi",
)

_LOW_IMPACT_PATTERNS = (
    "housing starts",
    "existing home sales",
    "new home sales",
    "trade balance",
    "treasury budget",
)

_KEEP_US_PATTERNS = (
    *_HIGH_IMPACT_PATTERNS,
    *_MEDIUM_IMPACT_PATTERNS,
    *_LOW_IMPACT_PATTERNS,
)

_CN_LABELS: tuple[tuple[str, str], ...] = (
    ("fomc", "FOMC 利率决议"),
    ("interest rate decision", "美联储利率决议"),
    ("core cpi", "核心 CPI"),
    ("cpi", "美国 CPI 通胀"),
    ("core ppi", "核心 PPI"),
    ("ppi", "美国 PPI"),
    ("core pce", "核心 PCE 物价"),
    ("pce", "美国 PCE 物价"),
    ("nonfarm", "美国非农就业 (NFP)"),
    ("non-farm", "美国非农就业 (NFP)"),
    ("unemployment rate", "美国失业率"),
    ("initial jobless claims", "初请失业金人数"),
    ("jolts", "JOLTS 职位空缺"),
    ("adp", "ADP 小非农就业"),
    ("gdp", "美国 GDP"),
    ("retail sales", "美国零售销售"),
    ("ism manufacturing", "ISM 制造业 PMI"),
    ("ism services", "ISM 服务业 PMI"),
    ("ism non-manufacturing", "ISM 非制造业 PMI"),
    ("michigan consumer sentiment", "密歇根消费者信心"),
    ("consumer confidence", "谘商会消费者信心"),
    ("durable goods", "耐用品订单"),
)


def _format_macro_title(raw_name: str) -> str:
    lower = raw_name.lower()
    for pat, cn in _CN_LABELS:
        if pat in lower:
            return f"{cn} · {raw_name}"
    return raw_name


def _classify_impact(raw_name: str) -> MacroImpact | None:
    lower = raw_name.lower()
    if any(p in lower for p in _HIGH_IMPACT_PATTERNS):
        return "high"
    if any(p in lower for p in _MEDIUM_IMPACT_PATTERNS):
        return "medium"
    if any(p in lower for p in _LOW_IMPACT_PATTERNS):
        return "low"
    return None


def _gmt_to_et_session(date_str: str, gmt_str: str) -> tuple[str, SessionKind]:
    cleaned = gmt_str.strip()
    if ":" not in cleaned:
        return "全天", "all_day"
    try:
        hh, mm = [int(x) for x in cleaned.split(":")[:2]]
        d = date.fromisoformat(date_str)
        dt_utc = datetime(d.year, d.month, d.day, hh, mm, tzinfo=UTC)
        dt_et = dt_utc.astimezone(_ET_TZ)
        et_hm = dt_et.strftime("%H:%M")
        minutes = dt_et.hour * 60 + dt_et.minute
        if minutes < 9 * 60 + 30:
            return f"{et_hm} ET", "pre"
        if minutes < 16 * 60:
            return f"{et_hm} ET", "intraday"
        return f"{et_hm} ET", "post"
    except ValueError:
        return "全天", "all_day"


def _clean_val(raw: Any) -> str | None:
    s = html.unescape(str(raw or "")).replace("\xa0", " ").strip()
    if not s or s.upper() == "N/A" or s == "--":
        return None
    return s


async def _fetch_econ_day(
    session: AsyncSession[Any],
    sem: asyncio.Semaphore,
    target_date: str,
) -> list[UsMacroEventItem]:
    async with sem:
        resp = await session.get(NASDAQ_ECON_URL, params={"date": target_date}, timeout=12)
        if resp.status_code != 200:
            return []
        payload = resp.json()

    rows = payload.get("data", {}).get("rows")
    if not isinstance(rows, list):
        return []

    out: list[UsMacroEventItem] = []
    seen_titles: set[str] = set()
    for row in rows:
        if not isinstance(row, dict):
            continue
        country = str(row.get("country") or "").strip()
        if country != "United States":
            continue
        raw_name = str(row.get("eventName") or "").strip()
        if not raw_name or raw_name in seen_titles:
            continue
        impact = _classify_impact(raw_name)
        if impact is None:
            continue
        seen_titles.add(raw_name)
        time_et, sess = _gmt_to_et_session(target_date, str(row.get("gmt") or ""))
        out.append(
            UsMacroEventItem(
                event_id=f"macro:{target_date}:{raw_name}",
                title=_format_macro_title(raw_name),
                report_date=target_date,
                time_et=time_et,
                session=sess,
                impact=impact,
                actual=_clean_val(row.get("actual")),
                consensus=_clean_val(row.get("consensus")),
                previous=_clean_val(row.get("previous")),
                description=_clean_val(row.get("description")),
            )
        )
    return out


async def fetch_us_macro_for_dates(dates: list[str]) -> list[UsMacroEventItem]:
    """Concurrently fetch US macro economic events from Nasdaq public API."""
    if not dates:
        return []
    sem = asyncio.Semaphore(6)
    items: list[UsMacroEventItem] = []
    async with AsyncSession(impersonate="chrome") as session:
        batches = await asyncio.gather(
            *[_fetch_econ_day(session, sem, d) for d in dates],
            return_exceptions=True,
        )
        for batch in batches:
            if isinstance(batch, list):
                items.extend(batch)
    if not items:
        return items

    descs = [m.description or "" for m in items]
    zh_descs = await translate_batch_en_to_zh(descs, concurrency=6)
    return [
        UsMacroEventItem(
            event_id=m.event_id,
            title=m.title,
            report_date=m.report_date,
            time_et=m.time_et,
            session=m.session,
            impact=m.impact,
            actual=m.actual,
            consensus=m.consensus,
            previous=m.previous,
            description=zh_d or m.description,
        )
        for m, zh_d in zip(items, zh_descs, strict=True)
    ]


def _nth_weekday(year: int, month: int, weekday: int, n: int) -> date:
    first = date(year, month, 1)
    offset = (weekday - first.weekday()) % 7
    return first + timedelta(days=offset + (n - 1) * 7)


def _last_weekday(year: int, month: int, weekday: int) -> date:
    next_month = date(year + 1, 1, 1) if month == 12 else date(year, month + 1, 1)
    last = next_month - timedelta(days=1)
    offset = (last.weekday() - weekday) % 7
    return last - timedelta(days=offset)


def _observed(d: date) -> date:
    if d.weekday() == 5:
        return d - timedelta(days=1)
    if d.weekday() == 6:
        return d + timedelta(days=1)
    return d


def _good_friday(year: int) -> date:
    # Anonymous Gregorian Easter algorithm, minus 2 days
    a = year % 19
    b = year // 100
    c = year % 100
    d = b // 4
    e = b % 4
    f = (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i = c // 4
    k = c % 4
    el = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * el) // 451
    month = (h + el - 7 * m + 114) // 31
    day = ((h + el - 7 * m + 114) % 31) + 1
    return date(year, month, day) - timedelta(days=2)


def get_us_market_notices(month_ym: str) -> list[MarketNoticeItem]:
    """Return NYSE holidays, 13:00 ET early closes, and quadruple witching for YYYY-MM."""
    year_s, mon_s = month_ym.split("-")
    year, month = int(year_s), int(mon_s)

    candidates: list[tuple[date, Literal["holiday", "early_close", "witching"], str]] = [
        (_observed(date(year, 1, 1)), "holiday", "美股休市 · 元旦"),
        (_nth_weekday(year, 1, 0, 3), "holiday", "美股休市 · 马丁路德金日"),
        (_nth_weekday(year, 2, 0, 3), "holiday", "美股休市 · 总统日"),
        (_good_friday(year), "holiday", "美股休市 · 耶稣受难日"),
        (_last_weekday(year, 5, 0), "holiday", "美股休市 · 阵亡将士纪念日"),
        (_observed(date(year, 6, 19)), "holiday", "美股休市 · 六月节"),
        (_observed(date(year, 7, 4)), "holiday", "美股休市 · 独立日"),
        (_nth_weekday(year, 9, 0, 1), "holiday", "美股休市 · 劳动节"),
        (_nth_weekday(year, 11, 3, 4), "holiday", "美股休市 · 感恩节"),
        (_observed(date(year, 12, 25)), "holiday", "美股休市 · 圣诞节"),
    ]

    # Early close 13:00 ET: July 3, Day after Thanksgiving, Dec 24 (when weekday)
    july3 = date(year, 7, 3)
    if july3.weekday() < 5 and _observed(date(year, 7, 4)) != july3:
        candidates.append((july3, "early_close", "早闭 13:00 ET"))
    thanksgiving = _nth_weekday(year, 11, 3, 4)
    candidates.append((thanksgiving + timedelta(days=1), "early_close", "早闭 13:00 ET"))
    dec24 = date(year, 12, 24)
    if dec24.weekday() < 5 and _observed(date(year, 12, 25)) != dec24:
        candidates.append((dec24, "early_close", "早闭 13:00 ET · 平安夜"))

    if month in (3, 6, 9, 12):
        candidates.append((_nth_weekday(year, month, 4, 3), "witching", "四巫日 (Quad Witching)"))

    out: list[MarketNoticeItem] = []
    for d, kind, label in candidates:
        if d.year == year and d.month == month:
            out.append(MarketNoticeItem(report_date=d.isoformat(), kind=kind, label=label))
    return out
