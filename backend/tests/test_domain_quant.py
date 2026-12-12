from carlin_dash.domain.metrics import compute_ticker_levels, compute_vix_stats
from carlin_dash.domain.models import MarketRegime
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
