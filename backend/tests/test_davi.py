import hashlib
import hmac
import json
import time
from typing import Any

from fastapi.testclient import TestClient

from carlin_dash.core.config import Settings, get_settings
from carlin_dash.core.security import create_session_token
from carlin_dash.main import create_app


class _FakeBulkResult:
    def __init__(self, upserted: int, modified: int) -> None:
        self.upserted_count = upserted
        self.modified_count = modified


class _FakeCursor:
    def __init__(self, docs: list[dict[str, Any]]) -> None:
        self._docs = docs

    def sort(self, field: str, direction: int) -> "_FakeCursor":
        self._docs.sort(key=lambda d: str(d.get(field) or ""), reverse=(direction < 0))
        return self

    def limit(self, n: int) -> "_FakeCursor":
        self._docs = self._docs[:n]
        return self

    def __aiter__(self):
        self._idx = 0
        return self

    async def __anext__(self) -> dict[str, Any]:
        if self._idx >= len(self._docs):
            raise StopAsyncIteration
        item = self._docs[self._idx]
        self._idx += 1
        return item


class _FakeDaviCollection:
    def __init__(self) -> None:
        self.docs: dict[str, dict[str, Any]] = {}

    async def bulk_write(self, ops: list[Any], ordered: bool = False) -> _FakeBulkResult:
        del ordered
        upserted = 0
        modified = 0
        for op in ops:
            doc_id = op._filter["id"]
            set_fields = op._doc["$set"]
            set_on_insert = op._doc.get("$setOnInsert", {})
            if doc_id not in self.docs:
                self.docs[doc_id] = {**set_on_insert, **set_fields}
                upserted += 1
            else:
                self.docs[doc_id] = {**self.docs[doc_id], **set_fields}
                modified += 1
        return _FakeBulkResult(upserted=upserted, modified=modified)

    def find(self, query: dict[str, Any], projection: dict[str, Any] | None = None) -> _FakeCursor:
        del projection
        out: list[dict[str, Any]] = []
        for doc in self.docs.values():
            if "id" in query and "$lt" in query["id"]:
                if not (str(doc.get("id") or "") < str(query["id"]["$lt"])):
                    continue
            if "direction" in query and doc.get("direction") != query["direction"]:
                continue
            if "tickers" in query and "$regex" in query["tickers"]:
                pat = query["tickers"]["$regex"].strip("^$").lower()
                if not any(str(t).lower() == pat for t in (doc.get("tickers") or [])):
                    continue
            out.append(doc)
        return _FakeCursor(out)


class _FakeMongo:
    def __init__(self) -> None:
        self.db = {"davi_cards": _FakeDaviCollection()}


def _sign(secret: str, ts: int, body: bytes) -> str:
    msg = f"{ts}.".encode() + body
    return "sha256=" + hmac.new(secret.encode("utf-8"), msg, hashlib.sha256).hexdigest()


def _make_client(monkeypatch: Any, secret: str = "test-davi-secret-1234567890") -> TestClient:
    cfg = Settings(
        app_env="test",
        jwt_secret="test-jwt-secret-32-chars-minimum!!",
        davi_webhook_secret=secret,
    )
    get_settings.cache_clear()
    monkeypatch.setattr("carlin_dash.interfaces.http.davi.get_settings", lambda: cfg)
    monkeypatch.setattr("carlin_dash.core.security.get_settings", lambda: cfg)
    app = create_app(cfg)
    app.state.mongo = _FakeMongo()
    return TestClient(app)


