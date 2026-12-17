from typing import Any

from fastapi.testclient import TestClient

from carlin_dash.core.config import Settings
from carlin_dash.main import create_app


class _FakeCollection:
    def __init__(self) -> None:
        self.docs: list[dict[str, Any]] = []

    @staticmethod
    def _matches(doc: dict[str, Any], filt: dict[str, Any]) -> bool:
        for k, v in filt.items():
            if k == "$or":
                if not any(_FakeCollection._matches(doc, sub) for sub in v):
                    return False
            elif isinstance(v, dict):
                if "$nin" in v and doc.get(k) in v["$nin"]:
                    return False
                if "$ne" in v and doc.get(k) == v["$ne"]:
                    return False
                if "$in" in v and doc.get(k) not in v["$in"]:
                    return False
            elif doc.get(k) != v:
                return False
        return True

    async def find_one(
        self, filt: dict[str, Any], *args: Any, **kwargs: Any
    ) -> dict[str, Any] | None:
        for doc in self.docs:
            if self._matches(doc, filt):
                return dict(doc)
        return None

    async def insert_one(self, doc: dict[str, Any]) -> None:
        self.docs.append(dict(doc))

    async def count_documents(self, filt: dict[str, Any]) -> int:
        return sum(1 for d in self.docs if self._matches(d, filt))

    async def delete_many(self, filt: dict[str, Any]) -> None:
        self.docs = [d for d in self.docs if not self._matches(d, filt)]

    async def update_one(
        self, filt: dict[str, Any], update: dict[str, Any], upsert: bool = False
    ) -> None:
        for doc in self.docs:
            if self._matches(doc, filt):
                for k, v in update.get("$set", {}).items():
                    doc[k] = v
                for k in update.get("$unset", {}):
                    doc.pop(k, None)
                return
        if upsert:
            new_doc = {k: v for k, v in filt.items() if not isinstance(v, dict)}
            new_doc.update(update.get("$set", {}))
            self.docs.append(new_doc)

    def find(self, filt: dict[str, Any], *args: Any, **kwargs: Any) -> "_FakeCursor":
        return _FakeCursor([dict(d) for d in self.docs if self._matches(d, filt)])

    async def aggregate(self, pipeline: list[dict[str, Any]]) -> "_FakeCursor":
        docs = [dict(d) for d in self.docs]
        for stage in pipeline:
            if "$match" in stage:
                docs = [d for d in docs if self._matches(d, stage["$match"])]
            elif "$group" in stage:
                counts: dict[Any, int] = {}
                for d in docs:
                    key = d.get("user_id")
                    counts[key] = counts.get(key, 0) + 1
                docs = [{"_id": k, "count": v} for k, v in counts.items()]
        return _FakeCursor(docs)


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


class _FakeDB:
    def __init__(self) -> None:
        self.cols: dict[str, _FakeCollection] = {}

    def __getitem__(self, name: str) -> _FakeCollection:
        if name not in self.cols:
            self.cols[name] = _FakeCollection()
        return self.cols[name]


class _FakeMongo:
    def __init__(self) -> None:
        self.db = _FakeDB()


def _register(client: TestClient, username: str, **extra: Any) -> dict[str, Any]:
    r = client.post(
        "/api/v1/auth/register",
        json={"username": username, "password": "password123", **extra},
    )
    assert r.status_code == 200, r.text
    return r.json()


def test_watchlist_symbols_and_plans_roundtrip() -> None:
    app = create_app(Settings(app_env="test"))
    with TestClient(app) as client:
        app.state.mongo = _FakeMongo()
        _register(client, "alice")

        r = client.put(
            "/api/v1/watchlist/symbols",
            json={
                "symbols": ["NVDA", "AVGO", "TSLA"],
                "plans": {
                    "NVDA": {
                        "group": "holding",
                        "target_buy": 110.5,
                        "stop_loss": 98,
                        "note": "  核心仓，回踩 EMA20 加仓  ",
                    },
                    "TSLA": {"group": "buy_dip"},
                    "AMD": {"note": "plan only, not in watchlist"},
                },
            },
        )
        assert r.status_code == 200
        assert r.json()["count"] == 3

        g = client.get("/api/v1/auth/watchlist")
        assert g.status_code == 200
        body = g.json()
        assert body["symbols"] == ["NVDA", "AVGO", "TSLA"]
        assert body["plans_synced"] is True
        assert body["plans"]["NVDA"] == {
            "group": "holding",
            "target_buy": 110.5,
            "stop_loss": 98.0,
            "note": "核心仓，回踩 EMA20 加仓",
        }
        assert body["plans"]["TSLA"] == {
            "group": "buy_dip",
            "target_buy": None,
            "stop_loss": None,
            "note": None,
        }
        # Plans for symbols outside the watchlist are persisted as plan-only docs
        assert body["plans"]["AMD"]["note"] == "plan only, not in watchlist"
        assert "AMD" not in body["symbols"]

        docs = app.state.mongo.db["user_watchlists"].docs
        by_sym = {d["symbol"]: d for d in docs}
        assert len(by_sym) == 4
        assert by_sym["NVDA"]["in_watchlist"] is True
        assert by_sym["NVDA"]["sort_order"] == 0
        assert by_sym["TSLA"]["sort_order"] == 2
        assert by_sym["AMD"]["in_watchlist"] is False
        assert by_sym["AMD"]["sort_order"] is None


