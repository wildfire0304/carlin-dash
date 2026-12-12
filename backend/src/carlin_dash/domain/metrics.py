from collections.abc import Sequence
from dataclasses import dataclass
from statistics import median


@dataclass(frozen=True, slots=True)
class TickerLevels:
    latest_close: float
    prev_close: float | None
    change_pct: float | None
    high_52w: float
    low_52w: float
    drawdown_52w_pct: float
    ma50: float | None
    ma200: float | None
    dist_ma50_pct: float | None
    dist_ma200_pct: float | None
    sparkline_30d: list[float]


@dataclass(frozen=True, slots=True)
class VixStats:
    latest: float
    percentile_5y: float
    median_5y: float
    p75_5y: float
    p90_5y: float
    avg_30d: float
    sample_days: int


def compute_percentile_rank(value: float, history: Sequence[float]) -> float:
    """Return empirical percentile (0.0 to 100.0) of value within history."""
    if not history:
        return 50.0
    below_or_equal = sum(1 for x in history if x <= value)
    return round((below_or_equal / len(history)) * 100.0, 1)


def _quantile(sorted_vals: Sequence[float], q: float) -> float:
    if not sorted_vals:
        return 0.0
    idx = round((len(sorted_vals) - 1) * q)
    return round(sorted_vals[max(0, min(idx, len(sorted_vals) - 1))], 2)


def compute_ticker_levels(closes: Sequence[float]) -> TickerLevels:
    """Compute 52W levels, drawdown, MA50/MA200, and 30D sparkline from daily closes."""
    if not closes:
        raise ValueError("closes must not be empty")

    latest = float(closes[-1])
    prev = float(closes[-2]) if len(closes) >= 2 else None
    change_pct = round(((latest / prev) - 1.0) * 100.0, 2) if prev and prev > 0 else None

    window_1y = closes[-252:]
    high_52w = max(window_1y)
    low_52w = min(window_1y)
    drawdown_52w_pct = round(((latest / high_52w) - 1.0) * 100.0, 2) if high_52w > 0 else 0.0

    ma50 = round(sum(closes[-50:]) / 50.0, 2) if len(closes) >= 50 else None
    ma200 = round(sum(closes[-200:]) / 200.0, 2) if len(closes) >= 200 else None

    dist_ma50 = round(((latest / ma50) - 1.0) * 100.0, 2) if ma50 and ma50 > 0 else None
    dist_ma200 = round(((latest / ma200) - 1.0) * 100.0, 2) if ma200 and ma200 > 0 else None

    sparkline = [round(float(x), 2) for x in closes[-30:]]

    return TickerLevels(
        latest_close=round(latest, 2),
        prev_close=round(prev, 2) if prev is not None else None,
        change_pct=change_pct,
        high_52w=round(high_52w, 2),
        low_52w=round(low_52w, 2),
        drawdown_52w_pct=drawdown_52w_pct,
        ma50=ma50,
        ma200=ma200,
        dist_ma50_pct=dist_ma50,
        dist_ma200_pct=dist_ma200,
        sparkline_30d=sparkline,
    )


def compute_vix_stats(vix_closes: Sequence[float]) -> VixStats:
    """Compute 5-year (up to 1258 trading days) VIX distribution statistics."""
    if not vix_closes:
        raise ValueError("vix_closes must not be empty")

    window = [float(x) for x in vix_closes[-1258:]]
    latest = round(window[-1], 2)
    sorted_vals = sorted(window)
    avg_30d = round(sum(window[-30:]) / len(window[-30:]), 2)

    return VixStats(
        latest=latest,
        percentile_5y=compute_percentile_rank(latest, window),
        median_5y=round(float(median(sorted_vals)), 2),
        p75_5y=_quantile(sorted_vals, 0.75),
        p90_5y=_quantile(sorted_vals, 0.90),
        avg_30d=avg_30d,
        sample_days=len(window),
    )
