import asyncio

from fastapi.testclient import TestClient

from carlin_dash.application.singleflight import Singleflight
from carlin_dash.core.config import Settings
from carlin_dash.main import create_app


def test_health_endpoint_returns_schema() -> None:
    app = create_app(Settings(app_env="test"))
    with TestClient(app) as client:
        resp = client.get("/api/v1/health")
        assert resp.status_code == 200
        body = resp.json()
        assert body["status"] in ("ok", "degraded")
        assert body["version"] == "0.1.0"
        assert "server_time_utc" in body
        assert "X-Request-ID" in resp.headers


async def test_singleflight_coalesces_concurrent_calls() -> None:
    sf = Singleflight()
    calls = 0

    async def slow_fetch() -> str:
        nonlocal calls
        calls += 1
        await asyncio.sleep(0.05)
        return "NVDA:140.00"

    results = await asyncio.gather(*(sf.do("NVDA", slow_fetch) for _ in range(5)))
    assert calls == 1
    assert all(r == "NVDA:140.00" for r in results)
