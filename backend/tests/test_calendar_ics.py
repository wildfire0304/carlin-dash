import re
from datetime import UTC, datetime
from typing import Any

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


def _seed() -> dict[str, list[dict[str, Any]]]:
    return {
        "market_snapshots": [
            {
                "symbol": "NVDA",
                "name": "NVIDIA",
                "sector_cn": "AI 芯片",
                "next_earnings_date": "2026-12-20",
                "price": 180.0,
            },
            {"symbol": "AAPL", "name": "Apple", "sector_cn": "消费电子"},
        ],
        "calendar_events": [
            {
                "symbol": "NVDA",
                "name": "NVIDIA",
                "sector_cn": "AI 芯片",
                "report_date": "2026-12-20",
                "report_time": "post",
            },
            {
                "symbol": "TINY",
                "name": "Tiny Corp",
                "sector_cn": "其他",
                "report_date": "2026-12-21",
                "report_time": "pre",
                "market_cap": 2_500_000_000,
            },
        ],
        "calendar_macro_events": [
            {
                "event_id": "fomc-1220",
                "report_date": "2026-12-18",
                "title": "FOMC 利率决议 · 美联储",
                "time_et": "14:00",
                "impact": "high",
                "consensus": "3.75%",
            }
        ],
        "wire_items": [
            {
                "source": "sec_8k",
                "external_id": "0000320193-26-000001",
                "symbols": ["AAPL"],
                "title": "Apple 8-K current report",
                "url": "https://sec.gov/x",
                "published_at": datetime(2026, 12, 16, 15, 0, tzinfo=UTC),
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
