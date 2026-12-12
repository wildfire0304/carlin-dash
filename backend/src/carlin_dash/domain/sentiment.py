from collections.abc import Sequence
from dataclasses import dataclass

from carlin_dash.domain.metrics import compute_percentile_rank
from carlin_dash.domain.models import MarketRegime


@dataclass(frozen=True, slots=True)
class SentimentFactor:
    key: str
    label_cn: str
    weight: float
    score: float | None
    raw_value: float | None
    raw_display: str
    detail_cn: str


@dataclass(frozen=True, slots=True)
class SentimentResult:
    composite_score: float
    regime: MarketRegime
    regime_cn: str
    factors: list[SentimentFactor]
    degraded_factors: list[str]


def classify_regime(score: float) -> tuple[MarketRegime, str]:
    if score < 25:
        return MarketRegime.EXTREME_FEAR, "极度恐惧"
    if score < 45:
        return MarketRegime.FEAR, "恐惧"
    if score <= 55:
        return MarketRegime.NEUTRAL, "中性"
    if score < 75:
        return MarketRegime.GREED, "贪婪"
    return MarketRegime.EXTREME_GREED, "极度贪婪"


def _clamp(val: float, lo: float = 0.0, hi: float = 100.0) -> float:
    return max(lo, min(hi, val))


def compute_four_factor_sentiment(
    vix_1y_closes: Sequence[float],
    spx_close: float | None,
    spx_ma200: float | None,
    breadth_ma50_pct: float | None,
    hy_oas_1y_values: Sequence[float],
) -> SentimentResult:
    """Compute self-calculated 4-factor market sentiment (0-100) with graceful degradation."""
    factors: list[SentimentFactor] = []
    degraded: list[str] = []

    # 1. VIX 1Y inverted percentile (25%)
    if vix_1y_closes:
        vix_now = float(vix_1y_closes[-1])
        vix_pct = compute_percentile_rank(vix_now, vix_1y_closes[-252:])
        vix_score = round(_clamp(100.0 - vix_pct), 1)
        factors.append(
            SentimentFactor(
                key="vix",
                label_cn="VIX 情绪",
                weight=0.25,
                score=vix_score,
                raw_value=round(vix_now, 2),
                raw_display=f"{vix_now:.2f}",
                detail_cn=f"近 1 年 {vix_pct:.0f}% 分位（越低越恐慌）",
            )
        )
    else:
        degraded.append("vix")
        factors.append(
            SentimentFactor("vix", "VIX 情绪", 0.25, None, None, "—", "VIX 数据暂缺")
        )

    # 2. S&P 500 vs MA200 linear map [-10%, +10%] -> [0, 100] (25%)
    if spx_close is not None and spx_ma200 is not None and spx_ma200 > 0:
        dev_pct = ((spx_close / spx_ma200) - 1.0) * 100.0
        trend_score = round(_clamp(((dev_pct + 10.0) / 20.0) * 100.0), 1)
        sign = "+" if dev_pct >= 0 else ""
        factors.append(
            SentimentFactor(
                key="trend",
                label_cn="大盘趋势",
                weight=0.25,
                score=trend_score,
                raw_value=round(dev_pct, 2),
                raw_display=f"{sign}{dev_pct:.2f}%",
                detail_cn="标普 500 相对 200 日均线偏离",
            )
        )
    else:
        degraded.append("trend")
        factors.append(
            SentimentFactor("trend", "大盘趋势", 0.25, None, None, "—", "标普 MA200 暂缺")
        )

    # 3. Market Breadth: % of core pool above MA50 (30%)
    if breadth_ma50_pct is not None:
        breadth_score = round(_clamp(breadth_ma50_pct), 1)
        factors.append(
            SentimentFactor(
                key="breadth",
                label_cn="市场宽度",
                weight=0.30,
                score=breadth_score,
                raw_value=round(breadth_ma50_pct, 1),
                raw_display=f"{breadth_ma50_pct:.1f}%",
                detail_cn="核心池站上 50 日均线占比",
            )
        )
    else:
        degraded.append("breadth")
        factors.append(
            SentimentFactor("breadth", "市场宽度", 0.30, None, None, "—", "宽度数据暂缺")
        )

    # 4. High-Yield Credit Spread inverted 1Y percentile (20%)
    if hy_oas_1y_values:
        oas_now = float(hy_oas_1y_values[-1])
        oas_pct = compute_percentile_rank(oas_now, hy_oas_1y_values[-252:])
        oas_score = round(_clamp(100.0 - oas_pct), 1)
        factors.append(
            SentimentFactor(
                key="credit_spread",
                label_cn="信用利差",
                weight=0.20,
                score=oas_score,
                raw_value=round(oas_now, 2),
                raw_display=f"{oas_now:.2f}%",
                detail_cn=f"FRED 高收益债利差近 1 年 {oas_pct:.0f}% 分位",
            )
        )
    else:
        degraded.append("credit_spread")
        factors.append(
            SentimentFactor(
                "credit_spread", "信用利差", 0.20, None, None, "—", "FRED 利差暂缺"
            )
        )

    valid = [f for f in factors if f.score is not None]
    if not valid:
        composite = 50.0
    else:
        total_weight = sum(f.weight for f in valid)
        composite = round(
            sum((f.score or 0.0) * (f.weight / total_weight) for f in valid),
            1,
        )

    regime, regime_cn = classify_regime(composite)
    return SentimentResult(
        composite_score=composite,
        regime=regime,
        regime_cn=regime_cn,
        factors=factors,
        degraded_factors=degraded,
    )
