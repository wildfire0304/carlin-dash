"""Pure-Python stock price action & behavioral DNA analyzer.

Algorithms are adapted from well-known open-source reference implementations
with zero external runtime dependencies, typed for ``mypy --strict``:

* **Market Structure (Swing / BOS / CHoCH / FVG / Order Blocks)** — adapted
  from ``joshyattridge/smart-money-concepts`` (ICT/SMC conventions, tuned with
  ``swing_length=5`` for 1Y daily equity bars).
* **Volume Profile (POC / VAH / VAL)** — adapted from
  ``bfolkens/py-market-profile`` (70% Value Area greedy outward expansion from
  the Point of Control).
* **Price Action DNA (1Y behavioral statistics)** — inspired by
  ``stockalgo/stolgo`` level-relation rules (20D breakout follow-through,
  20D-low sweep & reclaim, 5D gap fill rate, uptrend EMA20 bounce rate).
"""

from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Literal

from carlin_dash.domain.metrics import SignalBadgeKind

MarketStructureKind = Literal[
    "bos_bull",
    "choch_bull",
    "bos_bear",
    "choch_bear",
    "ranging",
]

_STRUCTURE_CN: dict[MarketStructureKind, str] = {
    "bos_bull": "多头结构延续 (BOS)",
    "choch_bull": "空转多破结构 (CHoCH)",
    "bos_bear": "空头结构延续 (BOS)",
    "choch_bear": "多转空破结构 (CHoCH)",
    "ranging": "结构震荡整理",
}

_STRUCTURE_BADGE: dict[MarketStructureKind, tuple[SignalBadgeKind, str]] = {
    "bos_bull": ("strong_trend", "BOS多"),
    "choch_bull": ("pullback_buy", "CHoCH多"),
    "bos_bear": ("bear_trend", "BOS空"),
    "choch_bear": ("overextended", "CHoCH空"),
    "ranging": ("neutral", "震荡"),
}


def structure_badge(structure: MarketStructureKind) -> tuple[SignalBadgeKind, str]:
    """Map a Price Action structure kind to a concise non-truncating UI badge."""
    return _STRUCTURE_BADGE[structure]


@dataclass(frozen=True, slots=True)
class PriceActionSummary:
    structure: MarketStructureKind
    badge_kind: SignalBadgeKind
    badge_label: str
    dist_poc_pct: float | None = None
    near_bull_zone: bool = False
    breakout_5d_rate: float | None = None
    has_full: bool = False


@dataclass(frozen=True, slots=True)
class SwingPoint:
    index: int
    kind: Literal["high", "low"]
    level: float


@dataclass(frozen=True, slots=True)
class PriceZone:
    kind: Literal["bullish", "bearish"]
    bottom: float
    top: float
    formed_date: str | None
    dist_pct: float
    strength: float | None = None


@dataclass(frozen=True, slots=True)
class VolumeProfileLevels:
    poc: float
    vah: float
    val: float
    dist_poc_pct: float
    lookback_days: int


@dataclass(frozen=True, slots=True)
class RateStat:
    rate_pct: float | None
    samples: int


@dataclass(frozen=True, slots=True)
class PriceActionStats:
    breakout_5d: RateStat
    fakeout_reclaim: RateStat
    gap_fill_5d: RateStat
    ema20_bounce: RateStat
    avg_daily_range_pct: float | None


IntradayBpaKind = Literal["or_bull", "or_bear", "h2", "l2", "mtr_bull", "mtr_bear"]


@dataclass(frozen=True, slots=True)
class IntradayBpaSignal:
    t: str
    bar_index: int
    kind: IntradayBpaKind
    label: str
    direction: Literal["bullish", "bearish"]
    price: float
    stop_loss: float
    target_2r: float
    ema20: float | None
    ref_level: float | None
    quality: Literal["strong", "normal"]
    summary: str


@dataclass(frozen=True, slots=True)
class PriceActionProfile:
    structure: MarketStructureKind
    structure_cn: str
    last_break_level: float | None
    last_break_date: str | None
    volume_profile: VolumeProfileLevels | None
    nearest_bullish_ob: PriceZone | None
    nearest_bearish_ob: PriceZone | None
    nearest_bullish_fvg: PriceZone | None
    nearest_bearish_fvg: PriceZone | None
    stats: PriceActionStats
    dna_tags: list[str]
    active_signals: list[str]
    sample_bars: int
    pullback_signals: list[IntradayBpaSignal] = field(default_factory=list)


def _pct_dist(price: float, ref: float) -> float:
    if price <= 0:
        return 0.0
    return round(((ref - price) / price) * 100.0, 2)


def _date_at(dates: Sequence[str] | None, idx: int) -> str | None:
    if dates is None or idx < 0 or idx >= len(dates):
        return None
    return dates[idx]


def detect_swings(
    highs: Sequence[float],
    lows: Sequence[float],
    swing_length: int = 5,
) -> list[SwingPoint]:
    """Detect alternating swing highs and swing lows (adapted from ``smc.swing_highs_lows``).

    A bar ``i`` is a swing high if ``highs[i]`` is the maximum over
    ``[i - swing_length, i + swing_length]``. Consecutive pivots of the same
    side are collapsed by keeping the more extreme level so the returned list
    strictly alternates between ``high`` and ``low``.
    """
    n = min(len(highs), len(lows))
    if n < swing_length * 2 + 1 or swing_length <= 0:
        return []

    raw: list[SwingPoint] = []
    for i in range(swing_length, n - swing_length):
        hi_window = highs[i - swing_length : i + swing_length + 1]
        lo_window = lows[i - swing_length : i + swing_length + 1]
        hi_val = float(highs[i])
        lo_val = float(lows[i])
        is_high = hi_val == max(hi_window) and hi_val > max(highs[i - swing_length : i])
        is_low = lo_val == min(lo_window) and lo_val < min(lows[i - swing_length : i])

        if is_high and not is_low:
            raw.append(SwingPoint(index=i, kind="high", level=round(hi_val, 4)))
        elif is_low and not is_high:
            raw.append(SwingPoint(index=i, kind="low", level=round(lo_val, 4)))

    # Enforce strict alternation (keep higher high / lower low on consecutive same-side swings)
    alternating: list[SwingPoint] = []
    for sp in raw:
        if not alternating or alternating[-1].kind != sp.kind:
            alternating.append(sp)
        elif (sp.kind == "high" and sp.level >= alternating[-1].level) or (
            sp.kind == "low" and sp.level <= alternating[-1].level
        ):
            alternating[-1] = sp
    return alternating


