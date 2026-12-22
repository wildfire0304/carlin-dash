import type { IntradayBpaSignal, StockBar, VolumeProfile } from "@/features/stock-detail/api";

export type StructureKind = "bos_bull" | "choch_bull" | "bos_bear" | "choch_bear" | "ranging";
export type ZoneStatus = "active" | "testing" | "mitigated";
export type ZoneType = "ob" | "fvg";

export interface ReplayZone {
  id: string;
  zoneType: ZoneType;
  kind: "bullish" | "bearish";
  bottom: number;
  top: number;
  formedIndex: number;
  formedDate: string;
  distPct: number;
  strength: number | null;
  status: ZoneStatus;
  touchCount: number;
  mitigatedIndex: number | null;
  mitigatedDate: string | null;
}

export interface ReplayBosEvent {
  barIndex: number;
  kind: StructureKind;
  swingIndex: number;
  level: number;
}

export interface ReplaySnapshot {
  structure: StructureKind;
  structureCn: string;
  lastBreakLevel: number | null;
  lastBreakDate: string | null;
  volumeProfile: VolumeProfile | null;
  /** Nearest active/testing OB & FVG (up to 4) */
  activeZones: ReplayZone[];
  /** Recently mitigated OB & FVG (up to 3, for replay invalidation visibility) */
  mitigatedZones: ReplayZone[];
  /** Causal BPA signals (H2/L2 on daily, OR on intraday) up to cutoffIndex */
  bpaSignals: IntradayBpaSignal[];
  events: ReplayBosEvent[];
}

const STRUCTURE_CN: Record<StructureKind, string> = {
  bos_bull: "多头延续 (BOS)",
  choch_bull: "空转多 (CHoCH)",
  bos_bear: "空头延续 (BOS)",
  choch_bear: "多转空 (CHoCH)",
  ranging: "震荡整理",
};

