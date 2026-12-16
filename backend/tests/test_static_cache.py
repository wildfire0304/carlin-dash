from pathlib import Path

from fastapi.testclient import TestClient

from carlin_dash.core.config import Settings
from carlin_dash.main import create_app


def _make_dist(tmp_path: Path) -> Path:
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "brand").mkdir()
    (dist / "icons").mkdir()
    (dist / "index.html").write_text("<!doctype html><title>Carlin</title>", encoding="utf-8")
    (dist / "favicon.svg").write_text("<svg xmlns='http://www.w3.org/2000/svg'/>", encoding="utf-8")
    (dist / "sw.js").write_text("self.addEventListener('fetch', () => {});", encoding="utf-8")
    (dist / "manifest.webmanifest").write_text("{}", encoding="utf-8")
    (dist / "assets" / "index-abc123.js").write_text("console.log(1)", encoding="utf-8")
    (dist / "brand" / "carlin-mark.png").write_bytes(b"\x89PNG\r\n\x1a\n")
    (dist / "icons" / "icon-192.png").write_bytes(b"\x89PNG\r\n\x1a\n")
    return dist


def test_static_cache_headers(tmp_path: Path) -> None:
    dist = _make_dist(tmp_path)
    app = create_app(Settings(app_env="test", frontend_dist_dir=str(dist)))
    with TestClient(app) as client:
        shell = client.get("/")
        assert shell.status_code == 200
        assert shell.headers["cache-control"] == "no-cache"

        deep_link = client.get("/tools")
        assert deep_link.status_code == 200
        assert deep_link.headers["cache-control"] == "no-cache"

        sw = client.get("/sw.js")
        assert sw.status_code == 200
        assert sw.headers["cache-control"] == "no-cache"

        manifest = client.get("/manifest.webmanifest")
        assert manifest.status_code == 200
        assert manifest.headers["cache-control"] == "no-cache"

        bundle = client.get("/assets/index-abc123.js")
        assert bundle.status_code == 200
        assert bundle.headers["cache-control"] == "public, max-age=31536000, immutable"

        mark = client.get("/brand/carlin-mark.png")
        assert mark.status_code == 200
        assert mark.headers["cache-control"] == "public, max-age=86400"

        favicon = client.get("/favicon.svg")
        assert favicon.status_code == 200
        assert favicon.headers["cache-control"] == "public, max-age=86400"

        health = client.get("/api/v1/health")
        assert health.status_code == 200
        assert "cache-control" not in health.headers