SAMPLE_CARDS = [
    {
        "id": "2133193165092028510",
        "author": "zerohedge",
        "handle": "zerohedge",
        "direction": "偏多",
        "tickers": ["美国零售", "消费"],
        "theme": "11 月零售销售符合预期，对照组大超预期",
        "summary": "对照组 0.7% 大超预期",
        "ai_comment": "头条平、内核强",
        "risk": "单月数据受油价扰动",
        "target": "看消费韧性",
        "kind": "quote",
        "original_text": "Retail Sales Control Group 0.7%",
        "quoted_author": "zerohedge",
        "quoted_handle": "zerohedge",
        "quoted_text": "BofA card data",
        "quoted_url": "https://x.com/zerohedge/status/2133184235015954531",
        "image_url": "",
        "source_url": "https://x.com/zerohedge/status/2133193165092028510",
        "time_text": "12-16 08:30 美东",
    },
    {
        "id": "2133194978893722015",
        "author": "Serenity",
        "handle": "aleabitoreddit",
        "direction": "偏多",
        "tickers": ["JBL"],
        "theme": "JBL FY27 AI 相关收入增速指引从 +54% 上调到 +92%",
        "summary": "JBL 上调 FY27 AI 指引",
        "ai_comment": "制造端指引比叙事硬",
        "risk": "转述口径",
        "target": "看 AI 供应链重估",
        "kind": "original",
        "original_text": "LOL $JBL: FY27 AI-related revenue growth from +54% -&gt; +92%",
        "quoted_author": "",
        "quoted_handle": "",
        "quoted_text": "",
        "quoted_url": "",
        "image_url": "",
        "source_url": "https://x.com/aleabitoreddit/status/2133194978893722015",
        "time_text": "12-16 08:38 美东",
    },
    {
        "id": "2133196148932231366",
        "author": "Evan",
        "handle": "StockMKTNewz",
        "direction": "偏空",
        "tickers": ["LLY"],
        "theme": "礼来撤回 Foundayo 欧盟获批新闻稿，称系误发",
        "summary": "礼来撤回新闻稿",
        "ai_comment": "审批时间线要打折看",
        "risk": "撤回原因未细说",
        "target": "看礼来后续澄清",
        "kind": "original",
        "original_text": "Eli Lilly $LLY retracted press release",
        "quoted_author": "",
        "quoted_handle": "",
        "quoted_text": "",
        "quoted_url": "",
        "image_url": "",
        "source_url": "https://x.com/StockMKTNewz/status/2133196148932231366",
        "time_text": "12-16 08:42 美东",
    },
]


def test_davi_webhook_signature_and_validation(monkeypatch: Any) -> None:
    secret = "test-davi-secret-1234567890"
    client = _make_client(monkeypatch, secret)
    now = int(time.time())
    body = json.dumps(
        {"event": "davi.cards.created", "version": 1, "items": SAMPLE_CARDS}
    ).encode("utf-8")

    # Missing signature -> 401
    r = client.post("/api/internal/davi/webhook", content=body)
    assert r.status_code == 401
    assert r.json() == {"detail": "bad signature"}

    # Expired timestamp (>300s) -> 401
    old_ts = now - 305
    r = client.post(
        "/api/internal/davi/webhook",
        content=body,
        headers={
            "X-Davi-Timestamp": str(old_ts),
            "X-Davi-Signature": _sign(secret, old_ts, body),
        },
    )
    assert r.status_code == 401
    assert r.json() == {"detail": "bad signature"}

    # Invalid JSON with valid signature -> 400 invalid json
    bad_json = b"{not-json"
    r = client.post(
        "/api/internal/davi/webhook",
        content=bad_json,
        headers={
            "X-Davi-Timestamp": str(now),
            "X-Davi-Signature": _sign(secret, now, bad_json),
        },
    )
    assert r.status_code == 400
    assert r.json() == {"detail": "invalid json"}

    # Unknown event -> 400 unknown event
    wrong_ev = json.dumps({"event": "other.event", "version": 1, "items": []}).encode("utf-8")
    r = client.post(
        "/api/internal/davi/webhook",
        content=wrong_ev,
        headers={
            "X-Davi-Timestamp": str(now),
            "X-Davi-Signature": _sign(secret, now, wrong_ev),
        },
    )
    assert r.status_code == 400
    assert r.json() == {"detail": "unknown event"}


