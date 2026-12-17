import re
from datetime import UTC, date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from fastapi.testclient import TestClient

from carlin_dash.core.config import Settings
from carlin_dash.main import create_app


class _FakeCursor:
    def __init__(self, docs: list[dict[str, Any]]) -> None:
        self._docs = docs
        self._idx = 0

    def sort(self, key: str, direction: int = 1) -> "_FakeCursor":
        self._docs.sort(key=lambda d: str(d.get(key, "")), reverse=(direction < 0))
        return self

    def limit(self, n: int) -> "_FakeCursor":
        self._docs = self._docs[:n]
        return self

    def __aiter__(self) -> "_FakeCursor":
        self._idx = 0
        return self

    async def __anext__(self) -> dict[str, Any]:
        if self._idx >= len(self._docs):
            raise StopAsyncIteration
        item = self._docs[self._idx]
        self._idx += 1
        return item


class _FakeCollection:
    def __init__(self, docs: list[dict[str, Any]] | None = None) -> None:
        self.docs = list(docs or [])

    @staticmethod
    def _matches(doc: dict[str, Any], filt: dict[str, Any]) -> bool:
        for k, v in filt.items():
            if k == "$or":
                if not any(_FakeCollection._matches(doc, sub) for sub in v):
                    return False
            elif isinstance(v, dict):
                val = doc.get(k)
                if "$in" in v and val not in v["$in"]:
                    return False
                if "$regex" in v:
                    flags = re.IGNORECASE if "i" in str(v.get("$options", "")) else 0
                    if not isinstance(val, str) or not re.search(v["$regex"], val, flags):
                        return False
                if "$gte" in v and not (isinstance(val, str) and val >= v["$gte"]):
                    return False
                if "$lte" in v and not (isinstance(val, str) and val <= v["$lte"]):
                    return False
            elif doc.get(k) != v:
                return False
        return True

    def find(self, filt: dict[str, Any], *args: Any, **kwargs: Any) -> _FakeCursor:
        return _FakeCursor([dict(d) for d in self.docs if self._matches(d, filt)])


class _FakeDB:
    def __init__(self, cols: dict[str, list[dict[str, Any]]]) -> None:
        self._cols = {name: _FakeCollection(docs) for name, docs in cols.items()}

    def __getitem__(self, name: str) -> _FakeCollection:
        return self._cols.setdefault(name, _FakeCollection())


class _FakeMongo:
    def __init__(self, cols: dict[str, list[dict[str, Any]]]) -> None:
        self.db = _FakeDB(cols)


def _make_client(cols: dict[str, list[dict[str, Any]]]) -> tuple[TestClient, Any]:
    app = create_app(Settings(app_env="test"))
    client = TestClient(app)
    client.__enter__()
    app.state.mongo = _FakeMongo(cols)
    return client, app


def _today_et() -> date:
    return datetime.now(ZoneInfo("America/New_York")).date()


def _seed() -> dict[str, list[dict[str, Any]]]:
    today = _today_et()
    d_near = (today + timedelta(days=3)).isoformat()
    d_tiny = (today + timedelta(days=4)).isoformat()
    d_macro = (today + timedelta(days=1)).isoformat()
    d_old = (today - timedelta(days=30)).isoformat()
    d_far = (today + timedelta(days=200)).isoformat()
    d_8k = today - timedelta(days=1)
    return {
        "market_snapshots": [
            {
                "symbol": "NVDA",
                "name": "NVIDIA",
                "sector_cn": "AI 芯片",
                "next_earnings_date": d_near,
                "price": 180.0,
            },
            {"symbol": "AAPL", "name": "Apple", "sector_cn": "消费电子"},
        ],
        "calendar_events": [
            {
                "symbol": "NVDA",
                "name": "NVIDIA",
                "sector_cn": "AI 芯片",
                "report_date": d_near,
                "report_time": "post",
            },
            {
                "symbol": "TINY",
                "name": "Tiny Corp",
                "sector_cn": "其他",
                "report_date": d_tiny,
                "report_time": "pre",
                "market_cap": 2_500_000_000,
            },
            {
                "symbol": "OLD",
                "name": "Old Corp",
                "sector_cn": "其他",
                "report_date": d_old,
                "report_time": "post",
            },
            {
                "symbol": "FAR",
                "name": "Far Corp",
                "sector_cn": "其他",
                "report_date": d_far,
                "report_time": "post",
            },
        ],
        "calendar_macro_events": [
            {
                "event_id": "fomc-near",
                "report_date": d_macro,
                "title": "FOMC 利率决议 · 美联储",
                "time_et": "14:00",
                "impact": "high",
                "consensus": "3.75%",
            },
            {
                # Duplicate row left behind by an older sync (same date/title/time)
                "event_id": "fomc-near-legacy",
                "report_date": d_macro,
                "title": "FOMC 利率决议 · 美联储",
                "time_et": "14:00",
                "impact": "high",
                "consensus": "3.75%",
            },
            {
                "event_id": "macro-old",
                "report_date": d_old,
                "title": "美国零售销售",
                "time_et": "08:30",
                "impact": "high",
            },
            {
                "event_id": "macro-far",
                "report_date": d_far,
                "title": "美国 GDP",
                "time_et": "08:30",
                "impact": "high",
            },
        ],
        "wire_items": [
            {
                "source": "sec_8k",
                "external_id": "0000320193-26-000001",
                "symbols": ["AAPL"],
                "title": "Apple 8-K current report",
                "url": "https://sec.gov/x",
                "published_at": datetime(d_8k.year, d_8k.month, d_8k.day, 15, 0, tzinfo=UTC),
            }
        ],
    }


def _event_uids(ics: str) -> list[str]:
    return re.findall(r"UID:([^\r\n]+)", ics)


