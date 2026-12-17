from datetime import UTC, datetime

import pytest

from carlin_dash.adapters.providers import cnbc_ext_quotes
from carlin_dash.adapters.providers.cnbc_ext_quotes import (
    _parse_cnbc_regular_quote,
    fetch_cnbc_regular_quotes,
)
from carlin_dash.application.services import live_quotes
from carlin_dash.application.services.live_quotes import apply_live_quotes

# 2026-12-17 09:35 ET (regular session) and 09:20 ET (pre-market)
NOW_REGULAR = datetime(2026, 12, 17, 14, 35, tzinfo=UTC)
NOW_PRE = datetime(2026, 12, 17, 14, 20, tzinfo=UTC)


def _cnbc_payload(symbol: str = "JBL") -> dict:
    return {
        "symbol": symbol,
        "code": 0,
        "last": "296.16",
        "change": "+8.73",
        "change_pct": "+3.04%",
        "last_time": "2026-12-17T09:36:51.914-0500",
        "curmktstatus": "REG_MKT",
    }


def _snapshot_doc() -> dict:
    return {
        "symbol": "JBL",
        "quote": {"price": 287.42, "prev_close": 237.56, "change_pct": 20.99},
        "returns": {"w1": 25.0, "m1": 16.48, "m3": 10.0},
        "levels": {
            "high_52w": 293.5,
            "low_52w": 120.0,
            "drawdown_52w_pct": -2.07,
            "ema20": 250.0,
            "dist_ema20_pct": 14.97,
            "ma50": 240.0,
            "dist_ma50_pct": 19.76,
            "ma200": None,
            "dist_ma200_pct": None,
        },
        "sparkline_30d": [240.0, 250.0, 287.42],
        "candles_30d": [{"o": 280.0, "h": 290.0, "l": 279.0, "c": 287.42}],
    }


def test_parse_regular_quote_accepts_in_session_print() -> None:
    parsed = _parse_cnbc_regular_quote(_cnbc_payload(), NOW_REGULAR)
    assert parsed == {"price": 296.16, "change_pct": 3.04, "prev_close": 287.43}


@pytest.mark.parametrize(
    ("overrides", "now"),
    [
        ({"curmktstatus": "PRE_MKT"}, NOW_REGULAR),
        # pre-market timestamp (09:25 ET) is rejected during the regular session
        ({"last_time": "2026-12-17T09:25:00.000-0500"}, NOW_REGULAR),
        # previous day's regular print
        ({"last_time": "2026-12-16T15:59:00.000-0500"}, NOW_REGULAR),
        # outside the regular session altogether
        ({}, NOW_PRE),
        # stale print (> 30 min old)
        ({"last_time": "2026-12-17T09:00:00.000-0500"}, NOW_REGULAR),
        ({"last": "N/A"}, NOW_REGULAR),
    ],
)
def test_parse_regular_quote_rejects_stale_or_wrong_session(
    overrides: dict, now: datetime
) -> None:
    payload = {**_cnbc_payload(), **overrides}
    assert _parse_cnbc_regular_quote(payload, now) is None


def test_fetch_regular_quotes_maps_symbols(monkeypatch: pytest.MonkeyPatch) -> None:
    class _Resp:
        def raise_for_status(self) -> None:
            return None

        def json(self) -> dict:
            return {"FormattedQuoteResult": {"FormattedQuote": [_cnbc_payload("JBL")]}}

    monkeypatch.setattr(cnbc_ext_quotes.httpx, "get", lambda *a, **k: _Resp())
    out = fetch_cnbc_regular_quotes(["JBL", "UNKNOWN"], NOW_REGULAR)
    assert out == {"JBL": {"price": 296.16, "change_pct": 3.04, "prev_close": 287.43}}


async def test_apply_live_quotes_overlays_and_rescales_regular(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    live_quotes._clear_cache()

    def fake_fetch(symbols: list[str], now: datetime) -> dict:
        return {"JBL": {"price": 296.16, "change_pct": 3.04, "prev_close": 287.43}}

    monkeypatch.setattr(live_quotes, "fetch_cnbc_regular_quotes", fake_fetch)
    doc = _snapshot_doc()
    await apply_live_quotes([doc], NOW_REGULAR)

    assert doc["quote"]["price"] == 296.16
    assert doc["quote"]["change_pct"] == 3.04
    assert doc["quote"]["prev_close"] == 287.43
    assert doc["quote"]["fetched_at"] == NOW_REGULAR
    # 1M return rescaled by 296.16 / 287.42
    assert doc["returns"]["m1"] == round(((1 + 0.1648) * (296.16 / 287.42) - 1) * 100, 2)
    assert doc["sparkline_30d"][-1] == 296.16
    assert doc["candles_30d"][-1]["c"] == 296.16
    assert doc["candles_30d"][-1]["h"] == 296.16
    assert doc["levels"]["high_52w"] == 296.16
    assert doc["levels"]["drawdown_52w_pct"] == 0.0
    assert doc["levels"]["dist_ema20_pct"] == round((296.16 / 250.0 - 1) * 100, 2)
    assert doc["levels"]["dist_ma200_pct"] is None
    live_quotes._clear_cache()


async def test_apply_live_quotes_noop_outside_regular(monkeypatch: pytest.MonkeyPatch) -> None:
    live_quotes._clear_cache()
    called = {"n": 0}

    def fake_fetch(symbols: list[str], now: datetime) -> dict:
        called["n"] += 1
        return {}

    monkeypatch.setattr(live_quotes, "fetch_cnbc_regular_quotes", fake_fetch)
    doc = _snapshot_doc()
    await apply_live_quotes([doc], NOW_PRE)
    assert doc["quote"]["price"] == 287.42
    assert called["n"] == 0
