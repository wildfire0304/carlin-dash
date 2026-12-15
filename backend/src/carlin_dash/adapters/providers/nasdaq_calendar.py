"""Zero-key Nasdaq public earnings calendar provider."""

from __future__ import annotations

import asyncio
from calendar import monthrange
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any, Literal

from curl_cffi.requests import AsyncSession

NASDAQ_EARNINGS_URL = "https://api.nasdaq.com/api/calendar/earnings"
ReportTimeKind = Literal["pre", "post", "unknown"]


@dataclass(frozen=True, slots=True)
class NasdaqEarningsItem:
    """Normalized earnings calendar entry from Nasdaq public API."""

    symbol: str
    name: str
    report_date: str
    report_time: ReportTimeKind
    market_cap: float | None
    eps_forecast: str | None
    eps_actual: float | None = None
    surprise_pct: float | None = None


def _parse_market_cap(raw: Any) -> float | None:
    if not raw or not isinstance(raw, str):
        return None
    cleaned = raw.replace("$", "").replace(",", "").strip()
    if not cleaned or cleaned.upper() == "N/A":
        return None
    try:
        return float(cleaned)
    except ValueError:
        return None


def _parse_float(raw: Any) -> float | None:
    if not raw or not isinstance(raw, str):
        return None
    cleaned = raw.replace("$", "").replace(",", "").replace("%", "").strip()
    if not cleaned or cleaned.upper() == "N/A":
        return None
    try:
        return float(cleaned)
    except ValueError:
        return None


def _parse_report_time(raw: Any) -> ReportTimeKind:
    s = str(raw or "").lower()
    if "pre" in s:
        return "pre"
    if "after" in s:
        return "post"
    return "unknown"


async def _fetch_day(
    session: AsyncSession[Any],
    sem: asyncio.Semaphore,
    target_date: str,
) -> list[NasdaqEarningsItem]:
    async with sem:
        resp = await session.get(NASDAQ_EARNINGS_URL, params={"date": target_date}, timeout=12)
        if resp.status_code != 200:
            return []
        payload = resp.json()

    rows = payload.get("data", {}).get("rows")
    if not isinstance(rows, list):
        return []

    out: list[NasdaqEarningsItem] = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        sym = str(row.get("symbol") or "").strip().upper()
        if not sym or len(sym) > 8 or not sym.replace("-", "").replace(".", "").isalnum():
            continue
        name = str(row.get("name") or sym).strip()
        eps_raw = str(row.get("epsForecast") or "").strip()
        eps_forecast = None if not eps_raw or eps_raw.upper() == "N/A" else eps_raw
        out.append(
            NasdaqEarningsItem(
                symbol=sym,
                name=name,
                report_date=target_date,
                report_time=_parse_report_time(row.get("time")),
                market_cap=_parse_market_cap(row.get("marketCap")),
                eps_forecast=eps_forecast,
                eps_actual=_parse_float(row.get("eps")),
                surprise_pct=_parse_float(row.get("surprise")),
            )
        )
    return out


async def fetch_nasdaq_earnings_for_dates(dates: list[str]) -> list[NasdaqEarningsItem]:
    """Concurrently fetch Nasdaq earnings calendar for a list of YYYY-MM-DD dates."""
    if not dates:
        return []
    sem = asyncio.Semaphore(6)
    items: list[NasdaqEarningsItem] = []

    async with AsyncSession(impersonate="chrome") as session:
        batches = await asyncio.gather(
            *[_fetch_day(session, sem, d) for d in dates],
            return_exceptions=True,
        )
        for batch in batches:
            if isinstance(batch, list):
                items.extend(batch)
    return items


def weekdays_for_month_and_upcoming(month_ym: str, today: date) -> list[str]:
    """Return all weekdays in target YYYY-MM plus today..today+7."""
    year_s, mon_s = month_ym.split("-")
    year, mon = int(year_s), int(mon_s)
    _, last_day = monthrange(year, mon)

    date_set: set[str] = set()
    for day in range(1, last_day + 1):
        d = date(year, mon, day)
        if d.weekday() < 5:
            date_set.add(d.isoformat())

    for offset in range(8):
        d = today + timedelta(days=offset)
        if d.weekday() < 5:
            date_set.add(d.isoformat())

    return sorted(date_set)
