from typing import Any

from fastapi.testclient import TestClient

from carlin_dash.core.config import Settings
from carlin_dash.core.security import (
    create_session_token,
    decode_session_token,
    hash_password,
    verify_password,
)
from carlin_dash.main import create_app


class _FakeCollection:
    def __init__(self) -> None:
        self.docs: list[dict[str, Any]] = []

    def _matches(self, doc: dict[str, Any], filt: dict[str, Any]) -> bool:
        for k, v in filt.items():
            if k == "$or":
                if not any(self._matches(doc, sub) for sub in v):
                    return False
            elif doc.get(k) != v:
                return False
        return True

    async def find_one(self, filt: dict[str, Any]) -> dict[str, Any] | None:
        for doc in self.docs:
            if self._matches(doc, filt):
                return dict(doc)
        return None

    async def count_documents(self, filt: dict[str, Any]) -> int:
        return sum(1 for d in self.docs if self._matches(d, filt))

    def _init_cursor_helper(self) -> None:
        pass

    async def insert_one(self, doc: dict[str, Any]) -> None:
        self.docs.append(dict(doc))

    async def update_one(self, filt: dict[str, Any], update: dict[str, Any]) -> None:
        for doc in self.docs:
            if self._matches(doc, filt):
                for k, v in update.get("$inc", {}).items():
                    doc[k] = int(doc.get(k, 0)) + int(v)
                for k, v in update.get("$set", {}).items():
                    doc[k] = v
                break

    async def delete_one(self, filt: dict[str, Any]) -> None:
        self.docs = [d for d in self.docs if not self._matches(d, filt)]

    def find(self, filt: dict[str, Any]) -> "_FakeCursor":
        return _FakeCursor([dict(d) for d in self.docs if self._matches(d, filt)])


class _FakeCursor:
    def __init__(self, docs: list[dict[str, Any]]) -> None:
        self._docs = docs

    def sort(self, key: str, direction: int) -> "_FakeCursor":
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


def test_password_hash_and_jwt_roundtrip() -> None:
    hashed = hash_password("secret123")
    assert verify_password("secret123", hashed)
    assert not verify_password("wrong", hashed)

    cfg = Settings(app_env="test", jwt_secret="unit-test-secret")
    token = create_session_token("usr_1", "alice", "admin", settings=cfg)
    claims = decode_session_token(token, settings=cfg)
    assert claims is not None
    assert claims["sub"] == "usr_1"
    assert claims["username"] == "alice"
    assert claims["role"] == "admin"


def test_register_me_logout_login_flow() -> None:
    app = create_app(Settings(app_env="test"))
    with TestClient(app) as client:
        app.state.mongo = _FakeMongo()

        # Unauthenticated business route is blocked (401)
        r_unauth = client.get("/api/v1/dashboard/overview")
        assert r_unauth.status_code == 401

        # Guest initially, needs_bootstrap=True when no users exist
        r0 = client.get("/api/v1/auth/me")
        assert r0.status_code == 200
        assert r0.json()["authenticated"] is False
        assert r0.json()["needs_bootstrap"] is True

        # First user becomes admin without invite code
        r1 = client.post(
            "/api/v1/auth/register",
            json={"username": "wildfire", "password": "password123"},
        )
        assert r1.status_code == 200
        b1 = r1.json()
        assert b1["authenticated"] is True
        assert b1["user"]["username"] == "wildfire"
        assert b1["user"]["role"] == "admin"

        # Admin can create an invite code
        r_inv = client.post(
            "/api/v1/admin/invites",
            json={"note": "friend", "max_uses": 1},
        )
        assert r_inv.status_code == 200
        invite_code = r_inv.json()["code"]

        # Cookie persists across /me
        r2 = client.get("/api/v1/auth/me")
        assert r2.status_code == 200
        assert r2.json()["authenticated"] is True
        assert r2.json()["user"]["username"] == "wildfire"

        # Logout clears cookie
        r3 = client.post("/api/v1/auth/logout")
        assert r3.status_code == 200
        r4 = client.get("/api/v1/auth/me")
        assert r4.json()["authenticated"] is False
        assert r4.json()["needs_bootstrap"] is False

        # Second user without invite code is rejected (400)
        r_no_code = client.post(
            "/api/v1/auth/register",
            json={"username": "guest01", "password": "password123"},
        )
        assert r_no_code.status_code == 400

        # Second user with valid invite code registers as member
        r_member = client.post(
            "/api/v1/auth/register",
            json={
                "username": "guest01",
                "password": "password123",
                "invite_code": invite_code,
            },
        )
        assert r_member.status_code == 200
        assert r_member.json()["user"]["role"] == "member"

        # Member cannot access admin endpoints (403)
        r_forbidden = client.get("/api/v1/admin/invites")
        assert r_forbidden.status_code == 403

        # Wrong password rejected
        r5 = client.post(
            "/api/v1/auth/login",
            json={"account": "wildfire", "password": "bad"},
        )
        assert r5.status_code == 401

        # Valid login restores admin session
        r6 = client.post(
            "/api/v1/auth/login",
            json={"account": "wildfire", "password": "password123"},
        )
        assert r6.status_code == 200
        assert r6.json()["authenticated"] is True
        assert r6.json()["user"]["username"] == "wildfire"
