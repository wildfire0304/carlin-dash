"""US equity market session helpers (ET based).

Session windows (America/New_York):
- pre       04:00-09:30  Mon-Fri
- regular   09:30-16:00  Mon-Fri
- post      16:00-20:00  Mon-Fri
- overnight 20:00-04:00  Sun 20:00 -> Fri 04:00 (Blue Ocean ATS night session)
- closed    Fri 20:00 -> Sun 20:00

``trade_date`` is the ET date of the regular session the quotes refer to. It is used to
reject stale extended-hours quotes that were captured on an earlier trading day.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from typing import Any, Literal
from zoneinfo import ZoneInfo

ET_TZ = ZoneInfo("America/New_York")

UsSession = Literal["pre", "regular", "post", "overnight", "closed"]


def et_now(now: datetime | None = None) -> datetime:
    """Return ``now`` (default: current time) converted to America/New_York."""
    if now is None:
        return datetime.now(UTC).astimezone(ET_TZ)
    if now.tzinfo is None:
        return now.replace(tzinfo=UTC).astimezone(ET_TZ)
    return now.astimezone(ET_TZ)


def current_us_session(now: datetime | None = None) -> tuple[UsSession, date]:
    """Return ``(session, trade_date)`` for the current ET moment."""
    et = et_now(now)
    wd = et.weekday()  # Mon=0 .. Sun=6
    mins = et.hour * 60 + et.minute
    today = et.date()

    if wd == 5:  # Saturday -> weekend, last trading day was Friday
        return "closed", today - timedelta(days=1)
    if wd == 6:  # Sunday
        if mins >= 20 * 60:
            return "overnight", today
        return "closed", today - timedelta(days=2)
    if wd == 4 and mins >= 20 * 60:  # Friday night -> no overnight session
        return "closed", today
    if mins < 4 * 60:
        # Early-morning overnight belongs to the previous ET trading day.
        return "overnight", today - timedelta(days=1)
    if mins < 9 * 60 + 30:
        return "pre", today
    if mins < 16 * 60:
        return "regular", today
    if mins < 20 * 60:
        return "post", today
    return "overnight", today


def is_ext_quote_current(ext: dict[str, Any] | None, now: datetime | None = None) -> bool:
    """True only when a stored ``ext_quote`` belongs to the current ET session and trade date.

    During overnight a live overnight print (Blue Ocean ATS via CNBC) is preferred, while
    the same-day post-market print stays accepted as fallback for tickers without
    overnight trades.
    """
    if not isinstance(ext, dict):
        return False
    session, trade_date = current_us_session(now)
    if session in ("regular", "closed"):
        return False
    stored_session = ext.get("session")
    quote_date = ext.get("quote_date")
    if not quote_date or str(quote_date) != trade_date.isoformat():
        return False
    if session == "pre":
        return stored_session == "pre"
    if session == "post":
        return stored_session == "post"
    return stored_session in ("post", "overnight")


def current_ext_quote(
    doc: dict[str, Any] | None, now: datetime | None = None
) -> dict[str, Any]:
    """Return the doc's ``ext_quote`` if it is valid for the current session, else ``{}``."""
    if not doc:
        return {}
    ext = doc.get("ext_quote")
    return ext if is_ext_quote_current(ext, now) else {}
