from collections.abc import Sequence
from dataclasses import dataclass
from statistics import median
from typing import Literal

MaStructure = Literal["bull_stack", "pullback", "weakening", "bear_stack", "consolidation"]


@dataclass(frozen=True, slots=True)
class TickerLevels:
    latest_close: float
    prev_close: float | None
    change_pct: float | None
    ret_1w_pct: float | None
    ret_1m_pct: float | None
    ret_3m_pct: float | None
    high_52w: float
    low_52w: float
    drawdown_52w_pct: float
    ema20: float | None
    ma50: float | None
    ma200: float | None
    dist_ema20_pct: float | None
    dist_ma50_pct: float | None
    dist_ma200_pct: float | None
    vol_ratio_5_20: float | None
    above_ma50_prev_1w: bool | None
    above_ma50_prev_1m: bool | None
    above_ma50_prev_3m: bool | None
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


def _period_return(closes: Sequence[float], offset: int) -> float | None:
    if len(closes) <= offset:
        return None
    base = float(closes[-1 - offset])
    if base <= 0:
        return None
    return round(((float(closes[-1]) / base) - 1.0) * 100.0, 2)


def _above_ma50_at(closes: Sequence[float], days_ago: int) -> bool | None:
    end_idx = len(closes) - days_ago
    if end_idx < 50:
        return None
    window = closes[end_idx - 50 : end_idx]
    ma50 = sum(window) / 50.0
    return float(closes[end_idx - 1]) > ma50


def compute_ema(closes: Sequence[float], span: int = 20) -> float | None:
    """Compute standard Exponential Moving Average seeded with initial SMA(span)."""
    if len(closes) < span or span <= 0:
        return None
    k = 2.0 / (span + 1.0)
    ema = sum(float(x) for x in closes[:span]) / float(span)
    for val in closes[span:]:
        ema = float(val) * k + ema * (1.0 - k)
    return round(ema, 2)


def compute_rsi(closes: Sequence[float], period: int = 14) -> float | None:
    """Compute Wilder's smoothed RSI(period) from a sequence of closing prices."""
    if len(closes) <= period or period <= 0:
        return None
    deltas = [float(closes[i]) - float(closes[i - 1]) for i in range(1, len(closes))]
    gains = [max(d, 0.0) for d in deltas]
    losses = [max(-d, 0.0) for d in deltas]

    avg_gain = sum(gains[:period]) / float(period)
    avg_loss = sum(losses[:period]) / float(period)
    for g, loss in zip(gains[period:], losses[period:], strict=True):
        avg_gain = (avg_gain * (period - 1) + g) / float(period)
        avg_loss = (avg_loss * (period - 1) + loss) / float(period)

    if avg_loss == 0.0:
        return 100.0 if avg_gain > 0 else 50.0
    rs = avg_gain / avg_loss
    return round(100.0 - (100.0 / (1.0 + rs)), 1)


def classify_rsi(rsi: float | None) -> str:
    """Return concise Chinese zone label for RSI(14)."""
    if rsi is None:
        return "—"
    if rsi < 30.0:
        return "超卖区间"
    if rsi < 40.0:
        return "偏弱区间"
    if rsi <= 60.0:
        return "中性区间"
    if rsi <= 70.0:
        return "偏强区间"
    return "超买区间"


def classify_ma_structure(
    price: float,
    ema20: float | None,
    ma50: float | None,
    ma200: float | None,
) -> tuple[MaStructure, str]:
    """Classify 3-line MA regime into an actionable Chinese trend structure tag."""
    if ema20 is None or ma50 is None or ema20 <= 0:
        return "consolidation", "震荡整理"

    uptrend_base = price > ma50 and ema20 > ma50 and (ma200 is None or ma50 > ma200)
    dist_ema20 = (price - ema20) / ema20

    if uptrend_base and abs(dist_ema20) <= 0.025:
        return "pullback", "强势回踩"
    if uptrend_base and price > ema20:
        return "bull_stack", "多头排列"
    if price < ema20 and price >= ma50:
        return "weakening", "短期转弱"
    if price < ema20 and ema20 < ma50 and (ma200 is None or ma50 < ma200):
        return "bear_stack", "空头排列"
    return "consolidation", "震荡整理"


def compute_ticker_levels(
    closes: Sequence[float],
    volumes: Sequence[float] | None = None,
) -> TickerLevels:
    """Compute 52W levels, drawdown, EMA20/MA50/MA200, multi-horizon returns, and volume ratio."""
    if not closes:
        raise ValueError("closes must not be empty")

    latest = float(closes[-1])
    prev = float(closes[-2]) if len(closes) >= 2 else None
    change_pct = round(((latest / prev) - 1.0) * 100.0, 2) if prev and prev > 0 else None

    window_1y = closes[-252:]
    high_52w = max(window_1y)
    low_52w = min(window_1y)
    drawdown_52w_pct = round(((latest / high_52w) - 1.0) * 100.0, 2) if high_52w > 0 else 0.0

    ema20 = compute_ema(closes[-120:], span=20)
    ma50 = round(sum(closes[-50:]) / 50.0, 2) if len(closes) >= 50 else None
    ma200 = round(sum(closes[-200:]) / 200.0, 2) if len(closes) >= 200 else None

    dist_ema20 = round(((latest / ema20) - 1.0) * 100.0, 2) if ema20 and ema20 > 0 else None
    dist_ma50 = round(((latest / ma50) - 1.0) * 100.0, 2) if ma50 and ma50 > 0 else None
    dist_ma200 = round(((latest / ma200) - 1.0) * 100.0, 2) if ma200 and ma200 > 0 else None

    vol_ratio: float | None = None
    if volumes and len(volumes) >= 20 and len(volumes) == len(closes):
        dollar_vols = [
            float(c) * float(v) for c, v in zip(closes[-20:], volumes[-20:], strict=True)
        ]
        avg20 = sum(dollar_vols) / 20.0
        avg5 = sum(dollar_vols[-5:]) / 5.0
        if avg20 > 0:
            vol_ratio = round(avg5 / avg20, 2)

    sparkline = [round(float(x), 2) for x in closes[-30:]]

    return TickerLevels(
        latest_close=round(latest, 2),
        prev_close=round(prev, 2) if prev is not None else None,
        change_pct=change_pct,
        ret_1w_pct=_period_return(closes, 5),
        ret_1m_pct=_period_return(closes, 21),
        ret_3m_pct=_period_return(closes, 63),
        high_52w=round(high_52w, 2),
        low_52w=round(low_52w, 2),
        drawdown_52w_pct=drawdown_52w_pct,
        ema20=ema20,
        ma50=ma50,
        ma200=ma200,
        dist_ema20_pct=dist_ema20,
        dist_ma50_pct=dist_ma50,
        dist_ma200_pct=dist_ma200,
        vol_ratio_5_20=vol_ratio,
        above_ma50_prev_1w=_above_ma50_at(closes, 5),
        above_ma50_prev_1m=_above_ma50_at(closes, 21),
        above_ma50_prev_3m=_above_ma50_at(closes, 63),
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