def detect_bos_choch(
    closes: Sequence[float],
    swings: Sequence[SwingPoint],
    swing_length: int = 0,
) -> tuple[
    MarketStructureKind,
    float | None,
    int | None,
    list[tuple[int, MarketStructureKind, int]],
]:
    """Detect BOS / CHoCH structure breaks on close with causal swing confirmation.

    When ``swing_length > 0``, each swing pivot at ``sp.index`` only becomes active
    at ``sp.index + swing_length`` (the bar on which the pivot is causally confirmed),
    matching the Bar Replay engine with zero look-ahead bias.

    Returns ``(latest_kind, broken_level, broken_bar_index, events)`` where each
    event is ``(broken_bar_index, kind, swing_index)``.
    """
    if not closes or len(swings) < 2:
        return "ranging", None, None, []

    trend = 0  # +1 bullish, -1 bearish, 0 undecided
    last_high: SwingPoint | None = None
    last_low: SwingPoint | None = None
    broken_high_idx: int | None = None
    broken_low_idx: int | None = None

    confirm_map: dict[int, list[SwingPoint]] = {}
    for sp in swings:
        confirm_idx = sp.index + max(0, swing_length)
        confirm_map.setdefault(confirm_idx, []).append(sp)
    events: list[tuple[int, MarketStructureKind, int]] = []
    latest_kind: MarketStructureKind = "ranging"
    latest_level: float | None = None
    latest_bar: int | None = None

    for i, c_raw in enumerate(closes):
        c = float(c_raw)
        for sp in confirm_map.get(i, ()):
            if sp.kind == "high":
                last_high = sp
            else:
                last_low = sp

        if last_high is not None and last_high.index != broken_high_idx and c > last_high.level:
            kind: MarketStructureKind = "bos_bull" if trend == 1 else "choch_bull"
            if trend == 0:
                kind = "bos_bull"
            trend = 1
            broken_high_idx = last_high.index
            latest_kind = kind
            latest_level = round(last_high.level, 2)
            latest_bar = i
            events.append((i, kind, last_high.index))
        elif last_low is not None and last_low.index != broken_low_idx and c < last_low.level:
            kind = "bos_bear" if trend == -1 else "choch_bear"
            if trend == 0:
                kind = "bos_bear"
            trend = -1
            broken_low_idx = last_low.index
            latest_kind = kind
            latest_level = round(last_low.level, 2)
            latest_bar = i
            events.append((i, kind, last_low.index))

    return latest_kind, latest_level, latest_bar, events


def detect_active_fvgs(
    opens: Sequence[float],
    highs: Sequence[float],
    lows: Sequence[float],
    closes: Sequence[float],
    dates: Sequence[str] | None = None,
) -> tuple[PriceZone | None, PriceZone | None]:
    """Return nearest unmitigated (bullish_fvg, bearish_fvg) around latest close.

    Adapted from ``smc.fvg``: a 3-bar Fair Value Gap at index ``i`` is bullish
    when ``lows[i+1] > highs[i-1]`` on a bullish middle bar, and remains active
    until a later bar fully fills through ``bottom`` (or ``top`` for bearish).
    """
    n = min(len(opens), len(highs), len(lows), len(closes))
    if n < 5:
        return None, None

    latest_price = float(closes[-1])
    bullish_zones: list[PriceZone] = []
    bearish_zones: list[PriceZone] = []

    for i in range(1, n - 1):
        prev_h = float(highs[i - 1])
        prev_l = float(lows[i - 1])
        next_l = float(lows[i + 1])
        next_h = float(highs[i + 1])
        mid_o = float(opens[i])
        mid_c = float(closes[i])

        # Bullish FVG: gap above bar i-1 high and below bar i+1 low
        if mid_c > mid_o and next_l > prev_h:
            bottom, top = prev_h, next_l
            if (top - bottom) / max(mid_c, 1e-6) >= 0.002:
                mitigated = any(float(lows[j]) <= bottom for j in range(i + 2, n))
                if not mitigated and top <= latest_price * 1.03:
                    mid = (bottom + top) * 0.5
                    bullish_zones.append(
                        PriceZone(
                            kind="bullish",
                            bottom=round(bottom, 2),
                            top=round(top, 2),
                            formed_date=_date_at(dates, i),
                            dist_pct=_pct_dist(latest_price, mid),
                        )
                    )

        # Bearish FVG: gap below bar i-1 low and above bar i+1 high
        if mid_c < mid_o and next_h < prev_l:
            bottom, top = next_h, prev_l
            if (top - bottom) / max(mid_c, 1e-6) >= 0.002:
                mitigated = any(float(highs[j]) >= top for j in range(i + 2, n))
                if not mitigated and bottom >= latest_price * 0.97:
                    mid = (bottom + top) * 0.5
                    bearish_zones.append(
                        PriceZone(
                            kind="bearish",
                            bottom=round(bottom, 2),
                            top=round(top, 2),
                            formed_date=_date_at(dates, i),
                            dist_pct=_pct_dist(latest_price, mid),
                        )
                    )

    nearest_bull = min(bullish_zones, key=lambda z: abs(z.dist_pct)) if bullish_zones else None
    nearest_bear = min(bearish_zones, key=lambda z: abs(z.dist_pct)) if bearish_zones else None
    return nearest_bull, nearest_bear


def detect_active_order_blocks(
    opens: Sequence[float],
    highs: Sequence[float],
    lows: Sequence[float],
    closes: Sequence[float],
    volumes: Sequence[float],
    events: Sequence[tuple[int, MarketStructureKind, int]],
    dates: Sequence[str] | None = None,
) -> tuple[PriceZone | None, PriceZone | None]:
    """Return nearest unmitigated (bullish_ob, bearish_ob) from BOS/CHoCH legs.

    Adapted from ``smc.ob``: for each bullish break at ``break_idx``, locates
    the last opposing bearish candle (or lowest-low candle) in the preceding
    leg, computes its 3-bar volume strength ratio, and filters out blocks
    already mitigated by later price action.
    """
    n = min(len(opens), len(highs), len(lows), len(closes))
    if n < 10 or not events:
        return None, None

    latest_price = float(closes[-1])
    recent_vols = volumes[-60:]
    avg_vol = (sum(float(v) for v in recent_vols) / len(recent_vols)) if recent_vols else 0.0
    bull_obs: list[PriceZone] = []
    bear_obs: list[PriceZone] = []

    for break_idx, kind, swing_idx in events:
        leg_start = max(0, swing_idx)
        leg_end = break_idx
        if leg_end <= leg_start + 1:
            continue

        if kind in ("bos_bull", "choch_bull"):
            # Prefer last bearish candle before impulse; fallback to lowest-low bar in leg
            ob_idx = next(
                (
                    j
                    for j in range(leg_end - 1, leg_start - 1, -1)
                    if float(closes[j]) < float(opens[j])
                ),
                min(range(leg_start, leg_end), key=lambda j: float(lows[j])),
            )
            bottom, top = float(lows[ob_idx]), float(highs[ob_idx])
            mitigated = any(float(closes[j]) < bottom for j in range(break_idx + 1, n))
            if not mitigated and top <= latest_price * 1.03:
                vol3 = sum(
                    float(volumes[k]) for k in range(max(0, ob_idx - 2), ob_idx + 1)
                ) if len(volumes) >= n else 0.0
                strength = round(vol3 / (avg_vol * 3.0), 2) if avg_vol > 0 else None
                mid = (bottom + top) * 0.5
                bull_obs.append(
                    PriceZone(
                        kind="bullish",
                        bottom=round(bottom, 2),
                        top=round(top, 2),
                        formed_date=_date_at(dates, ob_idx),
                        dist_pct=_pct_dist(latest_price, mid),
                        strength=strength,
                    )
                )
        elif kind in ("bos_bear", "choch_bear"):
            ob_idx = next(
                (
                    j
                    for j in range(leg_end - 1, leg_start - 1, -1)
                    if float(closes[j]) > float(opens[j])
                ),
                max(range(leg_start, leg_end), key=lambda j: float(highs[j])),
            )
            bottom, top = float(lows[ob_idx]), float(highs[ob_idx])
            mitigated = any(float(closes[j]) > top for j in range(break_idx + 1, n))
            if not mitigated and bottom >= latest_price * 0.97:
                vol3 = sum(
                    float(volumes[k]) for k in range(max(0, ob_idx - 2), ob_idx + 1)
                ) if len(volumes) >= n else 0.0
                strength = round(vol3 / (avg_vol * 3.0), 2) if avg_vol > 0 else None
                mid = (bottom + top) * 0.5
                bear_obs.append(
                    PriceZone(
                        kind="bearish",
                        bottom=round(bottom, 2),
                        top=round(top, 2),
                        formed_date=_date_at(dates, ob_idx),
                        dist_pct=_pct_dist(latest_price, mid),
                        strength=strength,
                    )
                )

    nearest_bull = min(bull_obs, key=lambda z: abs(z.dist_pct)) if bull_obs else None
    nearest_bear = min(bear_obs, key=lambda z: abs(z.dist_pct)) if bear_obs else None
    return nearest_bull, nearest_bear