def test_watchlist_put_replaces_plans_and_removes_stale_symbols() -> None:
    app = create_app(Settings(app_env="test"))
    with TestClient(app) as client:
        app.state.mongo = _FakeMongo()
        _register(client, "alice")

        client.put(
            "/api/v1/watchlist/symbols",
            json={
                "symbols": ["NVDA", "AVGO", "TSLA"],
                "plans": {
                    "NVDA": {"group": "holding", "stop_loss": 98, "note": "old"},
                    "AMD": {"note": "orphan"},
                },
            },
        )

        r = client.put(
            "/api/v1/watchlist/symbols",
            json={"symbols": ["NVDA"], "plans": {"NVDA": {"target_buy": 120}}},
        )
        assert r.status_code == 200
        assert r.json()["count"] == 1

        body = client.get("/api/v1/auth/watchlist").json()
        assert body["symbols"] == ["NVDA"]
        assert body["plans_synced"] is True
        assert body["plans"] == {
            "NVDA": {"group": None, "target_buy": 120.0, "stop_loss": None, "note": None}
        }
        assert len(app.state.mongo.db["user_watchlists"].docs) == 1

        # Empty watchlist + empty plans clears every document for the user
        r2 = client.put("/api/v1/watchlist/symbols", json={"symbols": [], "plans": {}})
        assert r2.status_code == 200
        body2 = client.get("/api/v1/auth/watchlist").json()
        assert body2["symbols"] == []
        assert body2["plans"] == {}
        assert body2["plans_synced"] is True
        assert app.state.mongo.db["user_watchlists"].docs == []


def test_watchlist_legacy_docs_and_planless_put() -> None:
    app = create_app(Settings(app_env="test"))
    with TestClient(app) as client:
        app.state.mongo = _FakeMongo()
        me = _register(client, "alice")
        uid = me["user"]["id"]

        # Legacy row written before plans were synced: no plans_synced_at / in_watchlist
        app.state.mongo.db["user_watchlists"].docs.append(
            {"user_id": uid, "symbol": "NVDA", "updated_at": "2026-01-01T00:00:00Z"}
        )

        body = client.get("/api/v1/auth/watchlist").json()
        assert body["symbols"] == ["NVDA"]
        assert body["plans"] == {}
        assert body["plans_synced"] is False

        # A PUT that includes plans marks the snapshot as synced
        client.put(
            "/api/v1/watchlist/symbols",
            json={"symbols": ["NVDA"], "plans": {"NVDA": {"group": "holding"}}},
        )
        body = client.get("/api/v1/auth/watchlist").json()
        assert body["plans_synced"] is True
        assert body["plans"]["NVDA"]["group"] == "holding"

        # A PUT without the optional `plans` key must not wipe stored plans
        r = client.put("/api/v1/watchlist/symbols", json={"symbols": ["NVDA", "MU"]})
        assert r.status_code == 200
        body = client.get("/api/v1/auth/watchlist").json()
        assert body["symbols"] == ["NVDA", "MU"]
        assert body["plans"]["NVDA"]["group"] == "holding"
        assert body["plans_synced"] is True


def test_watchlist_put_sanitizes_input() -> None:
    app = create_app(Settings(app_env="test"))
    with TestClient(app) as client:
        app.state.mongo = _FakeMongo()
        _register(client, "alice")

        r = client.put(
            "/api/v1/watchlist/symbols",
            json={
                "symbols": [" nvda ", "NVDA", "bad symbol!", "", "brk.b", "x" * 20],
                "plans": {
                    "nvda": {
                        "group": "watch",
                        "target_buy": -5,
                        "stop_loss": 0,
                        "note": "   ",
                    },
                    "tsla": {"group": "bogus", "target_buy": 250.123456, "note": "ok"},
                    "bad sym": {"note": "dropped"},
                },
            },
        )
        assert r.status_code == 200
        assert r.json()["count"] == 2

        body = client.get("/api/v1/auth/watchlist").json()
        assert body["symbols"] == ["NVDA", "BRK.B"]
        # NVDA's plan is empty after sanitizing -> not returned
        assert "NVDA" not in body["plans"]
        # "watch" is the default group and is not stored; bogus group ignored
        assert body["plans"]["TSLA"] == {
            "group": None,
            "target_buy": 250.1235,
            "stop_loss": None,
            "note": "ok",
        }


def test_watchlist_is_isolated_per_user() -> None:
    app = create_app(Settings(app_env="test"))
    with TestClient(app) as client:
        app.state.mongo = _FakeMongo()
        _register(client, "alice")
        client.put(
            "/api/v1/watchlist/symbols",
            json={"symbols": ["NVDA"], "plans": {"NVDA": {"group": "holding"}}},
        )
        invite = client.post("/api/v1/admin/invites", json={"note": "bob", "max_uses": 1}).json()
        client.post("/api/v1/auth/logout")
        _register(client, "bob", invite_code=invite["code"])

        body = client.get("/api/v1/auth/watchlist").json()
        assert body["symbols"] == []
        assert body["plans"] == {}

        # Logged-out requests must not read any watchlist bucket (incl. legacy "default" rows)
        client.post("/api/v1/auth/logout")
        assert client.get("/api/v1/auth/watchlist").status_code == 401
        r_login = client.post(
            "/api/v1/auth/login", json={"account": "bob", "password": "password123"}
        )
        assert r_login.status_code == 200

        client.put(
            "/api/v1/watchlist/symbols",
            json={"symbols": ["AMD"], "plans": {"AMD": {"note": "bob only"}}},
        )
        client.post("/api/v1/auth/logout")
        r = client.post(
            "/api/v1/auth/login", json={"account": "alice", "password": "password123"}
        )
        assert r.status_code == 200
        body = client.get("/api/v1/auth/watchlist").json()
        assert body["symbols"] == ["NVDA"]
        assert body["plans"]["NVDA"]["group"] == "holding"
        assert "AMD" not in body["plans"]
