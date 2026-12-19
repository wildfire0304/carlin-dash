"""Unit tests for pure-Python Price Action & Behavioral DNA analyzer."""

import itertools

from carlin_dash.domain.price_action import (
    compute_behavioral_stats,
    compute_price_action_profile,
    compute_volume_profile,
    detect_active_fvgs,
    detect_active_order_blocks,
    detect_bos_choch,
    detect_daily_h2_l2,
    detect_intraday_bpa,
    detect_swings,
    structure_badge,
    summarize_price_action,
    summarize_price_action_from_closes,
)


def _dates(n: int) -> list[str]:
    return [f"2026-{(i // 28) + 1:02d}-{(i % 28) + 1:02d}" for i in range(n)]


def test_detect_swings_alternates_high_and_low() -> None:
    # Wave with clear peak at index 5 and trough at index 11
    highs = [10, 11, 12, 13, 14, 20, 15, 14, 13, 12, 11, 9, 11, 12, 13, 14, 15]
    lows = [9, 10, 11, 12, 13, 18, 14, 13, 12, 11, 10, 5, 10, 11, 12, 13, 14]
    swings = detect_swings(highs, lows, swing_length=3)

    assert len(swings) >= 2
    assert swings[0].kind == "high" and swings[0].index == 5
    assert swings[1].kind == "low" and swings[1].index == 11
    for a, b in itertools.pairwise(swings):
        assert a.kind != b.kind


def test_bos_and_choch_transitions() -> None:
    # Build two waves: uptrend BOS, then breakdown CHoCH
    prices = [
        10, 11, 12, 15, 13, 11, 10,  # high @3 (15), low @6 (10)
        12, 14, 16, 18, 16, 14, 13,  # BOS bull; high @10 (18), low @13 (13)
        15, 17, 19, 17, 14, 11, 10,  # BOS bull, then breaks 13 -> CHoCH bear
    ]
    highs = [p + 0.5 for p in prices]
    lows = [p - 0.5 for p in prices]
    swings = detect_swings(highs, lows, swing_length=2)
    kind, level, bar_idx, events = detect_bos_choch(prices, swings)

    assert len(events) >= 2
    assert kind == "choch_bear"
    assert level is not None
    assert bar_idx is not None


def test_detect_active_bullish_fvg_and_mitigation() -> None:
    # Bullish FVG at index 2: high[1]=10.0, low[3]=11.5 (gap 10.0..11.5), latest=12.0
    opens = [9.0, 9.5, 10.2, 11.6, 11.8, 11.9]
    highs = [9.8, 10.0, 11.8, 12.1, 12.2, 12.3]
    lows = [8.8, 9.2, 10.1, 11.5, 11.6, 11.7]
    closes = [9.5, 9.8, 11.6, 11.9, 12.0, 12.1]

    bull, bear = detect_active_fvgs(opens, highs, lows, closes, dates=_dates(len(opens)))
    assert bull is not None
    assert bull.bottom == 10.0
    assert bull.top == 11.5
    assert bear is None

    # Mitigate by dropping low below bottom=10.0
    opens_m = [*opens, 11.5]
    highs_m = [*highs, 11.6]
    lows_m = [*lows, 9.8]
    closes_m = [*closes, 10.5]
    bull_m, _ = detect_active_fvgs(opens_m, highs_m, lows_m, closes_m)
    assert bull_m is None


def test_detect_active_bullish_order_block() -> None:
    opens = [10, 11, 12, 15, 13, 12, 11, 12.5, 11.5, 13, 16, 17, 17.5]
    closes = [11, 12, 15, 13, 12, 11, 12, 11.5, 13.0, 16, 17, 17.5, 18.0]
    highs = [max(o, c) + 0.5 for o, c in zip(opens, closes, strict=True)]
    lows = [min(o, c) - 0.5 for o, c in zip(opens, closes, strict=True)]
    vols = [1000.0] * len(opens)
    vols[7] = 5000.0  # bearish candle right before impulse

    swings = detect_swings(highs, lows, swing_length=2)
    _, _, _, events = detect_bos_choch(closes, swings)
    bull_ob, _ = detect_active_order_blocks(
        opens, highs, lows, closes, vols, events, dates=_dates(len(opens))
    )

    assert bull_ob is not None
    assert bull_ob.kind == "bullish"
    assert bull_ob.bottom < bull_ob.top
    assert bull_ob.strength is not None and bull_ob.strength > 1.0