def compute_volume_profile(
    highs: Sequence[float],
    lows: Sequence[float],
    closes: Sequence[float],
    volumes: Sequence[float],
    lookback: int = 120,
    bins: int = 24,
    value_area_pct: float = 0.70,
) -> VolumeProfileLevels | None:
    """Compute Volume Profile POC, VAH, and VAL (adapted from ``py-market-profile``).

    Distributes each bar's volume proportionally across overlapped price bins,
    then expands outward from the POC bin to cover ``value_area_pct`` (70%) of
    total volume.
    """
    n = min(len(highs), len(lows), len(closes), len(volumes))
    if n < 20 or bins < 4:
        return None

    start = max(0, n - lookback)
    w_highs = [float(x) for x in highs[start:n]]
    w_lows = [float(x) for x in lows[start:n]]
    w_vols = [max(0.0, float(x)) for x in volumes[start:n]]
    total_vol = sum(w_vols)
    if total_vol <= 0:
        return None

    min_p = min(w_lows)
    max_p = max(w_highs)
    span = max_p - min_p
    if span <= 0:
        return None

    step = span / float(bins)
    bucket_vols = [0.0] * bins

    for hi, lo, vol in zip(w_highs, w_lows, w_vols, strict=True):
        if vol <= 0:
            continue
        if hi <= lo:
            idx = min(bins - 1, max(0, int((hi - min_p) / step)))
            bucket_vols[idx] += vol
            continue
        b_lo = max(0, int((lo - min_p) / step))
        b_hi = min(bins - 1, int((hi - min_p) / step))
        bar_span = hi - lo
        for b in range(b_lo, b_hi + 1):
            edge_lo = min_p + b * step
            edge_hi = edge_lo + step
            overlap = max(0.0, min(hi, edge_hi) - max(lo, edge_lo))
            if overlap > 0:
                bucket_vols[b] += vol * (overlap / bar_span)

    poc_idx = max(range(bins), key=lambda b: bucket_vols[b])
    poc_price = round(min_p + (poc_idx + 0.5) * step, 2)

    # Greedy outward expansion from POC until cumulative volume >= 70%
    target_vol = sum(bucket_vols) * value_area_pct
    acc = bucket_vols[poc_idx]
    lo_idx = poc_idx
    hi_idx = poc_idx
    while acc < target_vol and (lo_idx > 0 or hi_idx < bins - 1):
        left_v = bucket_vols[lo_idx - 1] if lo_idx > 0 else -1.0
        right_v = bucket_vols[hi_idx + 1] if hi_idx < bins - 1 else -1.0
        if right_v >= left_v and hi_idx < bins - 1:
            hi_idx += 1
            acc += bucket_vols[hi_idx]
        elif lo_idx > 0:
            lo_idx -= 1
            acc += bucket_vols[lo_idx]
        else:
            break

    val_price = round(min_p + lo_idx * step, 2)
    vah_price = round(min_p + (hi_idx + 1) * step, 2)
    latest = float(closes[-1])

    return VolumeProfileLevels(
        poc=poc_price,
        vah=vah_price,
        val=val_price,
        dist_poc_pct=_pct_dist(latest, poc_price),
        lookback_days=n - start,
    )


def _ema_series(closes: Sequence[float], span: int = 20) -> list[float | None]:
    n = len(closes)
    out: list[float | None] = [None] * n
    if n < span or span <= 0:
        return out
    k = 2.0 / (span + 1.0)
    ema = sum(float(x) for x in closes[:span]) / float(span)
    out[span - 1] = ema
    for i in range(span, n):
        ema = float(closes[i]) * k + ema * (1.0 - k)
        out[i] = ema
    return out