def test_ics_default_all_earnings_no_macro() -> None:
    client, _app = _make_client(_seed())
    try:
        r = client.get("/api/v1/calendar/feed.ics")
        assert r.status_code == 200
        uids = _event_uids(r.text)
        assert any("NVDA" in u for u in uids)
        assert any("TINY" in u for u in uids)
        assert not any("macro" in u for u in uids)
        assert not any("8k" in u for u in uids)
    finally:
        client.__exit__(None, None, None)


def test_ics_universe_scope_with_macro_matches_subscription_default() -> None:
    client, _app = _make_client(_seed())
    try:
        r = client.get(
            "/api/v1/calendar/feed.ics",
            params={
                "scope": "universe",
                "include_earnings": "true",
                "include_macro": "true",
                "include_8k": "false",
            },
        )
        assert r.status_code == 200
        uids = _event_uids(r.text)
        # Tracked-pool symbol included, non-tracked >=$1B symbol excluded
        assert any("NVDA" in u for u in uids)
        assert not any("TINY" in u for u in uids)
        # Macro included, 8-K and insider signals absent
        assert any("macro" in u for u in uids)
        assert not any("8k" in u for u in uids)
        assert "INSIDER" not in r.text.upper()
    finally:
        client.__exit__(None, None, None)


def test_ics_universe_scope_respects_symbols_filter() -> None:
    client, _app = _make_client(_seed())
    try:
        r_univ = client.get(
            "/api/v1/calendar/feed.ics", params={"scope": "universe", "symbols": "TINY"}
        )
        assert r_univ.status_code == 200
        assert _event_uids(r_univ.text) == []

        r_all = client.get("/api/v1/calendar/feed.ics", params={"symbols": "TINY"})
        assert r_all.status_code == 200
        assert any("TINY" in u for u in _event_uids(r_all.text))
    finally:
        client.__exit__(None, None, None)


def test_ics_include_8k_flag() -> None:
    client, _app = _make_client(_seed())
    try:
        r = client.get(
            "/api/v1/calendar/feed.ics",
            params={"scope": "universe", "include_macro": "true", "include_8k": "true"},
        )
        assert r.status_code == 200
        uids = _event_uids(r.text)
        assert any("8k" in u for u in uids)
        assert any("macro" in u for u in uids)
    finally:
        client.__exit__(None, None, None)


def test_ics_window_omits_old_and_far_events() -> None:
    client, _app = _make_client(_seed())
    try:
        r = client.get(
            "/api/v1/calendar/feed.ics",
            params={"include_earnings": "true", "include_macro": "true"},
        )
        assert r.status_code == 200
        uids = _event_uids(r.text)
        assert any("NVDA" in u for u in uids)
        assert any("TINY" in u for u in uids)
        assert not any("OLD" in u for u in uids)
        assert not any("FAR" in u for u in uids)
        assert not any("macro-old" in u for u in uids)
        assert not any("macro-far" in u for u in uids)

        # Window can be widened explicitly
        r_wide = client.get(
            "/api/v1/calendar/feed.ics",
            params={"include_earnings": "true", "past_days": 60, "future_days": 365},
        )
        assert r_wide.status_code == 200
        wide_uids = _event_uids(r_wide.text)
        assert any("OLD" in u for u in wide_uids)
        assert any("FAR" in u for u in wide_uids)
    finally:
        client.__exit__(None, None, None)


def test_ics_split_feeds_have_distinct_identity_and_colors() -> None:
    client, _app = _make_client(_seed())
    try:
        r_earn = client.get(
            "/api/v1/calendar/feed.ics",
            params={
                "scope": "universe",
                "include_earnings": "true",
                "include_macro": "false",
                "include_8k": "false",
            },
        )
        assert r_earn.status_code == 200
        earn_uids = _event_uids(r_earn.text)
        assert any("NVDA" in u for u in earn_uids)
        assert not any("macro" in u for u in earn_uids)
        assert "X-WR-CALNAME:Carlin Dash · 财报日历" in r_earn.text
        assert "X-APPLE-CALENDAR-COLOR:#2563EB" in r_earn.text
        assert "COLOR:#2563EB" in r_earn.text

        r_macro = client.get(
            "/api/v1/calendar/feed.ics",
            params={
                "scope": "universe",
                "include_earnings": "false",
                "include_macro": "true",
                "include_8k": "false",
            },
        )
        assert r_macro.status_code == 200
        macro_uids = _event_uids(r_macro.text)
        assert any("macro" in u for u in macro_uids)
        assert not any("earnings" in u for u in macro_uids)
        assert "X-WR-CALNAME:Carlin Dash · 宏观数据" in r_macro.text
        assert "X-APPLE-CALENDAR-COLOR:#F59E0B" in r_macro.text
        assert "COLOR:#F59E0B" in r_macro.text

        # Combined feed keeps the original single-calendar identity
        r_all = client.get(
            "/api/v1/calendar/feed.ics",
            params={"scope": "universe", "include_earnings": "true", "include_macro": "true"},
        )
        assert r_all.status_code == 200
        assert "X-WR-CALNAME:Carlin Dash 美股投研日历" in r_all.text
        assert "X-APPLE-CALENDAR-COLOR:#3B82F6" in r_all.text
    finally:
        client.__exit__(None, None, None)


def test_ics_macro_dedupes_identical_events() -> None:
    client, _app = _make_client(_seed())
    try:
        r = client.get(
            "/api/v1/calendar/feed.ics",
            params={"include_earnings": "false", "include_macro": "true"},
        )
        assert r.status_code == 200
        assert r.text.count("SUMMARY:[宏观·高影响] FOMC 利率决议 · 美联储 (14:00)") == 1
    finally:
        client.__exit__(None, None, None)
