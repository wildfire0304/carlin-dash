from carlin_dash.domain.metrics import compute_ticker_levels, compute_vix_stats
from carlin_dash.domain.models import MarketRegime
from carlin_dash.domain.rotation import SectorRotationInput, compute_sector_rotation
from carlin_dash.domain.sentiment import compute_four_factor_sentiment


def test_compute_ticker_levels_calculates_drawdown_and_mas() -> None:
    closes = [100.0] * 199 + [120.0, 90.0]
    levels = compute_ticker_levels(closes)

    assert levels.latest_close == 90.0
    assert levels.prev_close == 120.0
    assert levels.change_pct == -25.0
    assert levels.high_52w == 120.0
    assert levels.low_52w == 90.0
    assert levels.drawdown_52w_pct == -25.0
    assert levels.ma50 is not None
    assert levels.ma200 is not None
    assert len(levels.sparkline_30d) == 30


def test_compute_vix_stats_percentiles() -> None:
    history = [float(10 + (i % 20)) for i in range(500)] + [29.0]
    stats = compute_vix_stats(history)
    assert stats.latest == 29.0
    assert stats.percentile_5y >= 90.0
    assert stats.sample_days == 501


def test_four_factor_sentiment_full_and_degraded() -> None:
    # High VIX, SPX below MA200, weak breadth, wide credit spread -> Extreme Fear
    res = compute_four_factor_sentiment(
        vix_1y_closes=[14.0] * 250 + [35.0],
        spx_close=4500.0,
        spx_ma200=5000.0,
        breadth_ma50_pct=15.0,
        hy_oas_1y_values=[3.0] * 250 + [6.5],
    )
    assert res.regime == MarketRegime.EXTREME_FEAR
    assert res.composite_score < 20.0
    assert res.degraded_factors == []

    # Missing FRED credit spread -> gracefully re-weights remaining 3 factors
    degraded = compute_four_factor_sentiment(
        vix_1y_closes=[25.0] * 250 + [12.0],
        spx_close=5500.0,
        spx_ma200=5000.0,
        breadth_ma50_pct=85.0,
        hy_oas_1y_values=[],
    )
    assert degraded.degraded_factors == ["credit_spread"]
    assert degraded.regime == MarketRegime.EXTREME_GREED
    assert degraded.composite_score > 80.0


def test_compute_sector_rotation_ranks_and_tags() -> None:
    scores = compute_sector_rotation(
        [
            SectorRotationInput(
                sector_key="ai_chips",
                name_cn="AI 芯片",
                name_en="AI Chips",
                stock_count=8,
                sector_return_pct=12.0,
                benchmark_return_pct=2.0,
                avg_vol_ratio_5_20=1.35,
                breadth_now_pct=80.0,
                breadth_prev_pct=50.0,
            ),
            SectorRotationInput(
                sector_key="crypto_equity",
                name_cn="加密概念",
                name_en="Crypto",
                stock_count=7,
                sector_return_pct=-10.0,
                benchmark_return_pct=2.0,
                avg_vol_ratio_5_20=0.75,
                breadth_now_pct=15.0,
                breadth_prev_pct=45.0,
            ),
        ]
    )
    assert scores[0].sector_key == "ai_chips"
    assert scores[0].heat_score == 100.0
    assert scores[0].regime_tag == "强势放量"
    assert scores[1].sector_key == "crypto_equity"
    assert scores[1].heat_score == 0.0
    assert scores[1].regime_tag == "弱势缩量"