def compute_behavioral_stats(
    opens: Sequence[float],
    highs: Sequence[float],
    lows: Sequence[float],
    closes: Sequence[float],
) -> PriceActionStats:
    """Compute 1Y empirical stock price-action DNA metrics (inspired by ``stolgo`` rules)."""
    n = min(len(opens), len(highs), len(lows), len(closes))
    if n < 30:
        empty = RateStat(rate_pct=None, samples=0)
        return PriceActionStats(
            breakout_5d=empty,
            fakeout_reclaim=empty,
            gap_fill_5d=empty,
            ema20_bounce=empty,
            avg_daily_range_pct=None,
        )

    # 1. 20D high breakout -> 5-day follow-through rate (5-bar cooldown)
    bo_samples = 0
    bo_wins = 0
    last_bo = -10
    for i in range(20, n - 5):
        if i - last_bo < 5:
            continue
        prior_20h = max(float(x) for x in highs[i - 20 : i])
        if float(closes[i]) > prior_20h:
            bo_samples += 1
            last_bo = i
            if float(closes[i + 5]) > prior_20h:
                bo_wins += 1

    # 2. 20D low sweep -> intraday or next-bar reclaim rate (liquidity sweep character)
    fk_samples = 0
    fk_reclaims = 0
    last_fk = -10
    for i in range(20, n - 1):
        if i - last_fk < 5:
            continue
        prior_20l = min(float(x) for x in lows[i - 20 : i])
        if float(lows[i]) < prior_20l:
            fk_samples += 1
            last_fk = i
            if float(closes[i]) >= prior_20l or float(closes[i + 1]) >= prior_20l:
                fk_reclaims += 1

    # 3. Overnight gap (>= 1.5%) -> 5-day gap fill rate
    gap_samples = 0
    gap_fills = 0
    for i in range(1, n - 5):
        prev_c = float(closes[i - 1])
        if prev_c <= 0:
            continue
        gap_pct = (float(opens[i]) - prev_c) / prev_c
        if abs(gap_pct) < 0.015:
            continue
        gap_samples += 1
        filled = (
            any(float(lows[j]) <= prev_c for j in range(i, min(n, i + 6)))
            if gap_pct > 0
            else any(float(highs[j]) >= prev_c for j in range(i, min(n, i + 6)))
        )
        if filled:
            gap_fills += 1

    # 4. Uptrend pullback to EMA20 -> 3-day bounce rate
    ema20_arr = _ema_series(closes, span=20)
    e20_samples = 0
    e20_bounces = 0
    last_e20 = -10
    for i in range(50, n - 3):
        if i - last_e20 < 5:
            continue
        ema_val = ema20_arr[i]
        if ema_val is None or ema_val <= 0:
            continue
        ma50_prev = sum(float(x) for x in closes[i - 50 : i]) / 50.0
        if float(closes[i - 1]) <= ma50_prev:
            continue
        if float(lows[i]) <= ema_val * 1.015 and float(closes[i]) >= ema_val * 0.98:
            e20_samples += 1
            last_e20 = i
            if float(closes[i + 3]) > float(closes[i]):
                e20_bounces += 1

    # 5. 20D average daily range % (ATR% proxy)
    ranges: list[float] = []
    for i in range(max(1, n - 20), n):
        prev_c = float(closes[i - 1])
        if prev_c > 0:
            tr = max(
                float(highs[i]) - float(lows[i]),
                abs(float(highs[i]) - prev_c),
                abs(float(lows[i]) - prev_c),
            )
            ranges.append((tr / prev_c) * 100.0)
    avg_range = round(sum(ranges) / len(ranges), 2) if ranges else None

    def _rate(wins: int, total: int) -> RateStat:
        if total == 0:
            return RateStat(rate_pct=None, samples=0)
        return RateStat(rate_pct=round((wins / total) * 100.0, 1), samples=total)

    return PriceActionStats(
        breakout_5d=_rate(bo_wins, bo_samples),
        fakeout_reclaim=_rate(fk_reclaims, fk_samples),
        gap_fill_5d=_rate(gap_fills, gap_samples),
        ema20_bounce=_rate(e20_bounces, e20_samples),
        avg_daily_range_pct=avg_range,
    )


def _synthesize_dna_tags(stats: PriceActionStats) -> list[str]:
    """Generate up to 4 concise Chinese behavioral tags (only when samples >= 3)."""
    tags: list[str] = []

    if stats.breakout_5d.samples >= 3 and stats.breakout_5d.rate_pct is not None:
        if stats.breakout_5d.rate_pct >= 60.0:
            tags.append("突破顺滑")
        elif stats.breakout_5d.rate_pct <= 35.0:
            tags.append("追高易回落")

    if (
        stats.fakeout_reclaim.samples >= 3
        and stats.fakeout_reclaim.rate_pct is not None
        and stats.fakeout_reclaim.rate_pct >= 55.0
    ):
        tags.append("爱扫低回收")

    if stats.gap_fill_5d.samples >= 3 and stats.gap_fill_5d.rate_pct is not None:
        if stats.gap_fill_5d.rate_pct >= 65.0:
            tags.append("缺口高回补")
        elif stats.gap_fill_5d.rate_pct <= 30.0:
            tags.append("缺口强延续")

    if (
        stats.ema20_bounce.samples >= 3
        and stats.ema20_bounce.rate_pct is not None
        and stats.ema20_bounce.rate_pct >= 60.0
    ):
        tags.append("回踩E20有效")

    if stats.avg_daily_range_pct is not None:
        if stats.avg_daily_range_pct >= 4.5:
            tags.append("高波弹性")
        elif stats.avg_daily_range_pct <= 1.8:
            tags.append("低波稳健")

    return tags[:4]


def _synthesize_active_signals(
    n: int,
    lows: Sequence[float],
    closes: Sequence[float],
    structure: MarketStructureKind,
    last_break_bar: int | None,
    bull_ob: PriceZone | None,
    bull_fvg: PriceZone | None,
    vp: VolumeProfileLevels | None,
) -> list[str]:
    signals: list[str] = []

    if last_break_bar is not None and (n - 1 - last_break_bar) <= 3:
        if structure == "bos_bull":
            signals.append("新出看涨BOS")
        elif structure == "choch_bull":
            signals.append("新出空转多CHoCH")
        elif structure == "choch_bear":
            signals.append("新出多转空CHoCH")

    if bull_ob is not None and abs(bull_ob.dist_pct) <= 2.5:
        signals.append("贴近看涨OB")

    if bull_fvg is not None and abs(bull_fvg.dist_pct) <= 2.0:
        signals.append("贴近看涨FVG")

    if vp is not None and abs(vp.dist_poc_pct) <= 1.5:
        signals.append("贴近筹码峰POC")

    # Latest-bar 20D low sweep & close reclaim
    if n >= 21:
        prior_20l = min(float(x) for x in lows[-21:-1])
        if float(lows[-1]) < prior_20l and float(closes[-1]) >= prior_20l:
            signals.append("破20日低收回")

    return signals


def _effective_swing_length(n: int, swing_length: int) -> int:
    """Scale swing lookback down for short-history / newly listed symbols."""
    if n < 25:
        return min(swing_length, 2)
    if n < 45:
        return min(swing_length, 3)
    return swing_length


def _fallback_directional_structure(
    highs: Sequence[float],
    lows: Sequence[float],
    closes: Sequence[float],
) -> tuple[MarketStructureKind, float | None, int | None]:
    """Detect clean one-way trends that never paused long enough to print a swing pivot."""
    n = min(len(highs), len(lows), len(closes))
    w = min(n, 20)
    if w < 8:
        return "ranging", None, None

    w_highs = [float(x) for x in highs[-w:]]
    w_lows = [float(x) for x in lows[-w:]]
    w_closes = [float(x) for x in closes[-w:]]

    hi = max(w_highs)
    lo = min(w_lows)
    span = hi - lo
    start = w_closes[0]
    latest = w_closes[-1]
    if span <= 0 or start <= 0:
        return "ranging", None, None

    ret_pct = ((latest - start) / start) * 100.0
    pos = (latest - lo) / span
    prior_hi = max(w_highs[:-3])
    prior_lo = min(w_lows[:-3])

    if (latest > prior_hi and pos >= 0.80 and ret_pct >= 6.0) or (
        pos >= 0.85 and ret_pct >= 10.0
    ):
        return "bos_bull", round(prior_hi, 2), n - 1
    if (latest < prior_lo and pos <= 0.20 and ret_pct <= -6.0) or (
        pos <= 0.15 and ret_pct <= -10.0
    ):
        return "bos_bear", round(prior_lo, 2), n - 1
    return "ranging", None, None