def test_davi_webhook_upsert_and_cards_query(monkeypatch: Any) -> None:
    secret = "test-davi-secret-1234567890"
    client = _make_client(monkeypatch, secret)
    now = int(time.time())
    body = json.dumps(
        {"event": "davi.cards.created", "version": 1, "items": SAMPLE_CARDS}
    ).encode("utf-8")
    headers = {
        "Content-Type": "application/json; charset=utf-8",
        "X-Davi-Timestamp": str(now),
        "X-Davi-Signature": _sign(secret, now, body),
        "X-Davi-Delivery": "abcdef0123456789abcdef0123456789",
    }

    r1 = client.post("/api/internal/davi/webhook", content=body, headers=headers)
    assert r1.status_code == 200
    assert r1.json() == {"ok": True, "received": 3, "upserted": 3, "modified": 0}

    # Idempotent replay
    r2 = client.post("/api/internal/davi/webhook", content=body, headers=headers)
    assert r2.status_code == 200
    assert r2.json() == {"ok": True, "received": 3, "upserted": 0, "modified": 3}

    # Authenticated read API
    token = create_session_token(
        user_id="usr_test",
        username="wildfire",
        role="admin",
        settings=Settings(app_env="test", jwt_secret="test-jwt-secret-32-chars-minimum!!"),
    )
    client.cookies.set("carlin_session", token)

    # Sorted by id desc
    resp = client.get("/api/davi/cards?limit=2")
    assert resp.status_code == 200
    data = resp.json()
    assert data["count"] == 2
    assert [it["id"] for it in data["items"]] == [
        "2133196148932231366",
        "2133194978893722015",
    ]

    # Cursor pagination with before_id
    page2 = client.get("/api/davi/cards?limit=2&before_id=2133194978893722015")
    assert page2.status_code == 200
    assert [it["id"] for it in page2.json()["items"]] == ["2133193165092028510"]

    # Direction & case-insensitive ticker filter
    bear = client.get("/api/davi/cards?direction=偏空")
    assert bear.status_code == 200
    assert [it["id"] for it in bear.json()["items"]] == ["2133196148932231366"]

    jbl = client.get("/api/davi/cards?ticker=jbl")
    assert jbl.status_code == 200
    assert [it["id"] for it in jbl.json()["items"]] == ["2133194978893722015"]


def test_public_tweets_endpoint_is_open_and_whitelisted(monkeypatch: Any) -> None:
    secret = "test-davi-secret-1234567890"
    client = _make_client(monkeypatch, secret)
    now = int(time.time())
    body = json.dumps(
        {"event": "davi.cards.created", "version": 1, "items": SAMPLE_CARDS}
    ).encode("utf-8")
    headers = {
        "Content-Type": "application/json; charset=utf-8",
        "X-Davi-Timestamp": str(now),
        "X-Davi-Signature": _sign(secret, now, body),
    }
    ingest = client.post("/api/internal/davi/webhook", content=body, headers=headers)
    assert ingest.status_code == 200

    # No session cookie -> still readable; private card endpoint stays gated.
    assert client.get("/api/davi/cards").status_code == 401
    resp = client.get("/api/v1/public/tweets?limit=2")
    assert resp.status_code == 200
    assert resp.headers["cache-control"] == "public, max-age=15"
    data = resp.json()
    assert data["count"] == 2
    assert [it["id"] for it in data["items"]] == [
        "2133196148932231366",
        "2133194978893722015",
    ]
    # No private/internal fields leak through.
    assert set(data["items"][0]) <= {
        "id",
        "author",
        "handle",
        "direction",
        "tickers",
        "theme",
        "summary",
        "ai_comment",
        "risk",
        "target",
        "kind",
        "original_text",
        "quoted_author",
        "quoted_handle",
        "quoted_text",
        "quoted_url",
        "image_url",
        "source_url",
        "time_text",
        "created_at",
        "updated_at",
    }

    # Filters + cursor work without auth.
    bear_resp = client.get("/api/v1/public/tweets?direction=偏空")
    assert [it["id"] for it in bear_resp.json()["items"]] == ["2133196148932231366"]
    jbl_ids = [it["id"] for it in client.get("/api/v1/public/tweets?ticker=jbl").json()["items"]]
    assert jbl_ids == ["2133194978893722015"]
    page2 = client.get("/api/v1/public/tweets?limit=2&before_id=2133194978893722015").json()
    assert [it["id"] for it in page2["items"]] == ["2133193165092028510"]

    # Limit is capped for anonymous callers.
    assert client.get("/api/v1/public/tweets?limit=301").status_code == 422


def test_public_tweets_shell_has_own_meta() -> None:
    from carlin_dash.main import _render_public_tweets_html

    html = (
        "<title>Carlin Dash · 美股行情与投研终端</title>"
        '<meta property="og:title" content="Carlin Dash · 美股行情与投研终端" />'
        '<meta property="og:description" '
        'content="高密度美股行情、技术点位筛选、产业链映射与大V快讯终端" />'
    )
    out = _render_public_tweets_html(html)
    assert "推特观点 · 精选摘要" in out
    assert "汇总美股大V最新推文与 AI 要点摘要，实时更新，免登录查看。" in out
    assert "Carlin Dash" not in out
