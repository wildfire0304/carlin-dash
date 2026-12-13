import pytest

from carlin_dash.interfaces.http.v1.screener import CORE_LEADER_SYMBOLS, _build_item


def _base_doc(symbol: str = "TEST", **overrides: object) -> dict[str, object]:
    doc: dict[str, object] = {
        "symbol": symbol,
        "name": "Test Corp",
        "category": "equity",
        "sector": "ai_semiconductors",
        "sector_cn": "AI 算力与半导体",
        "quote": {"price": 114.5, "change_pct": 0.5},
        "levels": {"high_52w": 120.0, "low_52w": 100.0, "ma50": 110.0, "ma200": 105.0},
        "returns": {"w1": 1.0, "m1": 8.0, "m3": 12.0},
        "sparkline_30d": [100.0 + i * 0.5 for i in range(30)],
        "as_of_date": "2026-12-11",
    }
    doc.update(overrides)
    return doc


def test_build_item_derives_indicators_when_snapshot_lacks_them() -> None:
    item = _build_item(_base_doc(), qqq_ret_1m=2.0, ai_lookup={})

    # EMA20 / RSI / ADX are all computed from the 30-day close series
    assert item.ema20 is not None and item.ema20 > 0
    assert item.rsi14 is not None and 0.0 < item.rsi14 <= 100.0
    assert item.adx14 is not None and item.adx14 >= 0.0
    assert item.dist_ema20_pct is not None

    # RS vs QQQ = 1M return - benchmark 1M return
    assert item.rs_vs_qqq_1m == pytest.approx(6.0)

    # 52W position: (114.5 - 100) / (120 - 100) * 100
    assert item.range_52w_pos_pct == pytest.approx(72.5, abs=0.1)


def test_build_item_prefers_precomputed_levels_over_recomputation() -> None:
    doc = _base_doc(
        levels={
            "high_52w": 120.0,
            "low_52w": 100.0,
            "ma50": 110.0,
            "ma200": 105.0,
            "ema20": 112.0,
            "dist_ema20_pct": 2.23,
            "rsi14": 61.0,
            "vol_ratio_5_20": 1.62,
        }
    )
    item = _build_item(doc, qqq_ret_1m=None, ai_lookup={})

    assert item.ema20 == pytest.approx(112.0)
    assert item.dist_ema20_pct == pytest.approx(2.23)
    assert item.rsi14 == pytest.approx(61.0)
    assert item.vol_ratio == pytest.approx(1.62)
    # No benchmark -> RS cannot be computed
    assert item.rs_vs_qqq_1m is None


def test_build_item_flags_core_leaders_by_curated_rank() -> None:
    item = _build_item(_base_doc("NVDA"), qqq_ret_1m=0.0, ai_lookup={})

    assert item.is_core_leader is True
    assert item.core_leader_rank == CORE_LEADER_SYMBOLS.index("NVDA")


def test_build_item_resolves_ai_chain_taxonomy_from_lookup() -> None:
    lookup = {"TEST": ("compute_hardware", "计算硬件与半导体", "GPU / AI 加速器")}
    item = _build_item(_base_doc(), qqq_ret_1m=0.0, ai_lookup=lookup)

    assert item.ai_chain_stage_key == "compute_hardware"
    assert item.ai_chain_stage_cn == "计算硬件与半导体"
    assert item.ai_chain_subsector_cn == "GPU / AI 加速器"


def test_build_item_survives_sparse_documents() -> None:
    doc: dict[str, object] = {
        "symbol": "THIN",
        "name": "Thin Data Inc",
        "quote": {"price": 10.0},
        "sparkline_30d": [],
        "as_of_date": "2026-12-11",
    }
    item = _build_item(doc, qqq_ret_1m=1.5, ai_lookup={})

    assert item.price == pytest.approx(10.0)
    assert item.ema20 is None
    assert item.rsi14 is None
    assert item.adx14 is None
    assert item.range_52w_pos_pct == pytest.approx(50.0)
    assert item.sector_cn == "其他"
    assert item.signal_label