def compute_price_action_profile(
    opens: Sequence[float],
    highs: Sequence[float],
    lows: Sequence[float],
    closes: Sequence[float],
    volumes: Sequence[float],
    dates: Sequence[str] | None = None,
    *,
    swing_length: int = 5,
) -> PriceActionProfile:
    """Compute full SMC structure, Volume Profile, and 1Y Price Action DNA."""
    n = min(len(opens), len(highs), len(lows), len(closes))
    if n == 0:
        raise ValueError("OHLC sequences must not be empty")

    eff_swing = _effective_swing_length(n, swing_length)
    swings = detect_swings(highs, lows, swing_length=eff_swing)
    structure, break_level, break_bar, events = detect_bos_choch(
        closes, swings, swing_length=eff_swing
    )
    if structure == "ranging":
        structure, break_level, break_bar = _fallback_directional_structure(highs, lows, closes)
    bull_fvg, bear_fvg = detect_active_fvgs(opens, highs, lows, closes, dates=dates)
    bull_ob, bear_ob = detect_active_order_blocks(
        opens, highs, lows, closes, volumes, events, dates=dates
    )
    vp = compute_volume_profile(highs, lows, closes, volumes)
    stats = compute_behavioral_stats(opens, highs, lows, closes)
    dna_tags = _synthesize_dna_tags(stats)
    active_signals = _synthesize_active_signals(
        n, lows, closes, structure, break_bar, bull_ob, bull_fvg, vp
    )
    h2_l2_signals = detect_daily_h2_l2(opens, highs, lows, closes, dates=dates)
    mtr_signals = detect_daily_mtr(opens, highs, lows, closes, dates=dates)
    occupied_bars = {s.bar_index for s in h2_l2_signals}
    pullback_signals = sorted(
        [*h2_l2_signals, *(s for s in mtr_signals if s.bar_index not in occupied_bars)],
        key=lambda s: s.bar_index,
    )
    if pullback_signals and (n - 1 - pullback_signals[-1].bar_index) <= 3:
        last_pb = pullback_signals[-1]
        sig_name = {
            "h2": "日线H2回踩",
            "l2": "日线L2反抽",
            "mtr_bull": "日线多头MTR反转",
            "mtr_bear": "日线空头MTR反转",
        }.get(last_pb.kind)
        if sig_name:
            active_signals.append(sig_name)

    return PriceActionProfile(
        structure=structure,
        structure_cn=_STRUCTURE_CN[structure],
        last_break_level=break_level,
        last_break_date=_date_at(dates, break_bar) if break_bar is not None else None,
        volume_profile=vp,
        nearest_bullish_ob=bull_ob,
        nearest_bearish_ob=bear_ob,
        nearest_bullish_fvg=bull_fvg,
        nearest_bearish_fvg=bear_fvg,
        stats=stats,
        dna_tags=dna_tags,
        active_signals=active_signals,
        sample_bars=n,
        pullback_signals=pullback_signals,
    )


def summarize_price_action(
    opens: Sequence[float],
    highs: Sequence[float],
    lows: Sequence[float],
    closes: Sequence[float],
    volumes: Sequence[float],
    dates: Sequence[str] | None = None,
) -> PriceActionSummary:
    """Compute a compact Price Action summary for list/screener views."""
    n = min(len(opens), len(highs), len(lows), len(closes))
    if n < 20:
        return summarize_price_action_from_closes(closes)

    pa = compute_price_action_profile(opens, highs, lows, closes, volumes, dates=dates)
    kind, label = structure_badge(pa.structure)
    near_bull_ob = pa.nearest_bullish_ob is not None and abs(pa.nearest_bullish_ob.dist_pct) <= 3.0
    near_bull_fvg = (
        pa.nearest_bullish_fvg is not None and abs(pa.nearest_bullish_fvg.dist_pct) <= 2.5
    )
    bo_rate = (
        pa.stats.breakout_5d.rate_pct
        if pa.stats.breakout_5d.samples >= 3 and pa.stats.breakout_5d.rate_pct is not None
        else None
    )
    return PriceActionSummary(
        structure=pa.structure,
        badge_kind=kind,
        badge_label=label,
        dist_poc_pct=pa.volume_profile.dist_poc_pct if pa.volume_profile is not None else None,
        near_bull_zone=near_bull_ob or near_bull_fvg,
        breakout_5d_rate=bo_rate,
        has_full=True,
    )


def summarize_price_action_from_closes(closes: Sequence[float]) -> PriceActionSummary:
    """Fallback structure-only summary from a 30D close series when daily_bars aren't cached."""
    if len(closes) < 9:
        kind, label = structure_badge("ranging")
        return PriceActionSummary(
            structure="ranging",
            badge_kind=kind,
            badge_label=label,
            has_full=False,
        )
    eff_swing = _effective_swing_length(len(closes), 3)
    swings = detect_swings(closes, closes, swing_length=eff_swing)
    structure, _, _, _ = detect_bos_choch(closes, swings, swing_length=eff_swing)
    if structure == "ranging":
        structure, _, _ = _fallback_directional_structure(closes, closes, closes)
    kind, label = structure_badge(structure)
    return PriceActionSummary(
        structure=structure,
        badge_kind=kind,
        badge_label=label,
        has_full=False,
    )


