import {
  type IntradayBpaSignal,
  type StockBar,
  type StockPriceAction,
  useStockDailyBars,
  useStockIntraday,
} from "@/features/stock-detail/api";
import { formatTimestampInTz } from "@/shared/lib/format";
import { useUrlParam } from "@/shared/lib/urlState";
import { useChartDrawingsStore } from "@/shared/stores/chartDrawings";
import { type TimezoneMode, usePreferencesStore } from "@/shared/stores/preferences";
import { Skeleton } from "@/shared/ui";
import { Layers } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";

const EMPTY_MAS: string[] = [];

/**
 * Hand-rolled SVG candlestick chart.
 *
 * Why not `lightweight-charts`: it renders to canvas, which means text stops
 * being crisp on non-Retina displays and the 红涨绿跌 / 绿涨红跌 switch needs a
 * full chart re-init. The design system's stated preference (see
 * docs/04-ui-design-system.md §3) is native rendering with instant theme
 * switching — the same reasoning that made the treemap pure DOM. This chart is
 * ~4KB of layout math and inherits every design token directly.
 */

const RANGES = [
  { key: "1m", label: "当日 1m", count: 100 },
  { key: "1D", label: "当日 5m", count: Number.POSITIVE_INFINITY },
  { key: "3M", label: "3M", count: 64 },
  { key: "6M", label: "6M", count: 127 },
  { key: "1Y", label: "1Y", count: Number.POSITIVE_INFINITY },
] as const;

type RangeKey = (typeof RANGES)[number]["key"];

function formatIntradayAxis(iso: string, tz: TimezoneMode): string {
  if (iso.length <= 10) return iso.slice(5);
  const full = formatTimestampInTz(iso, tz);
  return full.slice(-5);
}

function etMinutesFromOpen(iso: string): number {
  const hh = Number(iso.slice(11, 13));
  const mm = Number(iso.slice(14, 16));
  if (Number.isNaN(hh) || Number.isNaN(mm)) return 0;
  return Math.max(0, Math.min(390, hh * 60 + mm - (9 * 60 + 30)));
}

const EMA_SPECS = [
  { span: 20, label: "EMA20", color: "var(--accent-brand)" },
  { span: 50, label: "MA50", color: "#a855f7" },
  { span: 200, label: "MA200", color: "#f59e0b" },
] as const;


const PAD_TOP = 10;
const PAD_RIGHT = 68;
const PAD_LEFT = 2;
const PAD_BOTTOM = 20;
const VOL_RATIO = 0.18;

function emaSeries(values: number[], span: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  if (values.length < span || span <= 0) return out;
  const k = 2 / (span + 1);
  let prev = values.slice(0, span).reduce((a, b) => a + b, 0) / span;
  out[span - 1] = prev;
  for (let i = span; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

function smaSeries(values: number[], span: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  if (values.length < span) return out;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= span) sum -= values[i - span];
    if (i >= span - 1) out[i] = sum / span;
  }
  return out;
}

function useContainerWidth<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.getBoundingClientRect().width);
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) setWidth(entry.contentRect.width);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return [ref, width] as const;
}

function fmtPrice(v: number): string {
  if (v >= 1000) return v.toFixed(0);
  if (v >= 100) return v.toFixed(1);
  return v.toFixed(2);
}

const BPA_KIND_META: Record<
  IntradayBpaSignal["kind"],
  { title: string; subtitle: string; badge: string }
> = {
  or_bull: { title: "开盘看涨反转", subtitle: "Opening Reversal", badge: "OR↑" },
  or_bear: { title: "开盘看跌反转", subtitle: "Opening Reversal", badge: "OR↓" },
  h2: { title: "日线 H2 二次回踩", subtitle: "Trend Pullback", badge: "H2" },
  l2: { title: "日线 L2 二次反抽", subtitle: "Trend Pullback", badge: "L2" },
};

/** Check if a 5m BPA signal touches or sits within ±1.5% of daily physical key levels. */
function findDailyResonance(
  price: number,
  refLevel: number | null,
  priceAction?: StockPriceAction | null,
): string | null {
  if (!priceAction || price <= 0) return null;
  const probes = refLevel && refLevel > 0 ? [price, refLevel] : [price];
  const MAX_DIST = 0.015;
  let best: { dist: number; label: string } | null = null;

  const checkZone = (zone: { bottom: number; top: number } | null | undefined, label: string) => {
    if (!zone) return;
    for (const p of probes) {
      let dist: number;
      if (p >= zone.bottom && p <= zone.top) {
        dist = 0;
      } else {
        dist = Math.min(Math.abs(p - zone.bottom), Math.abs(p - zone.top)) / p;
      }
      if (dist <= MAX_DIST && (!best || dist < best.dist)) {
        best = { dist, label };
      }
    }
  };

  checkZone(priceAction.nearest_bullish_ob, "触及日线看涨 OB");
  checkZone(priceAction.nearest_bearish_ob, "触及日线看跌 OB");
  checkZone(priceAction.nearest_bullish_fvg, "触及日线看涨 FVG");
  checkZone(priceAction.nearest_bearish_fvg, "触及日线看跌 FVG");

  const poc = priceAction.volume_profile?.poc;
  if (poc && poc > 0) {
    for (const p of probes) {
      const dist = Math.abs(p - poc) / p;
      if (dist <= MAX_DIST && (!best || dist < best.dist)) {
        best = { dist, label: "触及日线 POC" };
      }
    }
  }

  return best ? (best as { dist: number; label: string }).label : null;
}

interface PriceChartProps {
  symbol?: string;
  bars: StockBar[];
  barsPending?: boolean;
  targetBuy?: number;
  stopLoss?: number;
  priceAction?: StockPriceAction | null;
  height?: number;
}

