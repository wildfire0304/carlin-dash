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

    async def insert_one(self, doc: dict[str, Any]) -> None:
        self.docs.append(dict(doc))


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

        # Guest initially
        r0 = client.get("/api/v1/auth/me")
        assert r0.status_code == 200
        assert r0.json()["authenticated"] is False

        # First user becomes admin
        r1 = client.post(
            "/api/v1/auth/register",
            json={"username": "wildfire", "password": "password123"},
        )
        assert r1.status_code == 200
        b1 = r1.json()
        assert b1["authenticated"] is True
        assert b1["user"]["username"] == "wildfire"
        assert b1["user"]["role"] == "admin"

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

        # Wrong password rejected
        r5 = client.post(
            "/api/v1/auth/login",
            json={"account": "wildfire", "password": "bad"},
        )
        assert r5.status_code == 401

        # Valid login restores session
        r6 = client.post(
            "/api/v1/auth/login",
            json={"account": "wildfire", "password": "password123"},
        )
        assert r6.status_code == 200
        assert r6.json()["authenticated"] is True
        assert r6.json()["user"]["username"] == "wildfire"