def detect_daily_h2_l2(
    opens: Sequence[float],
    highs: Sequence[float],
    lows: Sequence[float],
    closes: Sequence[float],
    dates: Sequence[str] | None = None,
) -> list[IntradayBpaSignal]:
    """Detect Brooks H2 / L2 two-legged trend pullbacks on daily bars around EMA20.

    Requires:
    - Clear daily Always-In trend context around EMA20
    - Real pullback depth (>= 0.8 ATR) from the prior swing extreme toward EMA20
    - Two-legged pullback (H1 -> leg 2 -> H2; L1 -> leg 2 -> L2)
    - Real daily trend-bar signal candle (no doji/chop)
    - Fresh swing extreme before counting the next pullback + 10-bar cooldown
    """
    n = min(len(opens), len(highs), len(lows), len(closes))
    if n < 25:
        return []

    t_opens = [float(x) for x in opens[:n]]
    t_highs = [float(x) for x in highs[:n]]
    t_lows = [float(x) for x in lows[:n]]
    t_closes = [float(x) for x in closes[:n]]
    ema20 = _ema_series(t_closes, span=20)

    trs: list[float] = []
    for i in range(n):
        prev_c = t_closes[i - 1] if i > 0 else t_opens[0]
        tr = max(
            t_highs[i] - t_lows[i],
            abs(t_highs[i] - prev_c),
            abs(t_lows[i] - prev_c),
        )
        trs.append(tr)

    def _atr_at(idx: int) -> float:
        lo_i = max(0, idx - 13)
        window = trs[lo_i : idx + 1]
        mean_tr = sum(window) / len(window) if window else 0.0
        return max(mean_tr, t_closes[idx] * 0.005, 1e-4)

    signals: list[IntradayBpaSignal] = []

    bull_pb_active = False
    bull_legs = 0
    bull_pb_peak = float("-inf")
    bull_pb_low = float("inf")
    bull_in_down = False
    bull_wait_new_high: float | None = None
    last_h2_idx = -20

    bear_pb_active = False
    bear_legs = 0
    bear_pb_trough = float("inf")
    bear_pb_high = float("-inf")
    bear_in_up = False
    bear_wait_new_low: float | None = None
    last_l2_idx = -20

    for i in range(21, n):
        e20 = ema20[i]
        if e20 is None:
            continue
        atr = _atr_at(i)
        o, h, lo, c = t_opens[i], t_highs[i], t_lows[i], t_closes[i]
        rng = max(h - lo, 1e-6)
        close_pos = (c - lo) / rng
        body_ratio = abs(c - o) / rng

        if bull_wait_new_high is not None and h > bull_wait_new_high:
            bull_wait_new_high = None
        if bear_wait_new_low is not None and lo < bear_wait_new_low:
            bear_wait_new_low = None

        ctx_start = max(0, i - 8)
        ctx_pairs = [
            (t_closes[j], ema20[j])
            for j in range(ctx_start, i)
            if ema20[j] is not None
        ]
        prev_e20 = ema20[max(0, i - 5)]
        above_cnt = sum(1 for cj, ej in ctx_pairs if ej is not None and cj >= ej)
        below_cnt = sum(1 for cj, ej in ctx_pairs if ej is not None and cj <= ej)
        bull_ctx = (
            len(ctx_pairs) >= 5
            and above_cnt >= max(4, int(len(ctx_pairs) * 0.62))
            and (prev_e20 is None or e20 >= prev_e20 * 0.995)
        )
        bear_ctx = (
            len(ctx_pairs) >= 5
            and below_cnt >= max(4, int(len(ctx_pairs) * 0.62))
            and (prev_e20 is None or e20 <= prev_e20 * 1.005)
        )

        # --- Bullish daily H2 ---
        if not bull_pb_active:
            if bull_ctx and bull_wait_new_high is None and (lo < t_lows[i - 1] or c < o):
                bull_pb_active = True
                bull_legs = 0
                bull_pb_peak = max(t_highs[max(0, i - 10) : i + 1])
                bull_pb_low = lo
                bull_in_down = True
        else:
            if bull_legs == 0 and h > bull_pb_peak:
                bull_pb_peak = h
            bull_pb_low = min(bull_pb_low, lo)
            if c < e20 - 1.5 * atr:
                bull_pb_active = False
                bull_legs = 0
                bull_in_down = False
            elif h > t_highs[i - 1] and bull_in_down:
                bull_legs += 1
                bull_in_down = False
                pb_depth = bull_pb_peak - bull_pb_low
                near_ema = (e20 - 1.2 * atr) <= bull_pb_low <= (e20 + 0.65 * atr)
                real_bull_bar = (
                    c > o
                    and body_ratio >= 0.35
                    and close_pos >= 0.60
                    and rng >= 0.55 * atr
                )
                if (
                    bull_legs == 2
                    and pb_depth >= 0.8 * atr
                    and near_ema
                    and real_bull_bar
                    and (i - last_h2_idx) >= 10
                ):
                    # Tight 2-bar signal stop capped at 2.0 ATR
                    local_low = min(lo, t_lows[i - 1])
                    stop = round(max(local_low, c - 2.0 * atr), 2)
                    if stop >= c:
                        stop = round(c - 0.5 * atr, 2)
                    risk = max(c - stop, atr * 0.5)
                    target = round(c + 2.0 * risk, 2)
                    quality: Literal["strong", "normal"] = (
                        "strong" if (close_pos >= 0.72 and c > e20) else "normal"
                    )
                    signals.append(
                        IntradayBpaSignal(
                            t=_date_at(dates, i) or str(i),
                            bar_index=i,
                            kind="h2",
                            label="H2",
                            direction="bullish",
                            price=round(c, 2),
                            stop_loss=stop,
                            target_2r=target,
                            ema20=round(e20, 2),
                            ref_level=round(e20, 2),
                            quality=quality,
                            summary="日线顺势回踩 EMA20 附近走出双腿二次启动",
                        )
                    )
                    last_h2_idx = i
                    bull_wait_new_high = bull_pb_peak
                    bull_pb_active = False
                    bull_legs = 0
                elif bull_legs >= 3:
                    bull_pb_active = False
                    bull_legs = 0
            elif lo < t_lows[i - 1] or c < o:
                bull_in_down = True
            elif (
                bull_legs == 1
                and c > max(t_highs[max(0, i - 6) : i])
                and c > e20 + 1.3 * atr
            ):
                bull_pb_active = False
                bull_legs = 0
                bull_in_down = False

        # --- Bearish daily L2 ---
        if not bear_pb_active:
            if bear_ctx and bear_wait_new_low is None and (h > t_highs[i - 1] or c > o):
                bear_pb_active = True
                bear_legs = 0
                bear_pb_trough = min(t_lows[max(0, i - 10) : i + 1])
                bear_pb_high = h
                bear_in_up = True
        else:
            if bear_legs == 0 and lo < bear_pb_trough:
                bear_pb_trough = lo
            bear_pb_high = max(bear_pb_high, h)
            if c > e20 + 1.5 * atr:
                bear_pb_active = False
                bear_legs = 0
                bear_in_up = False
            elif lo < t_lows[i - 1] and bear_in_up:
                bear_legs += 1
                bear_in_up = False
                pb_depth = bear_pb_high - bear_pb_trough
                near_ema = (e20 - 0.65 * atr) <= bear_pb_high <= (e20 + 1.2 * atr)
                real_bear_bar = (
                    c < o
                    and body_ratio >= 0.35
                    and close_pos <= 0.40
                    and rng >= 0.55 * atr
                )
                if (
                    bear_legs == 2
                    and pb_depth >= 0.8 * atr
                    and near_ema
                    and real_bear_bar
                    and (i - last_l2_idx) >= 10
                ):
                    # Tight 2-bar signal stop capped at 2.0 ATR
                    local_high = max(h, t_highs[i - 1])
                    stop = round(min(local_high, c + 2.0 * atr), 2)
                    if stop <= c:
                        stop = round(c + 0.5 * atr, 2)
                    risk = max(stop - c, atr * 0.5)
                    target = round(c - 2.0 * risk, 2)
                    quality = "strong" if (close_pos <= 0.28 and c < e20) else "normal"
                    signals.append(
                        IntradayBpaSignal(
                            t=_date_at(dates, i) or str(i),
                            bar_index=i,
                            kind="l2",
                            label="L2",
                            direction="bearish",
                            price=round(c, 2),
                            stop_loss=stop,
                            target_2r=target,
                            ema20=round(e20, 2),
                            ref_level=round(e20, 2),
                            quality=quality,
                            summary="日线空头反抽 EMA20 附近走出双腿二次下破",
                        )
                    )
                    last_l2_idx = i
                    bear_wait_new_low = bear_pb_trough
                    bear_pb_active = False
                    bear_legs = 0
                elif bear_legs >= 3:
                    bear_pb_active = False
                    bear_legs = 0
            elif h > t_highs[i - 1] or c > o:
                bear_in_up = True
            elif (
                bear_legs == 1
                and c < min(t_lows[max(0, i - 6) : i])
                and c < e20 - 1.3 * atr
            ):
                bear_pb_active = False
                bear_legs = 0
                bear_in_up = False

    signals.sort(key=lambda s: s.bar_index)
    return signals