def test_volume_profile_poc_and_value_area() -> None:
    # Concentrate heavy volume around price 100..102
    n = 60
    highs = [95.0 + (i % 15) for i in range(n)]
    lows = [h - 2.0 for h in highs]
    closes = [h - 1.0 for h in highs]
    vols = [5000.0 if 100.0 <= c <= 102.0 else 500.0 for c in closes]

    vp = compute_volume_profile(highs, lows, closes, vols, lookback=60, bins=20)
    assert vp is not None
    assert 99.0 <= vp.poc <= 103.5
    assert vp.val <= vp.poc <= vp.vah
    assert vp.lookback_days == 60


def test_behavioral_stats_gap_fill_and_breakout() -> None:
    # Construct 80 bars with steady uptrend (breakouts follow through) and 4 gap-ups that fill
    opens: list[float] = []
    highs: list[float] = []
    lows: list[float] = []
    closes: list[float] = []
    price = 100.0
    for i in range(80):
        if i in (25, 35, 45, 55):
            # +2% gap up that dips back to fill prev close intraday
            o = price * 1.02
            lo = price * 0.995
            hi = o * 1.01
            c = o * 1.005
        else:
            o = price
            c = price * 1.006
            hi = c * 1.004
            lo = o * 0.996
        opens.append(round(o, 2))
        highs.append(round(hi, 2))
        lows.append(round(lo, 2))
        closes.append(round(c, 2))
        price = c

    stats = compute_behavioral_stats(opens, highs, lows, closes)
    assert stats.breakout_5d.samples >= 3
    assert stats.breakout_5d.rate_pct == 100.0
    assert stats.gap_fill_5d.samples == 4
    assert stats.gap_fill_5d.rate_pct == 100.0
    assert stats.avg_daily_range_pct is not None and stats.avg_daily_range_pct > 0


def test_compute_price_action_profile_end_to_end() -> None:
    opens = [100.0 + i * 0.6 for i in range(90)]
    closes = [o + 0.5 for o in opens]
    highs = [c + 0.2 for c in closes]
    lows = [o - 0.3 for o in opens]
    vols = [1_000_000.0] * 90

    profile = compute_price_action_profile(opens, highs, lows, closes, vols, dates=_dates(90))
    assert profile.sample_bars == 90
    assert profile.volume_profile is not None
    assert profile.stats.breakout_5d.samples >= 1
    assert isinstance(profile.dna_tags, list)
    assert isinstance(profile.active_signals, list)


def test_structure_badge_and_summaries() -> None:
    assert structure_badge("bos_bull") == ("strong_trend", "BOS多")
    assert structure_badge("choch_bull") == ("pullback_buy", "CHoCH多")
    assert structure_badge("bos_bear") == ("bear_trend", "BOS空")
    assert structure_badge("choch_bear") == ("overextended", "CHoCH空")
    assert structure_badge("ranging") == ("neutral", "震荡")

    opens = [100.0 + i * 0.6 for i in range(60)]
    closes = [o + 0.5 for o in opens]
    highs = [c + 0.2 for c in closes]
    lows = [o - 0.3 for o in opens]
    vols = [1_000_000.0] * 60

    full = summarize_price_action(opens, highs, lows, closes, vols)
    assert full.has_full is True
    assert full.dist_poc_pct is not None
    assert full.badge_label in {"BOS多", "CHoCH多", "BOS空", "CHoCH空", "震荡"}

    fallback = summarize_price_action_from_closes(closes[:30])
    assert fallback.has_full is False
    assert fallback.dist_poc_pct is None
    assert fallback.badge_label in {"BOS多", "CHoCH多", "BOS空", "CHoCH空", "震荡"}

    short_fb = summarize_price_action_from_closes([100.0, 101.0, 102.0])
    assert short_fb.structure == "ranging"
    assert short_fb.badge_label == "震荡"