export function PriceChart({
  symbol = "",
  bars,
  barsPending = false,
  targetBuy,
  stopLoss,
  priceAction,
  height = 320,
}: PriceChartProps) {
  const timezone = usePreferencesStore((s) => s.timezone);
  const [range, setRange] = useUrlParam<RangeKey>("range", "3M", ["1m", "1D", "3M", "6M", "1Y"]);
  const isIntraday = range === "1D" || range === "1m";
  const isFullSession = range === "1D";
  const intradayInterval = range === "1m" ? "1m" : "5m";
  const intradayQuery = useStockIntraday(symbol, intradayInterval, isIntraday && symbol.length > 0);
  const dailyBarsQuery = useStockDailyBars(
    symbol,
    !isIntraday && bars.length === 0 && barsPending && symbol.length > 0,
  );
  const resolvedDailyBars = bars.length > 0 ? bars : (dailyBarsQuery.data?.bars ?? []);
  const activeBars = isIntraday ? (intradayQuery.data?.bars ?? []) : resolvedDailyBars;
  const [hover, setHover] = useState<{
    i: number;
    x: number;
    y: number;
  } | null>(null);
  const [wrapRef, width] = useContainerWidth<HTMLDivElement>();
  const [showStructure, setShowStructure] = useState(true);
  const [pinnedBpaKey, setPinnedBpaKey] = useState<string | null>(null);
  const clipId = useId();

  useEffect(() => {
    setPinnedBpaKey(null);
  }, [symbol, range, showStructure]);
  const hasStructureLevels = Boolean(
    !isIntraday &&
      priceAction &&
      (priceAction.volume_profile ||
        priceAction.nearest_bullish_ob ||
        priceAction.nearest_bearish_ob ||
        priceAction.nearest_bullish_fvg ||
        priceAction.nearest_bearish_fvg ||
        (priceAction.pullback_signals?.length ?? 0) > 0),
  );
  const bpaSignals = isFullSession
    ? (intradayQuery.data?.bpa_signals ?? [])
    : !isIntraday
      ? (priceAction?.pullback_signals ?? [])
      : [];
  const hasOverlayToggle = hasStructureLevels || bpaSignals.length > 0;
  const obHatchUpId = useId();
  const obHatchDownId = useId();

  const hiddenMAs = useChartDrawingsStore((s) => s.hiddenMAs ?? EMPTY_MAS);
  const toggleMA = useChartDrawingsStore((s) => s.toggleMA);

  const closes = useMemo(() => activeBars.map((b) => b.c), [activeBars]);
  const backendEma20 = isFullSession ? intradayQuery.data?.ema20 : undefined;

  // Averages are computed over the FULL series then sliced, so a 1M view still
  // shows a properly warmed-up MA200 instead of a truncated one. On 5m intraday,
  // prefer the backend's prior-session-warmed EMA20 so 09:30 ET is continuous.
  const allOverlays = useMemo(
    () =>
      EMA_SPECS.map((spec) => {
        if (spec.span === 20 && backendEma20 && backendEma20.length === activeBars.length) {
          return { ...spec, series: backendEma20 };
        }
        return {
          ...spec,
          series: spec.span === 50 ? smaSeries(closes, 50) : emaSeries(closes, spec.span),
        };
      }),
    [closes, backendEma20, activeBars.length],
  );
  const overlays = useMemo(
    () => allOverlays.filter((ov) => !hiddenMAs.includes(ov.label)),
    [allOverlays, hiddenMAs],
  );

  const visibleCount = RANGES.find((r) => r.key === range)?.count ?? Number.POSITIVE_INFINITY;
  const start = Math.max(0, activeBars.length - visibleCount);
  const view = useMemo(() => activeBars.slice(start), [activeBars, start]);
  const n = view.length;

  const geo = useMemo(() => {
    if (width <= 0 || n === 0) return null;

    const plotW = Math.max(10, width - PAD_LEFT - PAD_RIGHT);
    const plotH = height - PAD_TOP - PAD_BOTTOM;
    const volH = plotH * VOL_RATIO;
    const priceH = plotH - volH - 10;
    const priceTop = PAD_TOP;
    const priceBottom = PAD_TOP + priceH;
    const volTop = priceBottom + 10;

    let hi = Number.NEGATIVE_INFINITY;
    let lo = Number.POSITIVE_INFINITY;
    for (const b of view) {
      if (b.h > hi) hi = b.h;
      if (b.l < lo) lo = b.l;
    }
    for (const ov of overlays) {
      for (let i = start; i < activeBars.length; i++) {
        const v = ov.series[i];
        if (v === null) continue;
        if (v > hi) hi = v;
        if (v < lo) lo = v;
      }
    }

    // Only draw plan lines that sit near the visible band; a target 80% away
    // would otherwise squash the whole chart into a flat strip.
    const band = hi - lo || hi * 0.02;
    const planLines: { value: number; label: string; color: string }[] = [];
    for (const [value, label, color] of [
      [targetBuy, "目标", "var(--accent-brand)"],
      [stopLoss, "止损", "var(--accent-warn)"],
    ] as const) {
      if (value && value > lo - band * 0.35 && value < hi + band * 0.35) {
        planLines.push({ value, label, color });
        if (value > hi) hi = value;
        if (value < lo) lo = value;
      }
    }

    const pad = (hi - lo) * 0.06 || hi * 0.01 || 1;
    hi += pad;
    lo -= pad;
    const span = hi - lo || 1;

    const rightPadSlots = !isIntraday ? Math.max(6, Math.round(n * 0.14)) : 0;
    const totalSlots = isFullSession
      ? 78
      : range === "1m"
        ? Math.max(n, 100) + 20
        : n + rightPadSlots;
    const step = plotW / Math.max(1, totalSlots);
    const bodyW = Math.max(1.2, Math.min(11, step * 0.62));
    const xOf = (i: number) => {
      if (!isFullSession) return PAD_LEFT + (i + 0.5) * step;
      const bar = view[i];
      if (!bar) return PAD_LEFT + (i + 0.5) * step;
      const slot = Math.min(totalSlots - 1, Math.max(0, Math.round(etMinutesFromOpen(bar.t) / 5)));
      return PAD_LEFT + (slot + 0.5) * step;
    };
    const indexFromX = (x: number) => {
      if (!isFullSession) {
        return Math.max(0, Math.min(n - 1, Math.floor((x - PAD_LEFT) / step)));
      }
      let best = 0;
      let bestDist = Number.POSITIVE_INFINITY;
      for (let i = 0; i < n; i++) {
        const dist = Math.abs(xOf(i) - x);
        if (dist < bestDist) {
          bestDist = dist;
          best = i;
        }
      }
      return best;
    };
    const yOf = (v: number) => priceBottom - ((v - lo) / span) * priceH;
    const priceFromY = (y: number) =>
      Math.max(lo, Math.min(hi, lo + ((priceBottom - y) / Math.max(1, priceH)) * span));

    // Winsorize volume scale so a single opening-auction or feed-glitch spike
    // (e.g. Yahoo Finance 09:30 ET ETF print) doesn't flatten the rest of the session.
    const rawVolMax = view.reduce((m, b) => Math.max(m, b.v), 0) || 1;
    const positiveVols = view
      .map((b) => b.v)
      .filter((v) => v > 0)
      .sort((a, b) => a - b);
    let volMax = rawVolMax;
    if (positiveVols.length >= 10) {
      const p92 =
        positiveVols[Math.min(positiveVols.length - 1, Math.floor(positiveVols.length * 0.92))];
      if (p92 > 0 && rawVolMax > p92 * 2.2) {
        volMax = p92 * 1.35;
      }
    }

    // Axis labels step aside for plan lines so the 52px gutter never collides.
    const planYs = planLines.map((line) => yOf(line.value));
    const ticks = [0, 0.25, 0.5, 0.75, 1]
      .map((t) => {
        const value = hi - (hi - lo) * t;
        return { value, y: yOf(value) };
      })
      .filter((tick) => planYs.every((py) => Math.abs(py - tick.y) > 9));

    const dateTicks = (() => {
      if (isFullSession && view[0]?.t.length >= 19) {
        const datePrefix = view[0].t.slice(0, 10);
        const tzOffset = view[0].t.slice(19) || "-05:00";
        const sessionMarks = [
          { mins: 0, et: "09:30:00" },
          { mins: 90, et: "11:00:00" },
          { mins: 180, et: "12:30:00" },
          { mins: 270, et: "14:00:00" },
          { mins: 390, et: "16:00:00" },
        ];
        return sessionMarks.map((m, idx) => ({
          i: idx === 0 ? 0 : idx === sessionMarks.length - 1 ? n - 1 : idx,
          x: PAD_LEFT + (m.mins / 390) * plotW,
          label: formatIntradayAxis(`${datePrefix}T${m.et}${tzOffset}`, timezone),
        }));
      }
      const dateTickCount = Math.max(2, Math.min(5, Math.floor(plotW / 90)));
      return Array.from({ length: dateTickCount }, (_, k) => {
        const i = Math.round((k * (n - 1)) / Math.max(1, dateTickCount - 1));
        const rawT = view[i]?.t ?? "";
        return {
          i,
          x: xOf(i),
          label: isIntraday ? formatIntradayAxis(rawT, timezone) : rawT.slice(5),
        };
      });
    })();

    const linePath = (series: (number | null)[]) => {
      let d = "";
      let open = false;
      for (let i = start; i < activeBars.length; i++) {
        const v = series[i];
        if (v === null) {
          open = false;
          continue;
        }
        const px = xOf(i - start).toFixed(1);
        const py = yOf(v).toFixed(1);
        d += `${open ? " L" : " M"} ${px},${py}`;
        open = true;
      }
      return d.trim();
    };

    return {
      plotW,
      priceTop,
      priceBottom,
      priceH,
      volTop,
      volH,
      hi,
      lo,
      step,
      bodyW,
      xOf,
      indexFromX,
      yOf,
      priceFromY,
      volMax,
      ticks,
      dateTicks,
      planLines,
      linePath,
      last: view[n - 1],
      lastY: yOf(view[n - 1].c),
    };
  }, [
    width,
    height,
    n,
    view,
    activeBars.length,
    start,
    overlays,
    targetBuy,
    stopLoss,
    isIntraday,
    isFullSession,
    range,
    timezone,
  ]);

  const lastChange = useMemo(() => {
    if (n === 0) return 0;
    const prev = n > 1 ? view[n - 2].c : view[0].o;
    return prev > 0 ? ((view[n - 1].c - prev) / prev) * 100 : 0;
  }, [view, n]);

  const hovered = hover && view[hover.i] ? view[hover.i] : null;
  const hoveredPrev = hover && hover.i > 0 ? view[hover.i - 1].c : hovered?.o;

  const indexByT = useMemo(() => {
    const map = new Map<string, number>();
    for (let i = 0; i < activeBars.length; i++) {
      map.set(activeBars[i].t, i);
    }
    return map;
  }, [activeBars]);

  const barTimes = useMemo(() => activeBars.map((b) => Date.parse(b.t)), [activeBars]);

  const resolveBarIndex = (t: string): number | null => {
    const exact = indexByT.get(t);
    if (exact !== undefined) return exact;
    const targetMs = Date.parse(t);
    if (Number.isNaN(targetMs) || barTimes.length === 0) return null;
    let bestIdx = -1;
    let bestDiff = Number.POSITIVE_INFINITY;
    for (let i = 0; i < barTimes.length; i++) {
      const bt = barTimes[i];
      if (Number.isNaN(bt)) continue;
      const diff = Math.abs(bt - targetMs);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = i;
      }
    }
    const maxGapMs = isIntraday ? 12 * 3600_000 : 7 * 86_400_000;
    return bestIdx >= 0 && bestDiff <= maxGapMs ? bestIdx : null;
  };



  const structureOverlay = (() => {
    if (!showStructure || isIntraday || !priceAction || !geo) return null;
    const xEnd = PAD_LEFT + geo.plotW;
    const bands: {
      key: string;
      shortTag: string;
      title: string;
      color: string;
      isFvg: boolean;
      inWindow: boolean;
      xStart: number;
      bandW: number;
      rectY: number;
      rectH: number;
      fillOpacity: number;
      strokeOpacity: number;
      anchorY: number;
      bottom: number;
      top: number;
      distPct: number;
      formedDate: string | null;
    }[] = [];

    for (const { zone, key, shortTag, title, color, isFvg } of [
      {
        zone: priceAction.nearest_bearish_ob,
        key: "bear-ob",
        shortTag: "OB",
        title: "看跌订单块 (OB)",
        color: "var(--down)",
        isFvg: false,
      },
      {
        zone: priceAction.nearest_bullish_ob,
        key: "bull-ob",
        shortTag: "OB",
        title: "看涨订单块 (OB)",
        color: "var(--up)",
        isFvg: false,
      },
      {
        zone: priceAction.nearest_bearish_fvg,
        key: "bear-fvg",
        shortTag: "FVG",
        title: "看跌缺口 (FVG)",
        color: "var(--down)",
        isFvg: true,
      },
      {
        zone: priceAction.nearest_bullish_fvg,
        key: "bull-fvg",
        shortTag: "FVG",
        title: "看涨缺口 (FVG)",
        color: "var(--up)",
        isFvg: true,
      },
    ] as const) {
      if (!zone || zone.top < geo.lo || zone.bottom > geo.hi) continue;
      const yTop = geo.yOf(zone.top);
      const yBot = geo.yOf(zone.bottom);
      const rectY = Math.min(yTop, yBot);
      const rectH = Math.max(4, Math.abs(yBot - yTop));
      const rawIdx = zone.formed_date ? resolveBarIndex(zone.formed_date) : null;
      const inWindow = rawIdx !== null && rawIdx >= start;
      const xStart = inWindow
        ? Math.max(PAD_LEFT, geo.xOf(rawIdx - start) - geo.bodyW / 2)
        : PAD_LEFT;
      const bandW = Math.max(8, xEnd - xStart);
      bands.push({
        key,
        shortTag,
        title,
        color,
        isFvg,
        inWindow,
        xStart,
        bandW,
        rectY,
        rectH,
        fillOpacity: isFvg ? (inWindow ? 0.055 : 0.035) : inWindow ? 0.075 : 0.045,
        strokeOpacity: isFvg ? (inWindow ? 0.28 : 0.18) : inWindow ? 0.34 : 0.22,
        anchorY: rectY + rectH / 2,
        bottom: zone.bottom,
        top: zone.top,
        distPct: zone.dist_pct,
        formedDate: zone.formed_date,
      });
    }

    const poc =
      priceAction.volume_profile &&
      priceAction.volume_profile.poc >= geo.lo &&
      priceAction.volume_profile.poc <= geo.hi
        ? {
            value: priceAction.volume_profile.poc,
            y: geo.yOf(priceAction.volume_profile.poc),
            distPct: priceAction.volume_profile.dist_poc_pct,
            lookbackDays: priceAction.volume_profile.lookback_days,
          }
        : null;

    // Minimal frosted-glass tags tucked inside the right-side breathing room
    const PILL_H = 14;
    const PILL_GAP = 3;
    const pills: {
      key: string;
      text: string;
      color: string;
      width: number;
      y: number;
    }[] = bands.map((b) => ({
      key: b.key,
      text: b.shortTag,
      color: b.color,
      width: b.isFvg ? 28 : 24,
      y: Math.min(geo.priceBottom - PILL_H / 2 - 2, Math.max(PAD_TOP + PILL_H / 2 + 2, b.anchorY)),
    }));
    if (poc) {
      pills.push({
        key: "poc",
        text: "POC",
        color: "#d97706",
        width: 28,
        y: Math.min(geo.priceBottom - PILL_H / 2 - 2, Math.max(PAD_TOP + PILL_H / 2 + 2, poc.y)),
      });
    }
    pills.sort((a, b) => a.y - b.y);
    for (let i = 1; i < pills.length; i++) {
      const minY = pills[i - 1].y + PILL_H + PILL_GAP;
      if (pills[i].y < minY) pills[i].y = minY;
    }
    const maxY = geo.priceBottom - PILL_H / 2 - 2;
    for (let i = pills.length - 1; i >= 0; i--) {
      const cap = i === pills.length - 1 ? maxY : pills[i + 1].y - (PILL_H + PILL_GAP);
      if (pills[i].y > cap) pills[i].y = Math.max(PAD_TOP + PILL_H / 2 + 2, cap);
    }

    return { bands, poc, pills, xEnd, pillH: PILL_H };
  })();

  const hoveredStructure = (() => {
    if (!hover || !structureOverlay) return null;
    // Priority 1: hovering a right-margin pill
    for (const p of structureOverlay.pills) {
      if (
        hover.x >= structureOverlay.xEnd - p.width - 8 &&
        hover.x <= structureOverlay.xEnd &&
        Math.abs(hover.y - p.y) <= structureOverlay.pillH / 2 + 2
      ) {
        if (p.key === "poc" && structureOverlay.poc) {
          return {
            key: "poc",
            title: `POC 筹码峰 (${structureOverlay.poc.lookbackDays}D)`,
            color: "#d97706",
            rangeText: fmtPrice(structureOverlay.poc.value),
            distPct: structureOverlay.poc.distPct,
            meta: "近阶段成交最密集的均衡价位",
          };
        }
        const b = structureOverlay.bands.find((band) => band.key === p.key);
        if (b) {
          return {
            key: b.key,
            title: b.title,
            color: b.color,
            rangeText: `${fmtPrice(b.bottom)} – ${fmtPrice(b.top)}`,
            distPct: b.distPct,
            meta: b.formedDate ? `形成于 ${b.formedDate}` : "未回补结构区",
          };
        }
      }
    }
    // Priority 2: hovering inside a structural band
    const hitBand = structureOverlay.bands.find(
      (b) =>
        hover.x >= b.xStart &&
        hover.x <= structureOverlay.xEnd &&
        hover.y >= b.rectY - 3 &&
        hover.y <= b.rectY + b.rectH + 3,
    );
    if (hitBand) {
      return {
        key: hitBand.key,
        title: hitBand.title,
        color: hitBand.color,
        rangeText: `${fmtPrice(hitBand.bottom)} – ${fmtPrice(hitBand.top)}`,
        distPct: hitBand.distPct,
        meta: hitBand.formedDate ? `形成于 ${hitBand.formedDate}` : "未回补结构区",
      };
    }
    // Priority 3: hovering near the POC dashed line
    if (structureOverlay.poc && Math.abs(hover.y - structureOverlay.poc.y) <= 5) {
      return {
        key: "poc",
        title: `POC 筹码峰 (${structureOverlay.poc.lookbackDays}D)`,
        color: "#d97706",
        rangeText: fmtPrice(structureOverlay.poc.value),
        distPct: structureOverlay.poc.distPct,
        meta: "近阶段成交最密集的均衡价位",
      };
    }
    return null;
  })();

  const bpaOverlay = (() => {
    if (!showStructure || (!isFullSession && isIntraday) || bpaSignals.length === 0 || !geo)
      return null;
    const PILL_H = 14;
    const items: {
      sig: IntradayBpaSignal;
      viewIdx: number;
      x: number;
      pillY: number;
      pillW: number;
      pillH: number;
      isBull: boolean;
      color: string;
      refY: number | null;
      resonance: string | null;
    }[] = [];
    for (const sig of bpaSignals) {
      const rawIdx = !isIntraday ? (resolveBarIndex(sig.t) ?? sig.bar_index) : sig.bar_index;
      if (rawIdx < start || rawIdx >= activeBars.length) continue;
      const viewIdx = rawIdx - start;
      const bar = view[viewIdx];
      if (!bar) continue;
      const x = geo.xOf(viewIdx);
      const isBull = sig.direction === "bullish";
      const color = isBull ? "var(--up)" : "var(--down)";
      const rawY = isBull ? geo.yOf(bar.l) + 14 : geo.yOf(bar.h) - 14;
      const pillY = Math.min(
        geo.priceBottom - PILL_H / 2 - 2,
        Math.max(PAD_TOP + PILL_H / 2 + 2, rawY),
      );
      const pillW = sig.label.length >= 3 ? 34 : 24;
      const refY =
        (sig.kind === "or_bull" || sig.kind === "or_bear") &&
        sig.ref_level !== null &&
        sig.ref_level >= geo.lo &&
        sig.ref_level <= geo.hi
          ? geo.yOf(sig.ref_level)
          : null;
      const resonance = findDailyResonance(sig.price, sig.ref_level, priceAction);
      items.push({ sig, viewIdx, x, pillY, pillW, pillH: PILL_H, isBull, color, refY, resonance });
    }
    return items.length > 0 ? items : null;
  })();

  const bpaKeyOf = (sig: IntradayBpaSignal) => `${sig.kind}-${sig.bar_index}`;

  const hoveredBpa = (() => {
    if (!hover || !bpaOverlay) return null;
    return (
      bpaOverlay.find(
        (item) =>
          item.viewIdx === hover.i ||
          (Math.abs(hover.x - item.x) <= item.pillW / 2 + 4 &&
            Math.abs(hover.y - item.pillY) <= item.pillH / 2 + 4),
      ) ?? null
    );
  })();

  const pinnedBpa = (() => {
    if (!pinnedBpaKey || !bpaOverlay) return null;
    return bpaOverlay.find((item) => bpaKeyOf(item.sig) === pinnedBpaKey) ?? null;
  })();

  const activeBpa = hoveredBpa ?? pinnedBpa;
  const isActiveBpaPinned = Boolean(
    activeBpa && pinnedBpaKey && bpaKeyOf(activeBpa.sig) === pinnedBpaKey,
  );

  const activeBpaDetail = (() => {
    if (!activeBpa || !geo) return null;
    const { sig, isBull, color, viewIdx } = activeBpa;
    const bar = view[viewIdx];
    const entry = sig.price;
    const stop = sig.stop_loss;
    const risk = Math.abs(entry - stop);
    const riskPct = entry > 0 ? (risk / entry) * 100 : 0;
    const target1r = isBull ? entry + risk : entry - risk;
    const target2r = sig.target_2r;

    const triggers: string[] = [];
    if (sig.summary) triggers.push(sig.summary);
    if (bar) {
      const barRange = bar.h - bar.l;
      const bodyPct = barRange > 0 ? Math.round((Math.abs(bar.c - bar.o) / barRange) * 100) : 0;
      const closeRatio = barRange > 0 ? (bar.c - bar.l) / barRange : 0.5;
      const closeTone = isBull
        ? closeRatio >= 0.72
          ? "强阳收盘"
          : "收于高位"
        : closeRatio <= 0.28
          ? "强阴收盘"
          : "收于低位";
      const volStr = bar.v >= 1e6 ? `${(bar.v / 1e6).toFixed(1)}M` : `${(bar.v / 1e3).toFixed(0)}K`;
      triggers.push(`实体占比 ${bodyPct}% · ${closeTone}（收 ${bar.c.toFixed(2)} · 量 ${volStr}）`);
    }

    const padBand = (geo.hi - geo.lo) * 0.08;
    const rawLevels = [
      { key: "2r", tag: "2R", price: target2r, color },
      { key: "1r", tag: "1R", price: target1r, color },
      { key: "entry", tag: "Stop", price: entry, color: "var(--accent-brand)" },
      { key: "stop", tag: "止损", price: stop, color: "var(--text-secondary)" },
    ].filter((lv) => lv.price >= geo.lo - padBand && lv.price <= geo.hi + padBand);

    const PILL_H = 15;
    const PILL_GAP = 2;
    const levels = rawLevels
      .map((lv) => {
        const rawY = geo.yOf(lv.price);
        const lineY = Math.min(geo.priceBottom - 2, Math.max(PAD_TOP + 2, rawY));
        return {
          ...lv,
          lineY,
          pillY: Math.min(geo.priceBottom - PILL_H / 2 - 1, Math.max(PAD_TOP + PILL_H / 2 + 1, lineY)),
        };
      })
      .sort((a, b) => a.pillY - b.pillY);

    for (let i = 1; i < levels.length; i++) {
      const minY = levels[i - 1].pillY + PILL_H + PILL_GAP;
      if (levels[i].pillY < minY) levels[i].pillY = minY;
    }
    const maxY = geo.priceBottom - PILL_H / 2 - 1;
    for (let i = levels.length - 1; i >= 0; i--) {
      const cap = i === levels.length - 1 ? maxY : levels[i + 1].pillY - (PILL_H + PILL_GAP);
      if (levels[i].pillY > cap) levels[i].pillY = Math.max(PAD_TOP + PILL_H / 2 + 1, cap);
    }

    return {
      entry,
      stop,
      risk,
      riskPct,
      target1r,
      target2r,
      triggers,
      levels,
      pillH: PILL_H,
      timeLabel: isIntraday ? formatTimestampInTz(sig.t, timezone) : sig.t,
    };
  })();

  const isHoverInRightMargin = Boolean(
    hover && geo && !isIntraday && hover.x > geo.xOf(n - 1) + geo.step * 0.75,
  );

  const dailyLoading =
    !isIntraday && resolvedDailyBars.length === 0 && (barsPending || dailyBarsQuery.isLoading);

  if (!isIntraday && resolvedDailyBars.length === 0 && !dailyLoading) {
    return (
      <div className="h-[240px] flex items-center justify-center text-xs text-[var(--text-muted)] rounded-[var(--radius-control)] bg-[var(--bg-elevated)]">
        暂无日线数据（上游未返回该标的的历史行情）
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3.5 text-[11px] font-num text-[var(--text-muted)]">
          {allOverlays
            .filter((ov) => ov.series.some((v) => v !== null))
            .map((ov) => {
              const hidden = hiddenMAs.includes(ov.label);
              return (
                <button
                  key={ov.label}
                  type="button"
                  onClick={() => toggleMA(ov.label)}
                  title={hidden ? `显示 ${ov.label}` : `隐藏 ${ov.label}`}
                  className={`inline-flex items-center gap-1.5 transition-opacity cursor-pointer hover:text-[var(--text-primary)] ${
                    hidden ? "opacity-40 line-through" : ""
                  }`}
                >
                  <span
                    className="inline-block w-3.5 h-[2px] rounded-full"
                    style={{ backgroundColor: ov.color }}
                  />
                  {ov.label}
                </button>
              );
            })}
          {geo?.planLines.map((line) => (
            <span key={line.label} className="inline-flex items-center gap-1.5">
              <span
                className="inline-block w-3.5 h-0 border-t border-dashed"
                style={{ borderColor: line.color }}
              />
              {line.label}
            </span>
          ))}
        </div>
        <div className="flex items-center gap-2 flex-wrap">

          {hasOverlayToggle && (
            <button
              type="button"
              onClick={() => setShowStructure((v) => !v)}
              title={
                isFullSession
                  ? showStructure
                    ? "隐藏日内开盘反转信号（OR多 / OR空）"
                    : "在 5m K 线上叠加开盘反转信号（OR多 / OR空）"
                  : showStructure
                    ? "隐藏结构位与 H2/L2 叠加（POC / OB / FVG / H2·L2）"
                    : "在日线上叠加 POC / OB / FVG 与 H2/L2 回踩信号"
              }
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-[var(--radius-control)] border text-[11px] transition-colors cursor-pointer ${
                showStructure
                  ? "bg-[var(--bg-surface)] text-[var(--accent-brand)] border-[var(--accent-brand)]/60 font-medium"
                  : "border-transparent bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
              }`}
            >
              <Layers className="w-3 h-3" />
              <span>{isFullSession ? "OR 反转" : "结构位"}</span>
            </button>
          )}

          <div className="flex items-center gap-0.5 p-0.5 rounded-[var(--radius-control)] bg-[var(--bg-elevated)]">
            {RANGES.map((r) => (
              <button
                key={r.key}
                type="button"
                onClick={() => setRange(r.key)}
                className={`px-2 py-1 rounded-[var(--radius-pill)] border text-[11px] font-num transition-colors cursor-pointer ${
                  range === r.key
                    ? "bg-[var(--bg-surface)] text-[var(--text-primary)] border-[var(--border-subtle)]"
                    : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div ref={wrapRef} className="relative select-none">
        {(isIntraday && intradayQuery.isLoading) || dailyLoading ? (
          <Skeleton className="h-[320px] w-full rounded-[var(--radius-control)]" />
        ) : isIntraday && activeBars.length === 0 ? (
          <div
            style={{ height }}
            className="flex items-center justify-center text-xs text-[var(--text-muted)] rounded-[var(--radius-control)] bg-[var(--bg-elevated)]"
          >
            暂无最近交易日 {intradayInterval} 分时数据
          </div>
        ) : null}
        {!(isIntraday && (intradayQuery.isLoading || activeBars.length === 0)) && geo && (
          <svg
            width={width}
            height={height}
            className={`font-num block ${hoveredBpa ? "cursor-pointer" : ""}`}
            role="img"
            aria-label={`${activeBars.length} 根价格蜡烛图`}
            onPointerMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const x = e.clientX - rect.left;
              const y = e.clientY - rect.top;
              const i = geo.indexFromX(x);
              setHover({ i, x, y });
            }}
            onPointerLeave={() => setHover(null)}
            onClick={() => {
              if (hoveredBpa) {
                const k = bpaKeyOf(hoveredBpa.sig);
                setPinnedBpaKey((prev) => (prev === k ? null : k));
              } else if (pinnedBpaKey) {
                setPinnedBpaKey(null);
              }
            }}
          >
            <defs>
              <clipPath id={clipId}>
                <rect x={PAD_LEFT} y={PAD_TOP} width={geo.plotW} height={geo.priceH} />
              </clipPath>
              <pattern
                id={obHatchUpId}
                width="6"
                height="6"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(45)"
              >
                <line x1="0" y1="0" x2="0" y2="6" stroke="var(--up)" strokeWidth="0.85" />
              </pattern>
              <pattern
                id={obHatchDownId}
                width="6"
                height="6"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(45)"
              >
                <line x1="0" y1="0" x2="0" y2="6" stroke="var(--down)" strokeWidth="0.85" />
              </pattern>
            </defs>
            {/* Horizontal grid + right-hand price axis */}
            {geo.ticks.map((t) => (
              <g key={t.value}>
                <line
                  x1={PAD_LEFT}
                  x2={PAD_LEFT + geo.plotW}
                  y1={t.y}
                  y2={t.y}
                  stroke="var(--border-subtle)"
                  strokeWidth={1}
                />
                <text
                  x={PAD_LEFT + geo.plotW + 6}
                  y={t.y + 3}
                  fontSize={10}
                  fill="var(--text-muted)"
                >
                  {fmtPrice(t.value)}
                </text>
              </g>
            ))}

            {/* Volume histogram */}
            {view.map((b, i) => {
              const up = b.c >= b.o;
              const color = up ? "var(--up)" : "var(--down)";
              const clipped = b.v > geo.volMax;
              const h = Math.max(0.5, Math.min(geo.volH, (b.v / geo.volMax) * geo.volH));
              const bx = geo.xOf(i) - geo.bodyW / 2;
              const by = geo.volTop + geo.volH - h;
              return (
                <g key={`v-${b.t}-${i}`}>
                  <rect
                    x={bx}
                    y={by}
                    width={geo.bodyW}
                    height={h}
                    fill={color}
                    opacity={0.22}
                  />
                  {clipped && (
                    <line
                      x1={bx}
                      x2={bx + geo.bodyW}
                      y1={by + 0.75}
                      y2={by + 0.75}
                      stroke={color}
                      strokeWidth={1.5}
                      opacity={0.85}
                    />
                  )}
                </g>
              );
            })}

            {/* Structural price-action bands (behind candles) — soft glass + diagonal hatch for OB */}
            {structureOverlay && (
              <g clipPath={`url(#${clipId})`} pointerEvents="none">
                {structureOverlay.bands.map((b) => {
                  const active = hoveredStructure?.key === b.key;
                  const baseOp = b.isFvg
                    ? active
                      ? 0.11
                      : b.inWindow
                        ? 0.045
                        : 0.03
                    : active
                      ? 0.095
                      : b.inWindow
                        ? 0.04
                        : 0.025;
                  const edgeOp = active ? 0.45 : b.inWindow ? 0.18 : 0.12;
                  const hatchId = b.color === "var(--up)" ? obHatchUpId : obHatchDownId;
                  return (
                    <g key={b.key}>
                      <rect
                        x={b.xStart}
                        y={b.rectY}
                        width={b.bandW}
                        height={b.rectH}
                        rx={2}
                        fill={b.color}
                        fillOpacity={baseOp}
                      />
                      {!b.isFvg && (
                        <rect
                          x={b.xStart}
                          y={b.rectY}
                          width={b.bandW}
                          height={b.rectH}
                          rx={2}
                          fill={`url(#${hatchId})`}
                          fillOpacity={active ? 0.34 : b.inWindow ? 0.17 : 0.11}
                        />
                      )}
                      <line
                        x1={b.xStart}
                        x2={structureOverlay.xEnd}
                        y1={b.rectY}
                        y2={b.rectY}
                        stroke={b.color}
                        strokeOpacity={edgeOp}
                        strokeWidth={active ? 0.9 : 0.65}
                        strokeDasharray={b.isFvg ? "3 3" : undefined}
                      />
                      <line
                        x1={b.xStart}
                        x2={structureOverlay.xEnd}
                        y1={b.rectY + b.rectH}
                        y2={b.rectY + b.rectH}
                        stroke={b.color}
                        strokeOpacity={edgeOp}
                        strokeWidth={active ? 0.9 : 0.65}
                        strokeDasharray={b.isFvg ? "3 3" : undefined}
                      />
                    </g>
                  );
                })}

                {structureOverlay.poc && (
                  <line
                    x1={PAD_LEFT}
                    x2={structureOverlay.xEnd}
                    y1={structureOverlay.poc.y}
                    y2={structureOverlay.poc.y}
                    stroke="#f59e0b"
                    strokeWidth={hoveredStructure?.key === "poc" ? 1.5 : 1.05}
                    strokeDasharray="5 4"
                    opacity={hoveredStructure?.key === "poc" ? 0.92 : 0.58}
                  />
                )}
              </g>
            )}

            {/* Candles */}
            {view.map((b, i) => {
              const up = b.c >= b.o;
              const color = up ? "var(--up)" : "var(--down)";
              const x = geo.xOf(i);
              const yOpen = geo.yOf(b.o);
              const yClose = geo.yOf(b.c);
              const top = Math.min(yOpen, yClose);
              const bodyH = Math.max(1, Math.abs(yClose - yOpen));
              return (
                <g key={`c-${b.t}-${i}`}>
                  <line
                    x1={x}
                    x2={x}
                    y1={geo.yOf(b.h)}
                    y2={geo.yOf(b.l)}
                    stroke={color}
                    strokeWidth={1}
                    opacity={0.75}
                  />
                  <rect
                    x={x - geo.bodyW / 2}
                    y={top}
                    width={geo.bodyW}
                    height={bodyH}
                    fill={color}
                    opacity={up ? 0.92 : 0.92}
                    rx={geo.bodyW > 3 ? 0.5 : 0}
                  />
                </g>
              );
            })}

            {/* Moving averages */}
            {overlays.map((ov) => {
              const d = geo.linePath(ov.series);
              if (!d) return null;
              return (
                <path
                  key={ov.label}
                  d={d}
                  fill="none"
                  stroke={ov.color}
                  strokeWidth={1.4}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity={0.9}
                />
              );
            })}

            {/* Personal plan lines */}
            {geo.planLines.map((line) => {
              const y = geo.yOf(line.value);
              return (
                <g key={line.label}>
                  <line
                    x1={PAD_LEFT}
                    x2={PAD_LEFT + geo.plotW}
                    y1={y}
                    y2={y}
                    stroke={line.color}
                    strokeWidth={1}
                    strokeDasharray="4 4"
                    opacity={0.75}
                  />
                  <text x={PAD_LEFT + geo.plotW + 6} y={y + 3} fontSize={9} fill={line.color}>
                    {fmtPrice(line.value)}
                  </text>
                </g>
              );
            })}

            {/* Minimal frosted-glass tags tucked inside the right-side breathing room */}
            {structureOverlay && (
              <g clipPath={`url(#${clipId})`} pointerEvents="none">
                {structureOverlay.pills.map((p) => {
                  const active = hoveredStructure?.key === p.key;
                  return (
                    <g key={`pill-${p.key}`}>
                      <rect
                        x={structureOverlay.xEnd - p.width - 3}
                        y={p.y - structureOverlay.pillH / 2}
                        width={p.width}
                        height={structureOverlay.pillH}
                        rx={3}
                        fill="var(--bg-surface)"
                        fillOpacity={active ? 0.96 : 0.72}
                        stroke={p.color}
                        strokeOpacity={active ? 0.78 : 0.28}
                        strokeWidth={active ? 1 : 0.7}
                      />
                      <text
                        x={structureOverlay.xEnd - p.width / 2 - 3}
                        y={p.y + 3}
                        textAnchor="middle"
                        fontSize={8.5}
                        fontWeight={600}
                        fill={p.color}
                        fillOpacity={active ? 1 : 0.78}
                      >
                        {p.text}
                      </text>
                    </g>
                  );
                })}
              </g>
            )}

            {/* Right-axis POC label when structural overlay is active */}
            {structureOverlay?.poc && (
              <text
                x={PAD_LEFT + geo.plotW + 6}
                y={structureOverlay.poc.y + 3}
                fontSize={9}
                fontWeight={700}
                fill="#d97706"
              >
                {fmtPrice(structureOverlay.poc.value)}
              </text>
            )}

            {/* Intraday 5m BPA signals (Opening Reversal + H2/L2) */}
            {bpaOverlay && (
              <g clipPath={`url(#${clipId})`} pointerEvents="none">
                {bpaOverlay.map((item) => {
                  const key = bpaKeyOf(item.sig);
                  const pinned = pinnedBpaKey === key;
                  const active = activeBpa ? bpaKeyOf(activeBpa.sig) === key : false;
                  const triPoints = item.isBull
                    ? `${item.x},${item.pillY - item.pillH / 2 - 4} ${item.x - 3},${item.pillY - item.pillH / 2 - 0.5} ${item.x + 3},${item.pillY - item.pillH / 2 - 0.5}`
                    : `${item.x},${item.pillY + item.pillH / 2 + 4} ${item.x - 3},${item.pillY + item.pillH / 2 + 0.5} ${item.x + 3},${item.pillY + item.pillH / 2 + 0.5}`;
                  return (
                    <g key={`bpa-${key}`}>
                      {item.refY !== null && (
                        <line
                          x1={PAD_LEFT}
                          x2={item.x}
                          y1={item.refY}
                          y2={item.refY}
                          stroke={item.color}
                          strokeOpacity={active ? 0.65 : 0.35}
                          strokeWidth={active ? 1 : 0.8}
                          strokeDasharray="3 3"
                        />
                      )}
                      <polygon
                        points={triPoints}
                        fill={item.color}
                        fillOpacity={active ? 0.95 : 0.72}
                      />
                      <rect
                        x={item.x - item.pillW / 2}
                        y={item.pillY - item.pillH / 2}
                        width={item.pillW}
                        height={item.pillH}
                        rx={3}
                        fill={pinned ? item.color : "var(--bg-surface)"}
                        fillOpacity={pinned ? 0.95 : active ? 0.96 : 0.82}
                        stroke={item.color}
                        strokeOpacity={active ? 0.95 : 0.52}
                        strokeWidth={active ? 1.2 : 0.75}
                      />
                      <text
                        x={item.x}
                        y={item.pillY + 3}
                        textAnchor="middle"
                        fontSize={8.5}
                        fontWeight={600}
                        fill={pinned ? "#ffffff" : item.color}
                        fillOpacity={active ? 1 : 0.9}
                      >
                        {item.sig.label}
                      </text>
                      {item.resonance && (
                        <circle
                          cx={item.x + item.pillW / 2 - 1}
                          cy={item.pillY - item.pillH / 2 + 1}
                          r={2.2}
                          fill="#f59e0b"
                        />
                      )}
                    </g>
                  );
                })}
              </g>
            )}

            {/* Active (hovered or pinned) BPA R-multiple lines + right-axis pills */}
            {activeBpa && activeBpaDetail && (
              <g pointerEvents="none">
                {activeBpaDetail.levels.map((lv) => (
                  <g key={`bpa-r-${lv.key}`}>
                    <line
                      x1={PAD_LEFT}
                      x2={PAD_LEFT + geo.plotW}
                      y1={lv.lineY}
                      y2={lv.lineY}
                      stroke={lv.color}
                      strokeWidth={lv.key === "entry" ? 1.2 : 1}
                      strokeDasharray="4 3"
                      opacity={0.85}
                    />
                    <rect
                      x={PAD_LEFT + geo.plotW + 2}
                      y={lv.pillY - activeBpaDetail.pillH / 2}
                      width={PAD_RIGHT - 4}
                      height={activeBpaDetail.pillH}
                      rx={3.5}
                      fill="var(--bg-surface)"
                      fillOpacity={0.96}
                      stroke={lv.color}
                      strokeWidth={0.9}
                    />
                    <text
                      x={PAD_LEFT + geo.plotW + PAD_RIGHT / 2}
                      y={lv.pillY + 3}
                      textAnchor="middle"
                      fontSize={8.5}
                      fontWeight={600}
                      fill={lv.color}
                    >
                      {`${lv.tag} ${fmtPrice(lv.price)}`}
                    </text>
                  </g>
                ))}
              </g>
            )}

            {/* Last close marker */}
            <line
              x1={PAD_LEFT}
              x2={PAD_LEFT + geo.plotW}
              y1={geo.lastY}
              y2={geo.lastY}
              stroke={lastChange >= 0 ? "var(--up)" : "var(--down)"}
              strokeWidth={1}
              strokeDasharray="2 3"
              opacity={0.5}
            />

            {/* Date axis */}
            {geo.dateTicks.map((t) => (
              <text
                key={`d-${t.i}`}
                x={t.x}
                y={height - 6}
                fontSize={10}
                fill="var(--text-muted)"
                textAnchor={t.i === 0 ? "start" : t.i === n - 1 ? "end" : "middle"}
              >
                {t.label}
              </text>
            ))}

            {/* Crosshair */}
            {hover && (
              <g pointerEvents="none">
                <line
                  x1={geo.xOf(hover.i)}
                  x2={geo.xOf(hover.i)}
                  y1={PAD_TOP}
                  y2={geo.volTop + geo.volH}
                  stroke="var(--border-strong)"
                  strokeWidth={1}
                  strokeDasharray="3 3"
                />
                <line
                  x1={PAD_LEFT}
                  x2={PAD_LEFT + geo.plotW}
                  y1={hover.y}
                  y2={hover.y}
                  stroke="var(--text-muted)"
                  strokeWidth={1}
                  strokeDasharray="3 3"
                  opacity={0.55}
                />
              </g>
            )}
          </svg>
        )}

        {/* Compact OHLC + structural-zone frosted-glass tooltip (never covers candles with BPA card) */}
        {hover && ((!isHoverInRightMargin && hovered) || hoveredStructure) && (
          <div
            className="pointer-events-none absolute z-10 rounded-[var(--radius-control)] border px-2.5 py-2 shadow-[var(--shadow-card)] font-num text-[11px] leading-relaxed whitespace-nowrap space-y-1.5"
            style={{
              left:
                hover.x > width * 0.55
                  ? Math.max(8, hover.x - 190)
                  : Math.min(Math.max(hover.x + 14, 8), Math.max(8, width - 196)),
              top: 8,
              backgroundColor: "color-mix(in srgb, var(--bg-surface) 60%, transparent)",
              borderColor: "color-mix(in srgb, var(--border-strong) 55%, transparent)",
              backdropFilter: "blur(6px)",
              WebkitBackdropFilter: "blur(6px)",
            }}
          >
            {!isHoverInRightMargin && hovered && (
              <div>
                <div className="text-[var(--text-muted)] mb-0.5">
                  {isIntraday ? formatTimestampInTz(hovered.t, timezone) : hovered.t}
                </div>
                <div className="grid grid-cols-2 gap-x-3 gap-y-0.5">
                  <span className="text-[var(--text-muted)]">开</span>
                  <span className="text-right text-[var(--text-primary)]">
                    {hovered.o.toFixed(2)}
                  </span>
                  <span className="text-[var(--text-muted)]">高</span>
                  <span className="text-right text-[var(--text-primary)]">
                    {hovered.h.toFixed(2)}
                  </span>
                  <span className="text-[var(--text-muted)]">低</span>
                  <span className="text-right text-[var(--text-primary)]">
                    {hovered.l.toFixed(2)}
                  </span>
                  <span className="text-[var(--text-muted)]">收</span>
                  <span
                    className="text-right font-medium"
                    style={{
                      color: hovered.c >= hovered.o ? "var(--up)" : "var(--down)",
                    }}
                  >
                    {hovered.c.toFixed(2)}
                  </span>
                  <span className="text-[var(--text-muted)]">涨跌</span>
                  <span
                    className="text-right"
                    style={{
                      color: hovered.c >= (hoveredPrev ?? hovered.o) ? "var(--up)" : "var(--down)",
                    }}
                  >
                    {hoveredPrev && hoveredPrev > 0
                      ? `${(((hovered.c - hoveredPrev) / hoveredPrev) * 100).toFixed(2)}%`
                      : "—"}
                  </span>
                  <span className="text-[var(--text-muted)]">量</span>
                  <span className="text-right text-[var(--text-secondary)]">
                    {hovered.v >= 1e6
                      ? `${(hovered.v / 1e6).toFixed(1)}M`
                      : `${(hovered.v / 1e3).toFixed(0)}K`}
                  </span>
                </div>
              </div>
            )}

            {hoveredStructure && (
              <div
                className={
                  !isHoverInRightMargin && hovered
                    ? "pt-1.5 border-t border-[var(--border-subtle)] space-y-0.5"
                    : "space-y-0.5"
                }
              >
                <div className="flex items-center gap-1.5 font-semibold text-[11px]">
                  <span
                    className="inline-block w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: hoveredStructure.color }}
                  />
                  <span style={{ color: hoveredStructure.color }}>{hoveredStructure.title}</span>
                </div>
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-[var(--text-muted)]">区间</span>
                  <span className="text-[var(--text-primary)] font-medium">
                    {hoveredStructure.rangeText}
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-[var(--text-muted)]">距现价</span>
                  <span style={{ color: hoveredStructure.color }}>
                    {`${hoveredStructure.distPct >= 0 ? "+" : ""}${hoveredStructure.distPct.toFixed(1)}%`}
                  </span>
                </div>
                <div className="text-[10px] text-[var(--text-muted)]">
                  {hoveredStructure.meta}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Below-chart horizontal BPA HUD strip (zero candle occlusion + click-to-lock) */}
      {bpaOverlay && bpaOverlay.length > 0 && (
        <div className="rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/65 px-3 py-2 font-num text-[11px]">
          {activeBpa && activeBpaDetail ? (
            <div className="space-y-1.5">
              {/* Row 1: Badge + title + resonance + lock control */}
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold text-white leading-none"
                    style={{ backgroundColor: activeBpa.color }}
                  >
                    <span>{BPA_KIND_META[activeBpa.sig.kind].badge}</span>
                    {(activeBpa.resonance || activeBpa.sig.quality === "strong") && <span>★</span>}
                  </span>
                  <span className="font-semibold text-[var(--text-primary)]">
                    {BPA_KIND_META[activeBpa.sig.kind].title}
                  </span>
                  <span className="text-[10px] text-[var(--text-muted)]">
                    {activeBpaDetail.timeLabel}
                  </span>
                  {activeBpa.resonance && (
                    <span className="inline-flex items-center gap-1 rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-[#b45309] dark:text-[#f59e0b]">
                      ★ {activeBpa.resonance}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {isActiveBpaPinned ? (
                    <button
                      type="button"
                      onClick={() => setPinnedBpaKey(null)}
                      className="px-1.5 py-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[10px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                    >
                      已锁定 · 取消
                    </button>
                  ) : (
                    <span className="text-[10px] text-[var(--text-muted)]">点击信号可锁定</span>
                  )}
                </div>
              </div>

              {/* Row 2: Horizontal R-multiple strip */}
              <div className="flex items-center flex-wrap gap-x-4 gap-y-1 text-[11px]">
                <span className="inline-flex items-baseline gap-1.5">
                  <span className="text-[var(--text-muted)]">Stop进场</span>
                  <span className="font-semibold text-[var(--accent-brand)]">
                    {fmtPrice(activeBpaDetail.entry)}
                  </span>
                </span>
                <span className="inline-flex items-baseline gap-1.5">
                  <span className="text-[var(--text-muted)]">保护止损</span>
                  <span className="font-semibold text-[var(--text-primary)]">
                    {fmtPrice(activeBpaDetail.stop)}
                  </span>
                </span>
                <span className="inline-flex items-baseline gap-1.5">
                  <span className="text-[var(--text-muted)]">1R目标</span>
                  <span className="font-semibold" style={{ color: activeBpa.color }}>
                    {fmtPrice(activeBpaDetail.target1r)}
                  </span>
                </span>
                <span className="inline-flex items-baseline gap-1.5">
                  <span className="text-[var(--text-muted)]">2R目标</span>
                  <span className="font-semibold" style={{ color: activeBpa.color }}>
                    {fmtPrice(activeBpaDetail.target2r)}
                  </span>
                </span>
                <span className="inline-flex items-baseline gap-1.5">
                  <span className="text-[var(--text-muted)]">1R风险</span>
                  <span className="font-semibold text-[var(--text-primary)]">
                    {`$${activeBpaDetail.risk.toFixed(2)} (${activeBpaDetail.riskPct.toFixed(2)}%)`}
                  </span>
                </span>
              </div>

              {/* Row 3: Concise inline trigger conditions */}
              {activeBpaDetail.triggers.length > 0 && (
                <div className="flex items-center flex-wrap gap-x-3 gap-y-0.5 border-t border-[var(--border-subtle)]/70 pt-1 text-[10.5px] text-[var(--text-secondary)]">
                  {activeBpaDetail.triggers.map((line) => (
                    <span key={line} className="inline-flex items-center gap-1.5">
                      <span
                        className="inline-block w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: "var(--accent-brand)" }}
                      />
                      <span>{line}</span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[10.5px] text-[var(--text-muted)]">信号度量</span>
                {bpaOverlay.map((item) => {
                  const key = bpaKeyOf(item.sig);
                  const tLabel = isIntraday
                    ? formatIntradayAxis(item.sig.t, timezone)
                    : item.sig.t.slice(5);
                  return (
                    <button
                      key={`hud-chip-${key}`}
                      type="button"
                      onClick={() => setPinnedBpaKey(key)}
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 border text-[10px] font-medium bg-[var(--bg-surface)] hover:opacity-90 transition-opacity cursor-pointer"
                      style={{
                        color: item.color,
                        borderColor: `color-mix(in srgb, ${item.color} 45%, transparent)`,
                      }}
                    >
                      <span>{item.sig.label}</span>
                      <span className="text-[var(--text-muted)] font-normal">{tLabel}</span>
                      {item.resonance && <span className="text-[#f59e0b]">★</span>}
                    </button>
                  );
                })}
              </div>
              <span className="text-[10px] text-[var(--text-muted)]">
                悬停或点击信号查看 R 倍数与风控度量
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
