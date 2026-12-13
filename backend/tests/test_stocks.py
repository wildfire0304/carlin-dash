from datetime import datetime

import pytest

from carlin_dash.interfaces.http.v1.stocks import (
    _ai_chain_lookup,
    _bars_to_dto,
    _build_peer,
    _levels_from_bars,
    _num,
)


def _bars(closes: list[float]) -> list[dict[str, object]]:
    return [
        {
            "ts": datetime(2026, 1, 1),
            "o": c - 0.5,
            "h": c + 1.0,
            "l": c - 1.0,
            "c": c,
            "v": 1_000_000.0,
        }
        for c in closes
    ]


def test_num_coerces_and_rejects_garbage() -> None:
    assert _num(1.234) == pytest.approx(1.23)
    assert _num(0.0125, pct=True) == pytest.approx(1.25)
    assert _num(None) is None
    assert _num("12.5") is None
    assert _num(True) is None
    assert _num(float("nan")) is None
    assert _num(208_687_756.4, digits=0) == pytest.approx(208_687_756.0)


def test_levels_from_bars_computes_full_ticker_levels() -> None:
    closes = [100.0 + i * 0.5 for i in range(260)]
    lvl = _levels_from_bars(_bars(closes))

    assert lvl.latest_close == pytest.approx(closes[-1])
    assert lvl.prev_close == pytest.approx(closes[-2])
    assert lvl.high_52w == pytest.approx(closes[-1])
    assert lvl.low_52w == pytest.approx(closes[-252])
    assert lvl.ema20 is not None and lvl.ema20 > 0
    assert lvl.ma50 is not None
    assert lvl.ma200 is not None
    # Monotonic ramp -> price sits above every average
    assert lvl.dist_ma50_pct is not None and lvl.dist_ma50_pct > 0


def test_bars_to_dto_formats_dates_and_keeps_ohlcv() -> None:
    dto = _bars_to_dto(_bars([100.0, 101.0]))

    assert [b.t for b in dto] == ["2026-01-01", "2026-01-01"]
    assert dto[0].o == pytest.approx(99.5)
    assert dto[0].h == pytest.approx(101.0)
    assert dto[0].l == pytest.approx(99.0)
    assert dto[0].c == pytest.approx(100.0)
    assert dto[0].v == pytest.approx(1_000_000.0)


def test_build_peer_reads_nested_snapshot_sections() -> None:
    peer = _build_peer(
        {
            "symbol": "AMD",
            "name": "Advanced Micro Devices",
            "quote": {"price": 420.28, "change_pct": -1.2},
            "levels": {"dist_ma50_pct": -8.4, "drawdown_52w_pct": -22.1},
            "returns": {"m1": -5.5},
            "market_cap": 680_000_000_000.0,
        }
    )

    assert peer.symbol == "AMD"
    assert peer.price == pytest.approx(420.28)
    assert peer.change_pct == pytest.approx(-1.2)
    assert peer.ret_1m_pct == pytest.approx(-5.5)
    assert peer.dist_ma50_pct == pytest.approx(-8.4)


def test_build_peer_survives_missing_sections() -> None:
    peer = _build_peer({"symbol": "THIN"})

    assert peer.price == pytest.approx(0.0)
    assert peer.change_pct is None
    assert peer.market_cap is None
    assert peer.name == "THIN"


def test_ai_chain_lookup_resolves_curated_symbols() -> None:
    stage_cn, sub_cn = _ai_chain_lookup("NVDA")
    assert stage_cn and sub_cn

    missing_stage, missing_sub = _ai_chain_lookup("NOT_A_REAL_TICKER")
    assert missing_stage is None
    assert missing_sub is None