interface SwingPoint {
  index: number;
  kind: "high" | "low";
  level: number;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function pctDist(price: number, ref: number): number {
  if (ref <= 0) return 0;
  return round2(((price - ref) / ref) * 100);
}

function computeEma(closes: number[], span: number): (number | null)[] {
  const out: (number | null)[] = new Array(closes.length).fill(null);
  if (closes.length < span) return out;
  let sum = 0;
  for (let i = 0; i < span; i += 1) sum += closes[i];
  let ema = sum / span;
  out[span - 1] = ema;
  const k = 2 / (span + 1);
  for (let i = span; i < closes.length; i += 1) {
    ema = closes[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

/**
 * Strictly causal swing detection: a pivot at `i` is only confirmed once
 * `n - 1 >= i + swingLength`, preventing any lookahead bias during Bar Replay.
 */
function detectSwingsCausal(bars: StockBar[], swingLength: number): SwingPoint[] {
  const n = bars.length;
  if (n < swingLength * 2 + 1 || swingLength <= 0) return [];

  const raw: SwingPoint[] = [];
  for (let i = swingLength; i < n - swingLength; i += 1) {
    const hiVal = bars[i].h;
    const loVal = bars[i].l;

    let maxWin = -Infinity;
    let maxLeft = -Infinity;
    let minWin = Infinity;
    let minLeft = Infinity;

    for (let j = i - swingLength; j <= i + swingLength; j += 1) {
      if (bars[j].h > maxWin) maxWin = bars[j].h;
      if (bars[j].l < minWin) minWin = bars[j].l;
      if (j < i) {
        if (bars[j].h > maxLeft) maxLeft = bars[j].h;
        if (bars[j].l < minLeft) minLeft = bars[j].l;
      }
    }

    const isHigh = hiVal === maxWin && hiVal > maxLeft;
    const isLow = loVal === minWin && loVal < minLeft;

    if (isHigh && !isLow) {
      raw.push({ index: i, kind: "high", level: hiVal });
    } else if (isLow && !isHigh) {
      raw.push({ index: i, kind: "low", level: loVal });
    }
  }

  // Enforce strict high/low alternation
  const alt: SwingPoint[] = [];
  for (const sp of raw) {
    if (alt.length === 0 || alt[alt.length - 1].kind !== sp.kind) {
      alt.push(sp);
    } else if (
      (sp.kind === "high" && sp.level >= alt[alt.length - 1].level) ||
      (sp.kind === "low" && sp.level <= alt[alt.length - 1].level)
    ) {
      alt[alt.length - 1] = sp;
    }
  }
  return alt;
}

function detectBosChochCausal(
  bars: StockBar[],
  swings: SwingPoint[],
  swingLength: number,
): {
  latestKind: StructureKind;
  latestLevel: number | null;
  latestBar: number | null;
  events: ReplayBosEvent[];
} {
  if (bars.length === 0 || swings.length < 2) {
    return { latestKind: "ranging", latestLevel: null, latestBar: null, events: [] };
  }

  // Map each swing to the bar index when it actually becomes confirmed (i + swingLength)
  const confirmedAt = new Map<number, SwingPoint[]>();
  for (const sp of swings) {
    const confirmIdx = sp.index + swingLength;
    const list = confirmedAt.get(confirmIdx);
    if (list) list.push(sp);
    else confirmedAt.set(confirmIdx, [sp]);
  }

  let trend = 0;
  let lastHigh: SwingPoint | null = null;
  let lastLow: SwingPoint | null = null;
  let brokenHighIdx: number | null = null;
  let brokenLowIdx: number | null = null;

  const events: ReplayBosEvent[] = [];
  let latestKind: StructureKind = "ranging";
  let latestLevel: number | null = null;
  let latestBar: number | null = null;

  for (let i = 0; i < bars.length; i += 1) {
    const newlyConfirmed = confirmedAt.get(i);
    if (newlyConfirmed) {
      for (const sp of newlyConfirmed) {
        if (sp.kind === "high") lastHigh = sp;
        else lastLow = sp;
      }
    }

    const c = bars[i].c;
    if (lastHigh && lastHigh.index !== brokenHighIdx && c > lastHigh.level) {
      const kind: StructureKind = trend === 1 || trend === 0 ? "bos_bull" : "choch_bull";
      trend = 1;
      brokenHighIdx = lastHigh.index;
      latestKind = kind;
      latestLevel = round2(lastHigh.level);
      latestBar = i;
      events.push({ barIndex: i, kind, swingIndex: lastHigh.index, level: round2(lastHigh.level) });
    } else if (lastLow && lastLow.index !== brokenLowIdx && c < lastLow.level) {
      const kind: StructureKind = trend === -1 || trend === 0 ? "bos_bear" : "choch_bear";
      trend = -1;
      brokenLowIdx = lastLow.index;
      latestKind = kind;
      latestLevel = round2(lastLow.level);
      latestBar = i;
      events.push({ barIndex: i, kind, swingIndex: lastLow.index, level: round2(lastLow.level) });
    }
  }

  return { latestKind, latestLevel, latestBar, events };
}

function detectZonesLifecycle(
  bars: StockBar[],
  events: ReplayBosEvent[],
): { activeZones: ReplayZone[]; mitigatedZones: ReplayZone[] } {
  const n = bars.length;
  if (n < 5) return { activeZones: [], mitigatedZones: [] };

  const latestPrice = bars[n - 1].c;
  const recentVols = bars.slice(Math.max(0, n - 60)).map((b) => b.v);
  const avgVol = recentVols.length > 0 ? recentVols.reduce((a, b) => a + b, 0) / recentVols.length : 0;

  const bullFvgs: ReplayZone[] = [];
  const bearFvgs: ReplayZone[] = [];
  const mitigated: ReplayZone[] = [];

  // 1. Fair Value Gaps (3-bar imbalance)
  for (let i = 1; i < n - 1; i += 1) {
    const prev = bars[i - 1];
    const mid = bars[i];
    const next = bars[i + 1];

    if (mid.c > mid.o && next.l > prev.h) {
      const bottom = prev.h;
      const top = next.l;
      if ((top - bottom) / Math.max(mid.c, 1e-6) >= 0.002) {
        let mitigatedIndex: number | null = null;
        let touchCount = 0;
        for (let j = i + 2; j < n; j += 1) {
          if (bars[j].l <= top && bars[j].h >= bottom) touchCount += 1;
          if (bars[j].l <= bottom) {
            mitigatedIndex = j;
            break;
          }
        }
        const midPrice = (bottom + top) * 0.5;
        const lastBar = bars[n - 1];
        const isTesting = mitigatedIndex === null && lastBar.l <= top && lastBar.h >= bottom;
        const zone: ReplayZone = {
          id: `fvg-bull-${i}`,
          zoneType: "fvg",
          kind: "bullish",
          bottom: round2(bottom),
          top: round2(top),
          formedIndex: i,
          formedDate: mid.t,
          distPct: pctDist(latestPrice, midPrice),
          strength: null,
          status: mitigatedIndex !== null ? "mitigated" : isTesting ? "testing" : "active",
          touchCount,
          mitigatedIndex,
          mitigatedDate: mitigatedIndex !== null ? bars[mitigatedIndex].t : null,
        };
        if (mitigatedIndex !== null) {
          mitigated.push(zone);
        } else if (top <= latestPrice * 1.05) {
          bullFvgs.push(zone);
        }
      }
    }

    if (mid.c < mid.o && next.h < prev.l) {
      const bottom = next.h;
      const top = prev.l;
      if ((top - bottom) / Math.max(mid.c, 1e-6) >= 0.002) {
        let mitigatedIndex: number | null = null;
        let touchCount = 0;
        for (let j = i + 2; j < n; j += 1) {
          if (bars[j].h >= bottom && bars[j].l <= top) touchCount += 1;
          if (bars[j].h >= top) {
            mitigatedIndex = j;
            break;
          }
        }
        const midPrice = (bottom + top) * 0.5;
        const lastBar = bars[n - 1];
        const isTesting = mitigatedIndex === null && lastBar.h >= bottom && lastBar.l <= top;
        const zone: ReplayZone = {
          id: `fvg-bear-${i}`,
          zoneType: "fvg",
          kind: "bearish",
          bottom: round2(bottom),
          top: round2(top),
          formedIndex: i,
          formedDate: mid.t,
          distPct: pctDist(latestPrice, midPrice),
          strength: null,
          status: mitigatedIndex !== null ? "mitigated" : isTesting ? "testing" : "active",
          touchCount,
          mitigatedIndex,
          mitigatedDate: mitigatedIndex !== null ? bars[mitigatedIndex].t : null,
        };
        if (mitigatedIndex !== null) {
          mitigated.push(zone);
        } else if (bottom >= latestPrice * 0.95) {
          bearFvgs.push(zone);
        }
      }
    }
  }

  // 2. Order Blocks from BOS/CHoCH legs
  const bullObs: ReplayZone[] = [];
  const bearObs: ReplayZone[] = [];
  const seenOb = new Set<string>();

  for (const ev of events) {
    const legStart = Math.max(0, ev.swingIndex);
    const legEnd = ev.barIndex;
    if (legEnd <= legStart + 1) continue;

    const isBull = ev.kind === "bos_bull" || ev.kind === "choch_bull";
    let obIdx = -1;
    if (isBull) {
      for (let j = legEnd - 1; j >= legStart; j -= 1) {
        if (bars[j].c < bars[j].o) {
          obIdx = j;
          break;
        }
      }
      if (obIdx < 0) {
        obIdx = legStart;
        for (let j = legStart + 1; j < legEnd; j += 1) {
          if (bars[j].l < bars[obIdx].l) obIdx = j;
        }
      }
    } else {
      for (let j = legEnd - 1; j >= legStart; j -= 1) {
        if (bars[j].c > bars[j].o) {
          obIdx = j;
          break;
        }
      }
      if (obIdx < 0) {
        obIdx = legStart;
        for (let j = legStart + 1; j < legEnd; j += 1) {
          if (bars[j].h > bars[obIdx].h) obIdx = j;
        }
      }
    }

    const dedupeKey = `${isBull ? "b" : "s"}-${obIdx}`;
    if (seenOb.has(dedupeKey)) continue;
    seenOb.add(dedupeKey);

    const bottom = bars[obIdx].l;
    const top = bars[obIdx].h;
    let mitigatedIndex: number | null = null;
    let touchCount = 0;
    for (let j = ev.barIndex + 1; j < n; j += 1) {
      if (bars[j].l <= top && bars[j].h >= bottom) touchCount += 1;
      if (isBull ? bars[j].c < bottom : bars[j].c > top) {
        mitigatedIndex = j;
        break;
      }
    }

    let vol3 = 0;
    for (let k = Math.max(0, obIdx - 2); k <= obIdx; k += 1) vol3 += bars[k].v;
    const strength = avgVol > 0 ? round2(vol3 / (avgVol * 3)) : null;
    const midPrice = (bottom + top) * 0.5;
    const lastBar = bars[n - 1];
    const isTesting = mitigatedIndex === null && lastBar.l <= top && lastBar.h >= bottom;

    const zone: ReplayZone = {
      id: `ob-${isBull ? "bull" : "bear"}-${obIdx}`,
      zoneType: "ob",
      kind: isBull ? "bullish" : "bearish",
      bottom: round2(bottom),
      top: round2(top),
      formedIndex: obIdx,
      formedDate: bars[obIdx].t,
      distPct: pctDist(latestPrice, midPrice),
      strength,
      status: mitigatedIndex !== null ? "mitigated" : isTesting ? "testing" : "active",
      touchCount,
      mitigatedIndex,
      mitigatedDate: mitigatedIndex !== null ? bars[mitigatedIndex].t : null,
    };

    if (mitigatedIndex !== null) {
      mitigated.push(zone);
    } else if (isBull && top <= latestPrice * 1.05) {
      bullObs.push(zone);
    } else if (!isBull && bottom >= latestPrice * 0.95) {
      bearObs.push(zone);
    }
  }

  const pickNearest = (arr: ReplayZone[]): ReplayZone | null => {
    if (arr.length === 0) return null;
    return arr.reduce((best, cur) => (Math.abs(cur.distPct) < Math.abs(best.distPct) ? cur : best));
  };

  const activeZones = [
    pickNearest(bearObs),
    pickNearest(bullObs),
    pickNearest(bearFvgs),
    pickNearest(bullFvgs),
  ].filter((z): z is ReplayZone => z !== null);

  // Keep up to 3 most recently mitigated zones (preferring OB then recent FVG)
  const mitigatedZones = mitigated
    .sort((a, b) => (b.mitigatedIndex ?? 0) - (a.mitigatedIndex ?? 0))
    .slice(0, 3);

  return { activeZones, mitigatedZones };
}

function computeVolumeProfileCausal(
  bars: StockBar[],
  lookback = 120,
  bins = 24,
): VolumeProfile | null {
  const n = bars.length;
  if (n < 15) return null;
  const start = Math.max(0, n - lookback);
  let minP = Infinity;
  let maxP = -Infinity;
  let totalVol = 0;
  for (let i = start; i < n; i += 1) {
    if (bars[i].l < minP) minP = bars[i].l;
    if (bars[i].h > maxP) maxP = bars[i].h;
    totalVol += Math.max(0, bars[i].v);
  }
  const span = maxP - minP;
  if (totalVol <= 0 || span <= 0) return null;

  const step = span / bins;
  const buckets = new Array<number>(bins).fill(0);

  for (let i = start; i < n; i += 1) {
    const { h, l, v } = bars[i];
    if (v <= 0) continue;
    if (h <= l) {
      const idx = Math.min(bins - 1, Math.max(0, Math.floor((h - minP) / step)));
      buckets[idx] += v;
      continue;
    }
    const bLo = Math.max(0, Math.floor((l - minP) / step));
    const bHi = Math.min(bins - 1, Math.floor((h - minP) / step));
    const barSpan = h - l;
    for (let b = bLo; b <= bHi; b += 1) {
      const eLo = minP + b * step;
      const eHi = eLo + step;
      const overlap = Math.max(0, Math.min(h, eHi) - Math.max(l, eLo));
      if (overlap > 0) buckets[b] += v * (overlap / barSpan);
    }
  }

  let pocIdx = 0;
  for (let b = 1; b < bins; b += 1) {
    if (buckets[b] > buckets[pocIdx]) pocIdx = b;
  }
  const poc = round2(minP + (pocIdx + 0.5) * step);
  const target = totalVol * 0.7;
  let acc = buckets[pocIdx];
  let loIdx = pocIdx;
  let hiIdx = pocIdx;
  while (acc < target && (loIdx > 0 || hiIdx < bins - 1)) {
    const up = hiIdx + 1 < bins ? buckets[hiIdx + 1] : -1;
    const dn = loIdx - 1 >= 0 ? buckets[loIdx - 1] : -1;
    if (up >= dn && hiIdx + 1 < bins) {
      hiIdx += 1;
      acc += buckets[hiIdx];
    } else if (loIdx - 1 >= 0) {
      loIdx -= 1;
      acc += buckets[loIdx];
    } else {
      break;
    }
  }
  const val = round2(minP + loIdx * step);
  const vah = round2(minP + (hiIdx + 1) * step);
  const latest = bars[n - 1].c;

  return {
    poc,
    vah,
    val,
    dist_poc_pct: pctDist(latest, poc),
    lookback_days: n - start,
  };
}

/** Lightweight causal H2/L2 pullback detector for daily replay mode. */
function detectDailyH2L2Causal(bars: StockBar[]): IntradayBpaSignal[] {
  const n = bars.length;
  if (n < 28) return [];
  const closes = bars.map((b) => b.c);
  const ema20 = computeEma(closes, 20);
  const signals: IntradayBpaSignal[] = [];
  const atrAt = (idx: number) => {
    const start = Math.max(1, idx - 13);
    let sum = 0;
    let cnt = 0;
    for (let k = start; k <= idx; k += 1) {
      const tr = Math.max(
        bars[k].h - bars[k].l,
        Math.abs(bars[k].h - bars[k - 1].c),
        Math.abs(bars[k].l - bars[k - 1].c),
      );
      sum += tr;
      cnt += 1;
    }
    return cnt > 0 ? Math.max(sum / cnt, bars[idx].c * 0.005) : bars[idx].c * 0.02;
  };

  let lastSignalIdx = -10;
  for (let i = 24; i < n; i += 1) {
    if (i - lastSignalIdx < 8) continue;
    const eNow = ema20[i];
    const ePrev = ema20[i - 5];
    if (eNow === null || ePrev === null) continue;

    const bar = bars[i];
    const prev = bars[i - 1];
    const range = Math.max(bar.h - bar.l, bar.c * 0.002);
    const atr = atrAt(i);

    // Bullish H2: rising EMA20, pullback touched near EMA20 within 5 bars, strong bull close breaking prior high
    if (eNow > ePrev * 1.002 && bar.c > bar.o && bar.c > prev.h) {
      let touchedEma = false;
      for (let k = i - 4; k <= i; k += 1) {
        const ek = ema20[k];
        if (ek !== null && bars[k].l <= ek * 1.02 && bars[k].c >= ek * 0.96) {
          touchedEma = true;
        }
      }
      if (touchedEma && bar.c - bar.o >= range * 0.45) {
        const entry = round2(bar.c);
        const localLow = Math.min(bar.l, prev.l);
        let stop = round2(Math.max(localLow, entry - 2.0 * atr));
        if (stop >= entry) stop = round2(entry - 0.5 * atr);
        const risk = Math.max(entry - stop, atr * 0.5);
        signals.push({
          t: bar.t,
          bar_index: i,
          kind: "h2",
          label: "H2",
          direction: "bullish",
          price: entry,
          stop_loss: stop,
          target_2r: round2(entry + risk * 2),
          ema20: round2(eNow),
          ref_level: round2(prev.h),
          quality: bar.v > bars[i - 1].v * 1.15 ? "strong" : "normal",
          summary: "上升趋势回踩 EMA20 后的二次上破信号",
        });
        lastSignalIdx = i;
      }
    } else if (eNow < ePrev * 0.998 && bar.c < bar.o && bar.c < prev.l) {
      // Bearish L2: falling EMA20, bounce touched near EMA20, strong bear close breaking prior low
      let touchedEma = false;
      for (let k = i - 4; k <= i; k += 1) {
        const ek = ema20[k];
        if (ek !== null && bars[k].h >= ek * 0.98 && bars[k].c <= ek * 1.04) {
          touchedEma = true;
        }
      }
      if (touchedEma && bar.o - bar.c >= range * 0.45) {
        const entry = round2(bar.c);
        const localHigh = Math.max(bar.h, prev.h);
        let stop = round2(Math.min(localHigh, entry + 2.0 * atr));
        if (stop <= entry) stop = round2(entry + 0.5 * atr);
        const risk = Math.max(stop - entry, atr * 0.5);
        signals.push({
          t: bar.t,
          bar_index: i,
          kind: "l2",
          label: "L2",
          direction: "bearish",
          price: entry,
          stop_loss: stop,
          target_2r: round2(entry - risk * 2),
          ema20: round2(eNow),
          ref_level: round2(prev.l),
          quality: bar.v > bars[i - 1].v * 1.15 ? "strong" : "normal",
          summary: "下降趋势反抽 EMA20 后的二次下破信号",
        });
        lastSignalIdx = i;
      }
    }
  }
  return signals;
}

/** Causal daily Major Trend Reversal (HL/LL bull MTR & LH/HH bear MTR) for replay mode. */
function detectDailyMtrCausal(bars: StockBar[]): IntradayBpaSignal[] {
  const n = bars.length;
  if (n < 35) return [];
  const closes = bars.map((b) => b.c);
  const ema20 = computeEma(closes, 20);
  const atrAt = (idx: number) => {
    const start = Math.max(1, idx - 13);
    let sum = 0;
    let cnt = 0;
    for (let k = start; k <= idx; k += 1) {
      const tr = Math.max(
        bars[k].h - bars[k].l,
        Math.abs(bars[k].h - bars[k - 1].c),
        Math.abs(bars[k].l - bars[k - 1].c),
      );
      sum += tr;
      cnt += 1;
    }
    return cnt > 0 ? Math.max(sum / cnt, bars[idx].c * 0.005) : bars[idx].c * 0.02;
  };

  const signals: IntradayBpaSignal[] = [];
  let lastBullIdx = -20;
  let lastBearIdx = -20;

  for (let i = 28; i < n; i += 1) {
    const e20 = ema20[i];
    if (e20 === null) continue;
    const atr = atrAt(i);
    const bar = bars[i];
    const prev = bars[i - 1];
    const rng = Math.max(bar.h - bar.l, 1e-6);
    const bodyRatio = Math.abs(bar.c - bar.o) / rng;
    const closePos = (bar.c - bar.l) / rng;

    if (
      i - lastBullIdx >= 15 &&
      bar.c > bar.o &&
      bodyRatio >= 0.4 &&
      closePos >= 0.62 &&
      rng >= 0.65 * atr &&
      bar.h > prev.h &&
      bar.c >= e20 - 0.25 * atr
    ) {
      const winStart = Math.max(20, i - 26);
      const winEnd = i - 5;
      if (winEnd > winStart) {
        let low1Idx = winStart;
        for (let k = winStart + 1; k < winEnd; k += 1) {
          if (bars[k].l < bars[low1Idx].l) low1Idx = k;
        }
        const eLow1 = ema20[low1Idx];
        const low1 = bars[low1Idx].l;
        if (eLow1 !== null && low1 < eLow1 - 0.5 * atr && low1Idx + 1 < i - 1) {
          let midHighIdx = low1Idx + 1;
          for (let k = low1Idx + 2; k < i - 1; k += 1) {
            if (bars[k].h > bars[midHighIdx].h) midHighIdx = k;
          }
          const midHigh = bars[midHighIdx].h;
          let brokeEma = false;
          for (let k = low1Idx + 1; k <= midHighIdx; k += 1) {
            const ek = ema20[k];
            if (ek !== null && (bars[k].c >= ek || bars[k].h >= ek + 0.25 * atr)) {
              brokeEma = true;
              break;
            }
          }
          if (brokeEma && midHigh - low1 >= 1.2 * atr && midHighIdx < i - 1) {
            let low2Idx = midHighIdx + 1;
            for (let k = midHighIdx + 2; k <= i; k += 1) {
              if (bars[k].l < bars[low2Idx].l) low2Idx = k;
            }
            const low2 = bars[low2Idx].l;
            const eLow2 = ema20[low2Idx] ?? e20;
            const isHl = low2 > low1 && low2 <= low1 + 0.72 * (midHigh - low1);
            const isLl = low2 >= low1 - 0.9 * atr && low2 <= low1;
            if ((isHl || isLl) && low2 <= eLow2 + 0.35 * atr) {
              const entry = round2(bar.c);
              const localLow = Math.min(bar.l, prev.l);
              let stop = round2(Math.max(localLow, entry - 2.0 * atr));
              if (stop >= entry) stop = round2(entry - 0.5 * atr);
              const risk = Math.max(entry - stop, atr * 0.5);
              signals.push({
                t: bar.t,
                bar_index: i,
                kind: "mtr_bull",
                label: "MTR",
                direction: "bullish",
                price: entry,
                stop_loss: stop,
                target_2r: round2(entry + risk * 2),
                ema20: round2(e20),
                ref_level: round2(low1),
                quality: bar.c > e20 && closePos >= 0.72 ? "strong" : "normal",
                summary: `日线多头主要趋势反转（${isHl ? "HL 抬高底" : "LL 假破底"}，破均线后二次测底放量确认）`,
              });
              lastBullIdx = i;
            }
          }
        }
      }
    }

    if (
      i - lastBearIdx >= 15 &&
      bar.c < bar.o &&
      bodyRatio >= 0.4 &&
      closePos <= 0.38 &&
      rng >= 0.65 * atr &&
      bar.l < prev.l &&
      bar.c <= e20 + 0.25 * atr
    ) {
      const winStart = Math.max(20, i - 26);
      const winEnd = i - 5;
      if (winEnd > winStart) {
        let high1Idx = winStart;
        for (let k = winStart + 1; k < winEnd; k += 1) {
          if (bars[k].h > bars[high1Idx].h) high1Idx = k;
        }
        const eHigh1 = ema20[high1Idx];
        const high1 = bars[high1Idx].h;
        if (eHigh1 !== null && high1 > eHigh1 + 0.5 * atr && high1Idx + 1 < i - 1) {
          let midLowIdx = high1Idx + 1;
          for (let k = high1Idx + 2; k < i - 1; k += 1) {
            if (bars[k].l < bars[midLowIdx].l) midLowIdx = k;
          }
          const midLow = bars[midLowIdx].l;
          let brokeEma = false;
          for (let k = high1Idx + 1; k <= midLowIdx; k += 1) {
            const ek = ema20[k];
            if (ek !== null && (bars[k].c <= ek || bars[k].l <= ek - 0.25 * atr)) {
              brokeEma = true;
              break;
            }
          }
          if (brokeEma && high1 - midLow >= 1.2 * atr && midLowIdx < i - 1) {
            let high2Idx = midLowIdx + 1;
            for (let k = midLowIdx + 2; k <= i; k += 1) {
              if (bars[k].h > bars[high2Idx].h) high2Idx = k;
            }
            const high2 = bars[high2Idx].h;
            const eHigh2 = ema20[high2Idx] ?? e20;
            const isLh = high2 < high1 && high2 >= high1 - 0.72 * (high1 - midLow);
            const isHh = high2 >= high1 && high2 <= high1 + 0.9 * atr;
            if ((isLh || isHh) && high2 >= eHigh2 - 0.35 * atr) {
              const entry = round2(bar.c);
              const localHigh = Math.max(bar.h, prev.h);
              let stop = round2(Math.min(localHigh, entry + 2.0 * atr));
              if (stop <= entry) stop = round2(entry + 0.5 * atr);
              const risk = Math.max(stop - entry, atr * 0.5);
              signals.push({
                t: bar.t,
                bar_index: i,
                kind: "mtr_bear",
                label: "MTR",
                direction: "bearish",
                price: entry,
                stop_loss: stop,
                target_2r: round2(entry - risk * 2),
                ema20: round2(e20),
                ref_level: round2(high1),
                quality: bar.c < e20 && closePos <= 0.28 ? "strong" : "normal",
                summary: `日线空头主要趋势反转（${isLh ? "LH 降低顶" : "HH 假破顶"}，跌破均线后二次测顶确认）`,
              });
              lastBearIdx = i;
            }
          }
        }
      }
    }
  }
  return signals;
}

/**
 * Strictly causal intraday PA detector (Al Brooks style):
 * 1. Opening Reversal (OR多 / OR空) in the opening 90m (mirrors backend `detect_intraday_bpa`).
 * 2. Trend pullback H2 / L2 entries around EMA20 on 1m / 5m bars.
 */
export function detectIntradayPaCausal(
  bars: StockBar[],
  warmedEma20?: (number | null)[],
): IntradayBpaSignal[] {
  const n = bars.length;
  if (n < 5) return [];

  const closes = bars.map((b) => b.c);
  const ema20 =
    warmedEma20 && warmedEma20.length >= n
      ? warmedEma20.slice(0, n)
      : computeEma(closes, 20);

  const trs: number[] = new Array(n);
  for (let i = 0; i < n; i += 1) {
    const prevC = i > 0 ? bars[i - 1].c : bars[0].o;
    trs[i] = Math.max(
      bars[i].h - bars[i].l,
      Math.abs(bars[i].h - prevC),
      Math.abs(bars[i].l - prevC),
    );
  }
  const atrAt = (idx: number): number => {
    const lo = Math.max(0, idx - 13);
    let sum = 0;
    for (let k = lo; k <= idx; k += 1) sum += trs[k];
    const mean = sum / (idx - lo + 1);
    return Math.max(mean, bars[idx].c * 0.001, 1e-4);
  };

  const signals: IntradayBpaSignal[] = [];

  // 1. Opening Reversal (OR多 / OR空) in early session bars 3..17
  let hasOrBull = false;
  let hasOrBear = false;
  const open0 = bars[0].o;

  for (let i = 3; i < Math.min(n, 18); i += 1) {
    const atr = atrAt(i);
    const { o, h, l, c } = bars[i];
    const rng = Math.max(h - l, 1e-6);
    const closePos = (c - l) / rng;
    const bodyRatio = Math.abs(c - o) / rng;
    const lowerWick = (Math.min(o, c) - l) / rng;
    const upperWick = (h - Math.max(o, c)) / rng;

    if (!hasOrBull) {
      let sessLow = Infinity;
      let priorHigh = -Infinity;
      for (let k = 0; k <= i; k += 1) {
        if (bars[k].l < sessLow) sessLow = bars[k].l;
        if (k < i && bars[k].h > priorHigh) priorHigh = bars[k].h;
      }
      const hadDrop = open0 - sessLow >= 0.7 * atr || priorHigh - sessLow >= 1.3 * atr;
      const nearLow = Math.min(l, bars[i - 1].l) <= sessLow + 0.15 * atr;
      const bullBar =
        c > o &&
        closePos >= 0.6 &&
        (bodyRatio >= 0.35 || lowerWick >= 0.4) &&
        c > bars[i - 1].c;
      if (hadDrop && nearLow && bullBar) {
        const stop = round2(sessLow);
        const risk = Math.max(c - stop, atr * 0.5);
        const e20 = ema20[i];
        signals.push({
          t: bars[i].t,
          bar_index: i,
          kind: "or_bull",
          label: "OR多",
          direction: "bullish",
          price: round2(c),
          stop_loss: stop,
          target_2r: round2(c + 2 * risk),
          ema20: e20 !== null ? round2(e20) : null,
          ref_level: stop,
          quality: c > bars[i - 1].h && closePos >= 0.72 ? "strong" : "normal",
          summary: "开盘急杀后在首波低点强势反转收回",
        });
        hasOrBull = true;
        continue;
      }
    }

    if (!hasOrBear) {
      let sessHigh = -Infinity;
      let priorLow = Infinity;
      for (let k = 0; k <= i; k += 1) {
        if (bars[k].h > sessHigh) sessHigh = bars[k].h;
        if (k < i && bars[k].l < priorLow) priorLow = bars[k].l;
      }
      const hadRally = sessHigh - open0 >= 0.7 * atr || sessHigh - priorLow >= 1.3 * atr;
      const nearHigh = Math.max(h, bars[i - 1].h) >= sessHigh - 0.15 * atr;
      const bearBar =
        c < o &&
        closePos <= 0.4 &&
        (bodyRatio >= 0.35 || upperWick >= 0.4) &&
        c < bars[i - 1].c;
      if (hadRally && nearHigh && bearBar) {
        const stop = round2(sessHigh);
        const risk = Math.max(stop - c, atr * 0.5);
        const e20 = ema20[i];
        signals.push({
          t: bars[i].t,
          bar_index: i,
          kind: "or_bear",
          label: "OR空",
          direction: "bearish",
          price: round2(c),
          stop_loss: stop,
          target_2r: round2(c - 2 * risk),
          ema20: e20 !== null ? round2(e20) : null,
          ref_level: stop,
          quality: c < bars[i - 1].l && closePos <= 0.28 ? "strong" : "normal",
          summary: "开盘冲高后在首波高点遇阻强阴反转",
        });
        hasOrBear = true;
      }
    }
  }

  // 2. Intraday H2 / L2 EMA20 trend pullback signals (strictly filtered against flat TTR / barbwire chop)
  let lastPbIdx = -20;
  for (let i = 14; i < n; i += 1) {
    if (i - lastPbIdx < 18) continue;
    const eNow = ema20[i];
    const ePrev8 = ema20[Math.max(0, i - 8)];
    if (eNow === null || ePrev8 === null) continue;

    const atr = atrAt(i);
    const bar = bars[i];
    const prev = bars[i - 1];
    const rng = Math.max(bar.h - bar.l, 1e-6);
    const closePos = (bar.c - bar.l) / rng;

    // Anti-chop / Tight Trading Range (TTR) gate over last 10 bars
    let winHi = -Infinity;
    let winLo = Infinity;
    let aboveEma = 0;
    let belowEma = 0;
    const winStart = Math.max(0, i - 9);
    for (let k = winStart; k <= i; k += 1) {
      if (bars[k].h > winHi) winHi = bars[k].h;
      if (bars[k].l < winLo) winLo = bars[k].l;
      const ek = ema20[k];
      if (ek !== null) {
        if (bars[k].c >= ek) aboveEma += 1;
        if (bars[k].c <= ek) belowEma += 1;
      }
    }
    const ttrSpan = winHi - winLo;
    if (ttrSpan < atr * 2.2 || ttrSpan / Math.max(bar.c, 1e-6) < 0.004) continue;
    // Require a meaningful signal bar (skip tiny micro-bars / dojis)
    if (rng < atr * 0.85) continue;

    if (
      aboveEma >= 7 &&
      eNow > ePrev8 + atr * 0.55 &&
      bar.c > bar.o &&
      bar.c > eNow &&
      bar.c > prev.h &&
      closePos >= 0.68 &&
      bar.c - bar.o >= rng * 0.5
    ) {
      let touchedEma = false;
      let pbLow = Infinity;
      let priorPeak = -Infinity;
      for (let k = Math.max(0, i - 12); k < i - 1; k += 1) {
        if (bars[k].h > priorPeak) priorPeak = bars[k].h;
      }
      for (let k = Math.max(0, i - 5); k <= i; k += 1) {
        if (bars[k].l < pbLow) pbLow = bars[k].l;
        const ek = ema20[k];
        if (ek !== null && bars[k].l <= ek + atr * 0.35 && bars[k].c >= ek - atr * 0.7) {
          touchedEma = true;
        }
      }
      const pbDepth = priorPeak - pbLow;
      if (
        touchedEma &&
        pbDepth >= atr * 1.2 &&
        pbDepth / Math.max(bar.c, 1e-6) >= 0.0025
      ) {
        const entry = round2(bar.h);
        const localLow = Math.min(bar.l, prev.l) - atr * 0.1;
        let stop = round2(Math.max(localLow, entry - 2.0 * atr));
        if (stop >= entry) stop = round2(entry - 0.5 * atr);
        const risk = Math.max(entry - stop, atr * 0.5);
        // Skip micro-noise setups whose 1R risk is < 0.45% of price
        if (entry > 0 && risk / entry >= 0.0045) {
          signals.push({
            t: bar.t,
            bar_index: i,
            kind: "h2",
            label: "H2",
            direction: "bullish",
            price: entry,
            stop_loss: stop,
            target_2r: round2(entry + risk * 2),
            ema20: round2(eNow),
            ref_level: round2(prev.h),
            quality: bar.c >= bar.h - rng * 0.2 ? "strong" : "normal",
            summary: "日内多头趋势回踩 EMA20 后的顺势二次上破 (H2)",
          });
          lastPbIdx = i;
        }
      }
    } else if (
      belowEma >= 7 &&
      eNow < ePrev8 - atr * 0.55 &&
      bar.c < bar.o &&
      bar.c < eNow &&
      bar.c < prev.l &&
      closePos <= 0.32 &&
      bar.o - bar.c >= rng * 0.5
    ) {
      let touchedEma = false;
      let pbHigh = -Infinity;
      let priorTrough = Infinity;
      for (let k = Math.max(0, i - 12); k < i - 1; k += 1) {
        if (bars[k].l < priorTrough) priorTrough = bars[k].l;
      }
      for (let k = Math.max(0, i - 5); k <= i; k += 1) {
        if (bars[k].h > pbHigh) pbHigh = bars[k].h;
        const ek = ema20[k];
        if (ek !== null && bars[k].h >= ek - atr * 0.35 && bars[k].c <= ek + atr * 0.7) {
          touchedEma = true;
        }
      }
      const pbDepth = pbHigh - priorTrough;
      if (
        touchedEma &&
        pbDepth >= atr * 1.2 &&
        pbDepth / Math.max(bar.c, 1e-6) >= 0.0025
      ) {
        const entry = round2(bar.l);
        const localHigh = Math.max(bar.h, prev.h) + atr * 0.1;
        let stop = round2(Math.min(localHigh, entry + 2.0 * atr));
        if (stop <= entry) stop = round2(entry + 0.5 * atr);
        const risk = Math.max(stop - entry, atr * 0.5);
        // Skip micro-noise setups whose 1R risk is < 0.45% of price
        if (entry > 0 && risk / entry >= 0.0045) {
          signals.push({
            t: bar.t,
            bar_index: i,
            kind: "l2",
            label: "L2",
            direction: "bearish",
            price: entry,
            stop_loss: stop,
            target_2r: round2(entry - risk * 2),
            ema20: round2(eNow),
            ref_level: round2(prev.l),
            quality: bar.c <= bar.l + rng * 0.2 ? "strong" : "normal",
            summary: "日内空头趋势反抽 EMA20 后的顺势二次下破 (L2)",
          });
          lastPbIdx = i;
        }
      }
    }
  }

  signals.sort((a, b) => a.bar_index - b.bar_index);
  return signals;
}

/**
 * Compute a complete, strictly causal price-action snapshot up to `cutoffIndex` (inclusive).
 * - Daily replay: full ICT (OB/FVG lifecycle, BOS/CHoCH, POC) + daily H2/L2.
 * - Intraday replay: primary intraday PA (OR + H2/L2); daily HTF ICT is kept as quiet reference.
 */
export function computeReplaySnapshot(
  allBars: StockBar[],
  cutoffIndex: number,
  isIntraday: boolean,
  warmedEma20?: (number | null)[],
): ReplaySnapshot {
  const safeEnd = Math.max(1, Math.min(allBars.length, cutoffIndex + 1));
  const slice = allBars.slice(0, safeEnd);

  if (isIntraday) {
    const bpaSignals = detectIntradayPaCausal(slice, warmedEma20);
    const swingLen = slice.length >= 40 ? 4 : 2;
    const swings = detectSwingsCausal(slice, swingLen);
    const { latestKind, latestLevel, latestBar, events } = detectBosChochCausal(
      slice,
      swings,
      swingLen,
    );
    return {
      structure: latestKind,
      structureCn: STRUCTURE_CN[latestKind],
      lastBreakLevel: latestLevel,
      lastBreakDate: latestBar !== null && slice[latestBar] ? slice[latestBar].t : null,
      volumeProfile: null,
      activeZones: [],
      mitigatedZones: [],
      bpaSignals,
      events,
    };
  }

  const swingLen = slice.length >= 60 ? 5 : slice.length >= 25 ? 3 : 2;
  const swings = detectSwingsCausal(slice, swingLen);
  const { latestKind, latestLevel, latestBar, events } = detectBosChochCausal(
    slice,
    swings,
    swingLen,
  );
  const { activeZones, mitigatedZones } = detectZonesLifecycle(slice, events);
  const volumeProfile = computeVolumeProfileCausal(slice, 120, 24);
  const h2L2 = detectDailyH2L2Causal(slice);
  const occupied = new Set(h2L2.map((s) => s.bar_index));
  const mtr = detectDailyMtrCausal(slice).filter((s) => !occupied.has(s.bar_index));
  const bpaSignals = [...h2L2, ...mtr].sort((a, b) => a.bar_index - b.bar_index);

  return {
    structure: latestKind,
    structureCn: STRUCTURE_CN[latestKind],
    lastBreakLevel: latestLevel,
    lastBreakDate: latestBar !== null && slice[latestBar] ? slice[latestBar].t : null,
    volumeProfile,
    activeZones,
    mitigatedZones,
    bpaSignals,
    events,
  };
}
