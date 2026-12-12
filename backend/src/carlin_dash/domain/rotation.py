from collections.abc import Sequence
from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class SectorRotationInput:
    sector_key: str
    name_cn: str
    name_en: str
    stock_count: int
    sector_return_pct: float
    benchmark_return_pct: float
    avg_vol_ratio_5_20: float
    breadth_now_pct: float
    breadth_prev_pct: float


@dataclass(frozen=True, slots=True)
class SectorRotationScore:
    sector_key: str
    name_cn: str
    name_en: str
    stock_count: int
    sector_return_pct: float
    rel_return_vs_spx_pct: float
    avg_vol_ratio_5_20: float
    breadth_delta_pct: float
    heat_score: float
    regime_tag: str


def _rank_percentile(value: float, all_values: Sequence[float]) -> float:
    if len(all_values) <= 1:
        return 50.0
    below = sum(1 for v in all_values if v < value)
    equal = sum(1 for v in all_values if v == value)
    return ((below + 0.5 * (equal - 1)) / (len(all_values) - 1)) * 100.0


def classify_rotation_regime(rel_return: float, vol_ratio: float) -> str:
    strong = rel_return >= 0
    expanding = vol_ratio >= 1.0
    if strong and expanding:
        return "强势放量"
    if strong and not expanding:
        return "强势缩量"
    if not strong and expanding:
        return "弱势放量"
    return "弱势缩量"


def compute_sector_rotation(
    inputs: Sequence[SectorRotationInput],
) -> list[SectorRotationScore]:
    """Compute 0-100 sector rotation heat scores (50% rel strength + 25% vol + 25% breadth)."""
    if not inputs:
        return []

    rel_returns = [round(i.sector_return_pct - i.benchmark_return_pct, 2) for i in inputs]
    vol_ratios = [i.avg_vol_ratio_5_20 for i in inputs]
    breadth_deltas = [round(i.breadth_now_pct - i.breadth_prev_pct, 1) for i in inputs]

    results: list[SectorRotationScore] = []
    for idx, item in enumerate(inputs):
        rel = rel_returns[idx]
        vol = vol_ratios[idx]
        b_delta = breadth_deltas[idx]

        r_rank = _rank_percentile(rel, rel_returns)
        v_rank = _rank_percentile(vol, vol_ratios)
        b_rank = _rank_percentile(b_delta, breadth_deltas)

        heat = round(0.50 * r_rank + 0.25 * v_rank + 0.25 * b_rank, 1)
        results.append(
            SectorRotationScore(
                sector_key=item.sector_key,
                name_cn=item.name_cn,
                name_en=item.name_en,
                stock_count=item.stock_count,
                sector_return_pct=round(item.sector_return_pct, 2),
                rel_return_vs_spx_pct=rel,
                avg_vol_ratio_5_20=round(vol, 2),
                breadth_delta_pct=b_delta,
                heat_score=heat,
                regime_tag=classify_rotation_regime(rel, vol),
            )
        )

    results.sort(key=lambda r: r.heat_score, reverse=True)
    return results