def detect_daily_mtr(
    opens: Sequence[float],
    highs: Sequence[float],
    lows: Sequence[float],
    closes: Sequence[float],
    dates: Sequence[str] | None = None,
) -> list[IntradayBpaSignal]:
    """Detect Brooks Major Trend Reversal (HL/LL bull MTR & LH/HH bear MTR) on daily bars.

    Three-step structure:
    1. Prior swing extreme clearly on the wrong side of EMA20
    2. Counter-trend break across EMA20 (>= 1.2 ATR amplitude)
    3. Second test of the extreme (HL/LL for bull, LH/HH for bear) + strong confirmation bar
    """
    n = len(closes)
    if n < 35:
        return []

    t_opens = [float(x) for x in opens]
    t_highs = [float(x) for x in highs]
    t_lows = [float(x) for x in lows]
    t_closes = [float(x) for x in closes]
    ema20 = _ema_series(t_closes, 20)

    trs = [t_highs[0] - t_lows[0]]
    for i in range(1, n):
        trs.append(
            max(
                t_highs[i] - t_lows[i],
                abs(t_highs[i] - t_closes[i - 1]),
                abs(t_lows[i] - t_closes[i - 1]),
            )
        )

    def _atr_at(idx: int) -> float:
        lo_i = max(0, idx - 13)
        vals = trs[lo_i : idx + 1]
        return max(sum(vals) / max(1, len(vals)), t_closes[idx] * 0.005)

    signals: list[IntradayBpaSignal] = []
    last_bull_idx = -20
    last_bear_idx = -20

    for i in range(28, n):
        e20 = ema20[i]
        if e20 is None:
            continue
        atr = _atr_at(i)
        o, h, lo, c = t_opens[i], t_highs[i], t_lows[i], t_closes[i]
        rng = max(h - lo, 1e-6)
        body_ratio = abs(c - o) / rng
        close_pos = (c - lo) / rng

        # --- Bullish MTR (HL / LL bottom reversal) ---
        if (
            (i - last_bull_idx) >= 15
            and c > o
            and body_ratio >= 0.40
            and close_pos >= 0.62
            and rng >= 0.65 * atr
            and h > t_highs[i - 1]
            and c >= e20 - 0.25 * atr
        ):
            win_start = max(20, i - 26)
            win_end = i - 5
            if win_end > win_start:
                low1_idx = min(range(win_start, win_end), key=lambda k: t_lows[k])
                e_low1 = ema20[low1_idx]
                low1 = t_lows[low1_idx]
                if e_low1 is not None and low1 < e_low1 - 0.5 * atr:
                    # Step 2: rally leg breaking EMA20
                    mid_range = range(low1_idx + 1, i - 1)
                    if mid_range:
                        mid_high_idx = max(mid_range, key=lambda k: t_highs[k])
                        mid_high = t_highs[mid_high_idx]
                        e_mid = ema20[mid_high_idx]
                        broke_ema = any(
                            ema20[k] is not None
                            and (t_closes[k] >= ema20[k] or t_highs[k] >= ema20[k] + 0.25 * atr)
                            for k in range(low1_idx + 1, mid_high_idx + 1)
                        )
                        if (
                            broke_ema
                            and e_mid is not None
                            and (mid_high - low1) >= 1.2 * atr
                            and mid_high_idx < i - 1
                        ):
                            # Step 3: second test (HL or LL) pulling back near/below EMA20
                            test_range = range(mid_high_idx + 1, i + 1)
                            low2_idx = min(test_range, key=lambda k: t_lows[k])
                            low2 = t_lows[low2_idx]
                            e_low2 = ema20[low2_idx] or e20
                            is_hl = low2 > low1 and low2 <= low1 + 0.72 * (mid_high - low1)
                            is_ll = (low1 - 0.9 * atr) <= low2 <= low1
                            if (is_hl or is_ll) and low2 <= e_low2 + 0.35 * atr:
                                local_low = min(lo, t_lows[i - 1])
                                stop = round(max(local_low, c - 2.0 * atr), 2)
                                if stop >= c:
                                    stop = round(c - 0.5 * atr, 2)
                                risk = max(c - stop, atr * 0.5)
                                target = round(c + 2.0 * risk, 2)
                                sub = "HL 抬高底" if is_hl else "LL 假破底"
                                quality: Literal["strong", "normal"] = (
                                    "strong" if (c > e20 and close_pos >= 0.72) else "normal"
                                )
                                signals.append(
                                    IntradayBpaSignal(
                                        t=_date_at(dates, i) or str(i),
                                        bar_index=i,
                                        kind="mtr_bull",
                                        label="MTR",
                                        direction="bullish",
                                        price=round(c, 2),
                                        stop_loss=stop,
                                        target_2r=target,
                                        ema20=round(e20, 2),
                                        ref_level=round(low1, 2),
                                        quality=quality,
                                        summary=f"日线多头主要趋势反转（{sub}，破均线后二次测底放量确认）",
                                    )
                                )
                                last_bull_idx = i

        # --- Bearish MTR (LH / HH top reversal) ---
        if (
            (i - last_bear_idx) >= 15
            and c < o
            and body_ratio >= 0.40
            and close_pos <= 0.38
            and rng >= 0.65 * atr
            and lo < t_lows[i - 1]
            and c <= e20 + 0.25 * atr
        ):
            win_start = max(20, i - 26)
            win_end = i - 5
            if win_end > win_start:
                high1_idx = max(range(win_start, win_end), key=lambda k: t_highs[k])
                e_high1 = ema20[high1_idx]
                high1 = t_highs[high1_idx]
                if e_high1 is not None and high1 > e_high1 + 0.5 * atr:
                    mid_range = range(high1_idx + 1, i - 1)
                    if mid_range:
                        mid_low_idx = min(mid_range, key=lambda k: t_lows[k])
                        mid_low = t_lows[mid_low_idx]
                        e_mid = ema20[mid_low_idx]
                        broke_ema = any(
                            ema20[k] is not None
                            and (t_closes[k] <= ema20[k] or t_lows[k] <= ema20[k] - 0.25 * atr)
                            for k in range(high1_idx + 1, mid_low_idx + 1)
                        )
                        if (
                            broke_ema
                            and e_mid is not None
                            and (high1 - mid_low) >= 1.2 * atr
                            and mid_low_idx < i - 1
                        ):
                            test_range = range(mid_low_idx + 1, i + 1)
                            high2_idx = max(test_range, key=lambda k: t_highs[k])
                            high2 = t_highs[high2_idx]
                            e_high2 = ema20[high2_idx] or e20
                            is_lh = high2 < high1 and high2 >= high1 - 0.72 * (high1 - mid_low)
                            is_hh = high1 <= high2 <= (high1 + 0.9 * atr)
                            if (is_lh or is_hh) and high2 >= e_high2 - 0.35 * atr:
                                local_high = max(h, t_highs[i - 1])
                                stop = round(min(local_high, c + 2.0 * atr), 2)
                                if stop <= c:
                                    stop = round(c + 0.5 * atr, 2)
                                risk = max(stop - c, atr * 0.5)
                                target = round(c - 2.0 * risk, 2)
                                sub = "LH 降低顶" if is_lh else "HH 假破顶"
                                quality = (
                                    "strong" if (c < e20 and close_pos <= 0.28) else "normal"
                                )
                                signals.append(
                                    IntradayBpaSignal(
                                        t=_date_at(dates, i) or str(i),
                                        bar_index=i,
                                        kind="mtr_bear",
                                        label="MTR",
                                        direction="bearish",
                                        price=round(c, 2),
                                        stop_loss=stop,
                                        target_2r=target,
                                        ema20=round(e20, 2),
                                        ref_level=round(high1, 2),
                                        quality=quality,
                                        summary=f"日线空头主要趋势反转（{sub}，跌破均线后二次测顶确认）",
                                    )
                                )
                                last_bear_idx = i

    signals.sort(key=lambda s: s.bar_index)
    return signals