def test_short_history_and_monotonic_uptrend_not_ranging() -> None:
    # 21-bar newly listed rocket (like ANT): brief dip then steady one-way rally
    closes = [
        100, 95, 92, 85, 80, 90, 105, 112, 114, 120,
        124, 118, 117, 119, 121, 122, 125, 130, 133, 137, 155,
    ]
    opens = [c - 1.5 for c in closes]
    highs = [c + 2.0 for c in closes]
    lows = [c - 2.5 for c in closes]
    vols = [2_000_000.0] * len(closes)

    profile = compute_price_action_profile(opens, highs, lows, closes, vols, dates=_dates(21))
    assert profile.structure == "bos_bull"
    summary = summarize_price_action(opens, highs, lows, closes, vols)
    assert summary.badge_label == "BOS多"

    # Flat sideways chop should still be classified as ranging
    chop = [100.0 + (1.5 if i % 2 == 0 else -1.5) for i in range(25)]
    chop_summary = summarize_price_action_from_closes(chop)
    assert chop_summary.structure == "ranging"
    assert chop_summary.badge_label == "震荡"


def test_intraday_bpa_opening_reversal_with_warmed_ema20() -> None:
    # 25 prior-day warmup bars around 100 -> bar 0 already has warmed-up EMA20
    warmup = [100.0] * 25
    ohlc = [
        # (o, h, l, c)
        (100.0, 100.2, 99.0, 99.1),   # 0
        (99.1, 99.2, 98.2, 98.3),     # 1
        (98.3, 98.4, 97.4, 97.5),     # 2
        (97.5, 97.7, 96.7, 96.9),     # 3
        (96.9, 97.1, 96.4, 96.6),     # 4 session low 96.4
        (96.7, 98.6, 96.5, 98.4),     # 5 strong bullish OR reversal
        (98.4, 99.6, 98.3, 99.5),     # 6
        (99.5, 100.5, 99.4, 100.4),   # 7
    ]
    timestamps = [f"2026-12-18T09:{30 + i * 5:02d}:00-05:00" for i in range(len(ohlc))]

    ema20, signals = detect_intraday_bpa(
        timestamps,
        [x[0] for x in ohlc],
        [x[1] for x in ohlc],
        [x[2] for x in ohlc],
        [x[3] for x in ohlc],
        warmup_closes=warmup,
    )

    assert len(ema20) == len(ohlc)
    assert ema20[0] is not None
    assert [s.kind for s in signals] == ["or_bull"]
    assert signals[0].bar_index == 5
    assert signals[0].stop_loss == 96.4
    assert signals[0].target_2r > signals[0].price


def test_daily_h2_l2_detects_clean_pullback_and_filters_chop() -> None:
    # 26-bar daily uptrend followed by a textbook two-legged pullback to EMA20
    ohlc: list[tuple[float, float, float, float]] = []
    price = 100.0
    for _ in range(26):
        o = price
        c = price + 0.9
        ohlc.append((round(o, 2), round(c + 0.3, 2), round(o - 0.3, 2), round(c, 2)))
        price = c
    # Peak ~123.7; EMA20 around ~115. Pull back in 2 legs toward EMA20 then trigger H2
    ohlc.extend(
        [
            (123.4, 123.6, 121.0, 121.2),  # 26 pullback starts
            (121.2, 121.4, 118.5, 118.8),  # 27 leg 1 down
            (118.8, 121.8, 118.6, 121.2),  # 28 H1 bounce (high > prev high)
            (121.2, 121.3, 117.6, 117.8),  # 29 leg 2 down toward EMA20
            (117.8, 118.2, 116.2, 116.8),  # 30 tests near EMA20
            (116.9, 120.2, 116.7, 119.9),  # 31 H2 trigger (strong bull bar)
        ]
    )
    dates = _dates(len(ohlc))
    signals = detect_daily_h2_l2(
        [x[0] for x in ohlc],
        [x[1] for x in ohlc],
        [x[2] for x in ohlc],
        [x[3] for x in ohlc],
        dates=dates,
    )
    assert [s.kind for s in signals] == ["h2"]
    assert signals[0].bar_index == 31
    assert signals[0].t == dates[31]
    assert signals[0].target_2r > signals[0].price

    # Sideways daily doji chop should emit 0 H2/L2 signals
    chop: list[tuple[float, float, float, float]] = []
    for i in range(45):
        base = 100.0 + (0.2 if i % 2 == 0 else -0.2)
        o = base
        c = base + (0.05 if i % 2 == 0 else -0.05)
        chop.append((o, max(o, c) + 0.3, min(o, c) - 0.3, c))
    chop_sigs = detect_daily_h2_l2(
        [x[0] for x in chop],
        [x[1] for x in chop],
        [x[2] for x in chop],
        [x[3] for x in chop],
        dates=_dates(len(chop)),
    )
    assert chop_sigs == []