def detect_intraday_bpa(
    timestamps: Sequence[str],
    opens: Sequence[float],
    highs: Sequence[float],
    lows: Sequence[float],
    closes: Sequence[float],
    warmup_closes: Sequence[float] = (),
) -> tuple[list[float | None], list[IntradayBpaSignal]]:
    """Detect Opening Reversal (OR多 / OR空) and warmed-up EMA20 on 5m session bars.

    Returns ``(ema20_series, signals)`` where ``ema20_series`` is warmed up
    using ``warmup_closes`` from the previous trading session so bar 0
    (09:30 ET) already has a continuous 5m EMA20.
    """
    n = min(len(timestamps), len(opens), len(highs), len(lows), len(closes))
    if n == 0:
        return [], []

    w_closes = [float(x) for x in warmup_closes]
    t_opens = [float(x) for x in opens[:n]]
    t_highs = [float(x) for x in highs[:n]]
    t_lows = [float(x) for x in lows[:n]]
    t_closes = [float(x) for x in closes[:n]]

    # 1. Warmed-up 5m EMA20 aligned 1:1 with today's session bars
    full_ema = _ema_series([*w_closes, *t_closes], span=20)
    ema20: list[float | None] = [
        round(v, 4) if v is not None else None for v in full_ema[len(w_closes) :]
    ]

    if n < 5:
        return ema20, []

    # 2. Rolling ATR(14) with early-session mean-range fallback
    trs: list[float] = []
    for i in range(n):
        prev_c = t_closes[i - 1] if i > 0 else (w_closes[-1] if w_closes else t_opens[0])
        tr = max(
            t_highs[i] - t_lows[i],
            abs(t_highs[i] - prev_c),
            abs(t_lows[i] - prev_c),
        )
        trs.append(tr)

    def _atr_at(idx: int) -> float:
        lo_i = max(0, idx - 13)
        window = trs[lo_i : idx + 1]
        mean_tr = sum(window) / len(window) if window else 0.0
        return max(mean_tr, t_closes[idx] * 0.001, 1e-4)

    signals: list[IntradayBpaSignal] = []

    # 3. Opening Reversal (OR多 / OR空) in first 90m (bars 3..17)
    has_or_bull = False
    has_or_bear = False
    open_0 = t_opens[0]

    for i in range(3, min(n, 18)):
        atr = _atr_at(i)
        o, h, lo, c = t_opens[i], t_highs[i], t_lows[i], t_closes[i]
        rng = max(h - lo, 1e-6)
        close_pos = (c - lo) / rng
        body_ratio = abs(c - o) / rng
        lower_wick = (min(o, c) - lo) / rng
        upper_wick = (h - max(o, c)) / rng

        if not has_or_bull:
            sess_low = min(t_lows[: i + 1])
            prior_high = max(t_highs[:i])
            had_drop = (open_0 - sess_low) >= 0.7 * atr or (prior_high - sess_low) >= 1.3 * atr
            near_low = min(lo, t_lows[i - 1]) <= sess_low + 0.15 * atr
            bull_bar = (
                c > o
                and close_pos >= 0.60
                and (body_ratio >= 0.35 or lower_wick >= 0.40)
                and c > t_closes[i - 1]
            )
            if had_drop and near_low and bull_bar:
                stop = round(sess_low, 2)
                risk = max(c - stop, atr * 0.5)
                target = round(c + 2.0 * risk, 2)
                quality: Literal["strong", "normal"] = (
                    "strong" if (c > t_highs[i - 1] and close_pos >= 0.72) else "normal"
                )
                e20_i = ema20[i]
                signals.append(
                    IntradayBpaSignal(
                        t=timestamps[i],
                        bar_index=i,
                        kind="or_bull",
                        label="OR多",
                        direction="bullish",
                        price=round(c, 2),
                        stop_loss=stop,
                        target_2r=target,
                        ema20=round(e20_i, 2) if e20_i is not None else None,
                        ref_level=stop,
                        quality=quality,
                        summary="开盘急杀后在首波低点强势反转收回",
                    )
                )
                has_or_bull = True
                continue

        if not has_or_bear:
            sess_high = max(t_highs[: i + 1])
            prior_low = min(t_lows[:i])
            had_rally = (sess_high - open_0) >= 0.7 * atr or (sess_high - prior_low) >= 1.3 * atr
            near_high = max(h, t_highs[i - 1]) >= sess_high - 0.15 * atr
            bear_bar = (
                c < o
                and close_pos <= 0.40
                and (body_ratio >= 0.35 or upper_wick >= 0.40)
                and c < t_closes[i - 1]
            )
            if had_rally and near_high and bear_bar:
                stop = round(sess_high, 2)
                risk = max(stop - c, atr * 0.5)
                target = round(c - 2.0 * risk, 2)
                quality = "strong" if (c < t_lows[i - 1] and close_pos <= 0.28) else "normal"
                e20_i = ema20[i]
                signals.append(
                    IntradayBpaSignal(
                        t=timestamps[i],
                        bar_index=i,
                        kind="or_bear",
                        label="OR空",
                        direction="bearish",
                        price=round(c, 2),
                        stop_loss=stop,
                        target_2r=target,
                        ema20=round(e20_i, 2) if e20_i is not None else None,
                        ref_level=stop,
                        quality=quality,
                        summary="开盘冲高后在首波高点遇阻强阴反转",
                    )
                )
                has_or_bear = True

    signals.sort(key=lambda s: s.bar_index)
    return ema20, signals
