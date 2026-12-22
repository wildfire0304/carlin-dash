import {
  type IntradayBpaSignal,
  type StockBar,
  type StockPriceAction,
  useStockDailyBars,
  useStockIntraday,
} from "@/features/stock-detail/api";
import type { LiveStreamQuote } from "@/features/stock-detail/useStockLiveStream";
import { ReplayControls, type ReplaySimTrade } from "@/features/stock-detail/chart/ReplayControls";
import {
  type SelectedStructureDetail,
  StructureDetailPanel,
} from "@/features/stock-detail/chart/StructureDetailPanel";
import {
  type ZoneStatus,
  computeReplaySnapshot,
  detectIntradayPaCausal,
} from "@/features/stock-detail/chart/priceActionEngine";
import { formatTimestampInTz } from "@/shared/lib/format";
import { useUrlParam } from "@/shared/lib/urlState";
import { useUsMarketSession } from "@/shared/lib/useUsMarketSession";
import { useChartDrawingsStore } from "@/shared/stores/chartDrawings";
import { type TimezoneMode, usePreferencesStore } from "@/shared/stores/preferences";
import { Skeleton } from "@/shared/ui";
import { Layers, Play, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";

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
  { key: "1m", label: "1m", count: 100 },
  { key: "1D", label: "5m", count: Number.POSITIVE_INFINITY },
  { key: "15m", label: "15m", count: 96 },
  { key: "1H", label: "1H", count: 80 },
  { key: "3M", label: "3M", count: 64 },
  { key: "6M", label: "6M", count: 127 },
  { key: "1Y", label: "1Y", count: Number.POSITIVE_INFINITY },
] as const;

type RangeKey = (typeof RANGES)[number]["key"];

function formatIntradayAxis(iso: string, tz: TimezoneMode, includeDate = false): string {
  if (iso.length <= 10) return iso.slice(5);
  const full = formatTimestampInTz(iso, tz);
  if (includeDate) {
    return full.replace(/^\d{4}[-/]/, "");
  }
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
  mtr_bull: { title: "日线多头主要趋势反转", subtitle: "Major Trend Reversal", badge: "MTR↑" },
  mtr_bear: { title: "日线空头主要趋势反转", subtitle: "Major Trend Reversal", badge: "MTR↓" },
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
  livePrice?: number | null;
  liveQuote?: LiveStreamQuote | null;
  wsConnected?: boolean;
  wsBars?: StockBar[];
  wsUpdatedAt?: number;
  detailUpdatedAt?: number;
  targetBuy?: number;
  stopLoss?: number;
  priceAction?: StockPriceAction | null;
  height?: number;
}

export function PriceChart({
  symbol = "",
  bars,
  barsPending = false,
  livePrice,
  liveQuote = null,
  wsConnected = false,
  wsBars = [],
  wsUpdatedAt = 0,
  detailUpdatedAt,
  targetBuy,
  stopLoss,
  priceAction,
  height = 320,
}: PriceChartProps) {
  const timezone = usePreferencesStore((s) => s.timezone);
  const marketSession = useUsMarketSession();
  const [range, setRange] = useUrlParam<RangeKey>("range", "3M", [
    "1m",
    "1D",
    "15m",
    "1H",
    "3M",
    "6M",
    "1Y",
  ]);
  const isSingleDayIntraday = range === "1D" || range === "1m";
  const isMultiDayIntraday = range === "15m" || range === "1H";
  const isIntraday = isSingleDayIntraday || isMultiDayIntraday;
  const isFullSession = range === "1D";
  const intradayInterval =
    range === "1m" ? "1m" : range === "15m" ? "15m" : range === "1H" ? "60m" : "5m";
  const intradayQuery = useStockIntraday(symbol, intradayInterval, isIntraday && symbol.length > 0);
  const dailyBarsQuery = useStockDailyBars(
    symbol,
    !isIntraday && bars.length === 0 && barsPending && symbol.length > 0,
  );
  const resolvedDailyBars = bars.length > 0 ? bars : (dailyBarsQuery.data?.bars ?? []);
  const premarketBars = useMemo(() => {
    if (!isSingleDayIntraday) return [];
    const base = intradayQuery.data?.premarket_bars ?? [];
    if (!wsBars.length) return base;
    const preWs = wsBars.filter((wb) => {
      const hh = Number(wb.t.slice(11, 13));
      const mm = Number(wb.t.slice(14, 16));
      const mins = hh * 60 + mm;
      return mins >= 510 && mins < 570;
    });
    if (!preWs.length) return base;
    const merged = [...base];
    const refDate =
      merged[merged.length - 1]?.t.slice(0, 10) ??
      intradayQuery.data?.bars?.[0]?.t.slice(0, 10) ??
      preWs[preWs.length - 1].t.slice(0, 10);
    for (const wb of preWs) {
      if (wb.t.slice(0, 10) !== refDate) continue;
      const idx = merged.findIndex((b) => b.t === wb.t);
      if (idx >= 0) merged[idx] = wb;
      else merged.push(wb);
    }
    return merged.sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
  }, [isSingleDayIntraday, intradayQuery.data?.premarket_bars, intradayQuery.data?.bars, wsBars]);

  const regularIntradayBars = useMemo(() => {
    if (!isIntraday) return [];
    const base = intradayQuery.data?.bars ?? [];
    const regWs = wsBars.filter((wb) => {
      const hh = Number(wb.t.slice(11, 13));
      const mm = Number(wb.t.slice(14, 16));
      const mins = hh * 60 + mm;
      return mins >= 570 && mins < 960;
    });
    if (!regWs.length) return base;
    if (!base.length) return regWs;
    const merged = [...base];
    const lastBaseDate = merged[merged.length - 1].t.slice(0, 10);
    for (const wb of regWs) {
      if (isSingleDayIntraday && wb.t.slice(0, 10) !== lastBaseDate) continue;
      const last = merged[merged.length - 1];
      if (wb.t === last.t) {
        merged[merged.length - 1] = wb;
      } else if (wb.t > last.t) {
        merged.push(wb);
      } else {
        const idx = merged.findIndex((b) => b.t === wb.t);
        if (idx >= 0) merged[idx] = wb;
      }
    }
    return merged;
  }, [isIntraday, isSingleDayIntraday, intradayQuery.data?.bars, wsBars]);

  const postmarketBars = useMemo(() => {
    if (!isSingleDayIntraday) return [];
    const base = intradayQuery.data?.postmarket_bars ?? [];
    const postWs = wsBars.filter((wb) => {
      const hh = Number(wb.t.slice(11, 13));
      const mm = Number(wb.t.slice(14, 16));
      const mins = hh * 60 + mm;
      return mins >= 960 && mins < 1200;
    });
    if (!postWs.length) return base;
    const merged = [...base];
    const refDate =
      merged[merged.length - 1]?.t.slice(0, 10) ??
      intradayQuery.data?.bars?.[0]?.t.slice(0, 10) ??
      postWs[postWs.length - 1].t.slice(0, 10);
    for (const wb of postWs) {
      if (wb.t.slice(0, 10) !== refDate) continue;
      const idx = merged.findIndex((b) => b.t === wb.t);
      if (idx >= 0) merged[idx] = wb;
      else merged.push(wb);
    }
    return merged.sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
  }, [isSingleDayIntraday, intradayQuery.data?.postmarket_bars, intradayQuery.data?.bars, wsBars]);

  const prevDay = isIntraday ? (intradayQuery.data?.prev_day ?? null) : null;
  const regularStartIdx = isIntraday ? premarketBars.length : 0;
  const rawBars = useMemo(() => {
    if (isIntraday) {
      const base = [...premarketBars, ...regularIntradayBars, ...postmarketBars];
      const activePrice =
        marketSession === "regular"
          ? livePrice
          : marketSession === "pre"
            ? liveQuote?.pre_price
            : marketSession === "post"
              ? liveQuote?.post_price
              : null;
      if (
        activePrice === null ||
        activePrice === undefined ||
        !Number.isFinite(activePrice) ||
        activePrice <= 0 ||
        base.length === 0
      ) {
        return base;
      }
      const last = base[base.length - 1];
      if (last.c === activePrice && activePrice <= last.h && activePrice >= last.l) return base;
      return [
        ...base.slice(0, -1),
        {
          ...last,
          c: activePrice,
          h: Math.max(last.h, activePrice),
          l: Math.min(last.l, activePrice),
        },
      ];
    }

    // Daily chart (3M / 6M / 1Y): synthesize or live-update today's OHLCV candle from WS quote
    const base = resolvedDailyBars;
    if (base.length === 0) return base;
    if (marketSession === "regular" && liveQuote && liveQuote.price > 0) {
      const todayEt = new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/New_York",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date(liveQuote.ts || Date.now()));
      const last = base[base.length - 1];
      const liveO = liveQuote.open && liveQuote.open > 0 ? liveQuote.open : liveQuote.price;
      const liveH = Math.max(liveQuote.high ?? liveQuote.price, liveQuote.price, liveO);
      const liveL = Math.min(liveQuote.low ?? liveQuote.price, liveQuote.price, liveO);
      const liveV = liveQuote.volume && liveQuote.volume > 0 ? liveQuote.volume : last.v;
      if (last.t.slice(0, 10) === todayEt) {
        return [
          ...base.slice(0, -1),
          {
            ...last,
            o: liveO,
            h: Math.max(last.h, liveH),
            l: Math.min(last.l, liveL),
            c: liveQuote.price,
            v: liveV,
          },
        ];
      }
      if (last.t.slice(0, 10) < todayEt) {
        return [
          ...base,
          {
            t: todayEt,
            o: liveO,
            h: liveH,
            l: liveL,
            c: liveQuote.price,
            v: liveQuote.volume ?? 0,
          },
        ];
      }
    }
    if (
      marketSession !== "regular" ||
      livePrice === null ||
      livePrice === undefined ||
      !Number.isFinite(livePrice) ||
      livePrice <= 0
    ) {
      return base;
    }
    const last = base[base.length - 1];
    if (last.c === livePrice && livePrice <= last.h && livePrice >= last.l) return base;
    return [
      ...base.slice(0, -1),
      {
        ...last,
        c: livePrice,
        h: Math.max(last.h, livePrice),
        l: Math.min(last.l, livePrice),
      },
    ];
  }, [
    isIntraday,
    premarketBars,
    regularIntradayBars,
    postmarketBars,
    resolvedDailyBars,
    marketSession,
    livePrice,
    liveQuote,
  ]);

  const lastUpdatedTs = isIntraday
    ? Math.max(wsUpdatedAt || 0, intradayQuery.dataUpdatedAt || 0, detailUpdatedAt || 0)
    : Math.max(wsUpdatedAt || 0, detailUpdatedAt || 0, dailyBarsQuery.dataUpdatedAt || 0);
  const lastUpdatedText = useMemo(() => {
    if (!lastUpdatedTs) return "";
    const d = new Date(lastUpdatedTs);
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  }, [lastUpdatedTs]);
  const [hover, setHover] = useState<{
    i: number;
    x: number;
    y: number;
  } | null>(null);
  const [wrapRef, width] = useContainerWidth<HTMLDivElement>();
  const [showStructure, setShowStructure] = useState(true);
  const [showHtfIct, setShowHtfIct] = useState(true);
  const [pinnedBpaKey, setPinnedBpaKey] = useState<string | null>(null);
  const [pinnedStructureKey, setPinnedStructureKey] = useState<string | null>(null);

  // Bar Replay state
  const [replayMode, setReplayMode] = useState(false);
  const [replayIndex, setReplayIndex] = useState(0);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replaySpeedMs, setReplaySpeedMs] = useState(450);
  const [simTrade, setSimTrade] = useState<ReplaySimTrade | null>(null);

  // Interactive pan / zoom viewport (null = default range preset; start === null = follow latest bar at custom zoom count)
  const [viewport, setViewport] = useState<{ start: number | null; count: number } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const resumeFollowLatest = useCallback(() => {
    setViewport((vp) => (vp && vp.start !== null ? { ...vp, start: null } : vp));
  }, []);
  const dragRef = useRef<{
    startX: number;
    origStart: number;
    count: number;
    step: number;
    moved: boolean;
  } | null>(null);

  const clipId = useId();

  useEffect(() => {
    setPinnedBpaKey(null);
    setPinnedStructureKey(null);
  }, [symbol, range, showStructure]);

  useEffect(() => {
    setReplayMode(false);
    setReplayPlaying(false);
    setSimTrade(null);
    setViewport(null);
  }, [symbol, range]);

  // Intraday replay starts right at Bar 1 of the regular session (09:30 ET) with 60m premarket context already visible on the left.
  const replayMinIndex = isIntraday
    ? 0
    : Math.min(Math.max(15, Math.floor(rawBars.length * 0.15)), Math.max(0, rawBars.length - 1));
  const replayMaxIndex = Math.max(0, rawBars.length - 1);

  const enterReplay = useCallback(() => {
    if (rawBars.length < 10) return;
    const initIdx = isIntraday
      ? Math.min(regularStartIdx, rawBars.length - 1)
      : Math.max(replayMinIndex, Math.floor(rawBars.length * 0.45));
    setReplayIndex(Math.min(initIdx, rawBars.length - 1));
    setReplayPlaying(false);
    setSimTrade(null);
    setViewport(null);
    setReplayMode(true);
  }, [rawBars.length, isIntraday, regularStartIdx, replayMinIndex]);

  const exitReplay = useCallback(() => {
    setReplayMode(false);
    setReplayPlaying(false);
    setSimTrade(null);
    setViewport(null);
  }, []);

  // Playback timer (always follow latest bar while playing)
  useEffect(() => {
    if (!replayMode || !replayPlaying) return;
    resumeFollowLatest();
    const id = window.setInterval(() => {
      setReplayIndex((prev) => {
        if (prev >= replayMaxIndex) {
          setReplayPlaying(false);
          return replayMaxIndex;
        }
        return prev + 1;
      });
    }, replaySpeedMs);
    return () => window.clearInterval(id);
  }, [replayMode, replayPlaying, replaySpeedMs, replayMaxIndex, resumeFollowLatest]);

  // Keyboard shortcuts during replay (Space play/pause, Left/Right step, Esc exit)
  useEffect(() => {
    if (!replayMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.code === "Space") {
        e.preventDefault();
        setReplayPlaying((p) => !p);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setReplayPlaying(false);
        resumeFollowLatest();
        setReplayIndex((p) => Math.min(replayMaxIndex, p + 1));
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setReplayPlaying(false);
        resumeFollowLatest();
        setReplayIndex((p) => Math.max(replayMinIndex, p - 1));
      } else if (e.key === "Escape") {
        exitReplay();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [replayMode, replayMinIndex, replayMaxIndex, exitReplay, resumeFollowLatest]);

  const activeBars = useMemo(
    () => (replayMode ? rawBars.slice(0, Math.max(1, Math.min(rawBars.length, replayIndex + 1))) : rawBars),
    [replayMode, rawBars, replayIndex],
  );
  const activeRegularBars = useMemo(
    () => (isIntraday ? activeBars.slice(regularStartIdx) : activeBars),
    [isIntraday, activeBars, regularStartIdx],
  );

  const rawBackendEma20 = isFullSession ? intradayQuery.data?.ema20 : undefined;
  const regularEma20 = useMemo(
    () => (rawBackendEma20 ? rawBackendEma20.slice(0, activeRegularBars.length) : undefined),
    [rawBackendEma20, activeRegularBars.length],
  );
  // Pad pre-market bars with null so the warmed-up 5m EMA20 begins cleanly at 09:30 ET
  const alignedBackendEma20 = useMemo(() => {
    if (!regularEma20) return undefined;
    const pad = new Array<number | null>(Math.min(regularStartIdx, activeBars.length)).fill(null);
    return [...pad, ...regularEma20].slice(0, activeBars.length);
  }, [regularEma20, regularStartIdx, activeBars.length]);

  // Replay engine runs strictly on regular-session bars for intraday (OR/H2/L2 start at 09:30 ET)
  const replaySnapshot = useMemo(() => {
    if (!replayMode || activeBars.length === 0) return null;
    if (isIntraday) {
      if (activeRegularBars.length === 0) {
        return {
          structure: "ranging" as const,
          structureCn: "盘前观察",
          lastBreakLevel: null,
          lastBreakDate: null,
          volumeProfile: null,
          activeZones: [],
          mitigatedZones: [],
          bpaSignals: [],
          events: [],
        };
      }
      const snap = computeReplaySnapshot(
        activeRegularBars,
        activeRegularBars.length - 1,
        true,
        regularEma20,
      );
      return {
        ...snap,
        bpaSignals: snap.bpaSignals.map((s) => ({ ...s, bar_index: s.bar_index + regularStartIdx })),
      };
    }
    return computeReplaySnapshot(activeBars, activeBars.length - 1, false);
  }, [replayMode, activeBars, activeRegularBars, isIntraday, regularEma20, regularStartIdx]);

  const hasDailyIctLevels = Boolean(
    priceAction &&
      (priceAction.volume_profile ||
        priceAction.nearest_bullish_ob ||
        priceAction.nearest_bearish_ob ||
        priceAction.nearest_bullish_fvg ||
        priceAction.nearest_bearish_fvg),
  );
  const hasStructureLevels = Boolean(
    hasDailyIctLevels || (priceAction?.pullback_signals?.length ?? 0) > 0 || replayMode,
  );

  // Intraday primary signals: Al Brooks PA (OR + H2/L2) strictly on regular-session bars (shifted by regularStartIdx)
  const liveIntradayPa = useMemo(() => {
    if (replayMode || !isIntraday || activeRegularBars.length < 5) return [];
    return detectIntradayPaCausal(activeRegularBars, regularEma20).map((s) => ({
      ...s,
      bar_index: s.bar_index + regularStartIdx,
    }));
  }, [replayMode, isIntraday, activeRegularBars, regularEma20, regularStartIdx]);

  const bpaSignals = useMemo(() => {
    if (replayMode) return replaySnapshot?.bpaSignals ?? [];
    if (isIntraday) {
      if (isFullSession && (intradayQuery.data?.bpa_signals?.length ?? 0) > 0) {
        const backendOrs = (intradayQuery.data?.bpa_signals ?? []).map((s) => ({
          ...s,
          bar_index: s.bar_index + regularStartIdx,
        }));
        const pullbacks = liveIntradayPa.filter((s) => s.kind === "h2" || s.kind === "l2");
        return [...backendOrs, ...pullbacks].sort((a, b) => a.bar_index - b.bar_index);
      }
      return liveIntradayPa;
    }
    return priceAction?.pullback_signals ?? [];
  }, [replayMode, replaySnapshot, isIntraday, isFullSession, intradayQuery.data?.bpa_signals, liveIntradayPa, priceAction?.pullback_signals, regularStartIdx]);

  const hasOverlayToggle = hasStructureLevels || bpaSignals.length > 0;
  const obHatchUpId = useId();
  const obHatchDownId = useId();

  const hiddenMAs = useChartDrawingsStore((s) => s.hiddenMAs ?? EMPTY_MAS);
  const toggleMA = useChartDrawingsStore((s) => s.toggleMA);

  const closes = useMemo(() => activeBars.map((b) => b.c), [activeBars]);

  // Averages are computed over the FULL series then sliced, so a 1M view still
  // shows a properly warmed-up MA200 instead of a truncated one. On 5m intraday,
  // prefer the backend's prior-session-warmed EMA20 starting cleanly at 09:30 ET.
  const allOverlays = useMemo(
    () =>
      EMA_SPECS.map((spec) => {
        if (spec.span === 20 && alignedBackendEma20 && alignedBackendEma20.length === activeBars.length) {
          return { ...spec, series: alignedBackendEma20 };
        }
        return {
          ...spec,
          series: spec.span === 50 ? smaSeries(closes, 50) : emaSeries(closes, spec.span),
        };
      }),
    [closes, alignedBackendEma20, activeBars.length],
  );
  const overlays = useMemo(
    () => allOverlays.filter((ov) => !hiddenMAs.includes(ov.label)),
    [allOverlays, hiddenMAs],
  );

  const defaultVisibleCount = RANGES.find((r) => r.key === range)?.count ?? Number.POSITIVE_INFINITY;
  // Fixed visible bar capacity so candle width stays constant during replay and scrolls left 1 bar at a time once full
  const fixedWindowCap = isIntraday
    ? range === "1m"
      ? 72
      : 54
    : replayMode
      ? 64
      : defaultVisibleCount;

  const resolvedWindow = useMemo(() => {
    const total = activeBars.length;
    if (total === 0) return { start: 0, end: 0, slotCap: 54 };
    if (viewport) {
      const cap = Math.max(20, viewport.count);
      if (viewport.start === null) {
        const s = Math.max(0, total - cap);
        return { start: s, end: total, slotCap: cap };
      }
      const count = Math.min(total, cap);
      const maxStart = Math.max(0, total - count);
      const clampedStart = Math.max(0, Math.min(maxStart, viewport.start));
      return { start: clampedStart, end: Math.min(total, clampedStart + count), slotCap: cap };
    }
    if (replayMode) {
      const cap = Number.isFinite(fixedWindowCap) ? fixedWindowCap : 64;
      const s = Math.max(0, total - cap);
      return { start: s, end: total, slotCap: cap };
    }
    if (isIntraday && premarketBars.length > 0) {
      const cap = Math.max(fixedWindowCap, Math.min(total, range === "1m" ? 90 : 90));
      const s = Math.max(0, total - cap);
      return { start: s, end: total, slotCap: cap };
    }
    const count = Math.min(total, defaultVisibleCount);
    const s = Math.max(0, total - count);
    return { start: s, end: total, slotCap: count };
  }, [activeBars.length, viewport, replayMode, isIntraday, premarketBars.length, fixedWindowCap, defaultVisibleCount, range]);
  const start = resolvedWindow.start;
  const end = resolvedWindow.end;
  const slotCap = resolvedWindow.slotCap;
  const view = useMemo(() => activeBars.slice(start, end), [activeBars, start, end]);
  const n = view.length;
  const useFixedIntradaySlots = isFullSession && premarketBars.length === 0 && !viewport && !replayMode;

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
      for (let i = start; i < end; i++) {
        const v = ov.series[i];
        if (v === null) continue;
        if (v > hi) hi = v;
        if (v < lo) lo = v;
      }
    }
    // Only include yesterday's close in Y-axis if it sits close to the current intraday band (never squash gap days)
    if (isIntraday && prevDay && prevDay.c > 0 && view[n - 1]) {
      const refC = view[n - 1].c;
      const visBand = Math.max(hi - lo, refC * 0.004);
      if (
        Math.abs(prevDay.c - refC) / Math.max(refC, 1e-6) <= 0.012 &&
        prevDay.c >= lo - visBand * 0.8 &&
        prevDay.c <= hi + visBand * 0.8
      ) {
        if (prevDay.c > hi) hi = prevDay.c;
        if (prevDay.c < lo) lo = prevDay.c;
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

    const rightPadSlots = !useFixedIntradaySlots ? Math.max(6, Math.round(slotCap * 0.14)) : 0;
    const totalSlots = useFixedIntradaySlots
      ? 78
      : range === "1m" && !viewport && !replayMode && premarketBars.length === 0
        ? Math.max(n, 100) + 20
        : Math.max(n, slotCap) + rightPadSlots;
    const step = plotW / Math.max(1, totalSlots);
    const bodyW = Math.max(1.2, Math.min(11, step * 0.62));
    const xOf = (i: number) => {
      if (!useFixedIntradaySlots) return PAD_LEFT + (i + 0.5) * step;
      const bar = view[i];
      if (!bar) return PAD_LEFT + (i + 0.5) * step;
      const slot = Math.min(totalSlots - 1, Math.max(0, Math.round(etMinutesFromOpen(bar.t) / 5)));
      return PAD_LEFT + (slot + 0.5) * step;
    };
    const indexFromX = (x: number) => {
      if (!useFixedIntradaySlots) {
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
      if (useFixedIntradaySlots && view[0]?.t.length >= 19) {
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
      const dateTickCount = Math.min(n, Math.max(2, Math.min(5, Math.floor(plotW / 90))));
      const minGapPx = isMultiDayIntraday ? 88 : 56;
      const seen = new Set<number>();
      const out: { i: number; x: number; label: string }[] = [];
      let lastX = Number.NEGATIVE_INFINITY;
      for (let k = 0; k < dateTickCount; k++) {
        const i = dateTickCount <= 1 ? 0 : Math.round((k * (n - 1)) / (dateTickCount - 1));
        if (seen.has(i)) continue;
        const x = xOf(i);
        if (out.length > 0 && x - lastX < minGapPx) continue;
        seen.add(i);
        lastX = x;
        const rawT = view[i]?.t ?? "";
        out.push({
          i,
          x,
          label: isIntraday ? formatIntradayAxis(rawT, timezone, isMultiDayIntraday) : rawT.slice(5),
        });
      }
      return out;
    })();

    const linePath = (series: (number | null)[]) => {
      let d = "";
      let open = false;
      for (let i = start; i < end; i++) {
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
    start,
    end,
    overlays,
    targetBuy,
    stopLoss,
    isIntraday,
    useFixedIntradaySlots,
    slotCap,
    prevDay,
    premarketBars.length,
    viewport,
    replayMode,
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
    if (!geo) return null;
    // On intraday (live & replay), daily ICT is an independent quiet HTF reference layer
    const isHtfProjection = isIntraday;
    const isDailyReplay = replayMode && !isIntraday;
    if (isHtfProjection && (!showHtfIct || !priceAction)) return null;
    if (!isHtfProjection && (!showStructure || (!isDailyReplay && !priceAction))) return null;

    const plotRight = PAD_LEFT + geo.plotW;
    const latestPrice = view[n - 1]?.c ?? 0;

    interface BandItem {
      key: string;
      shortTag: string;
      title: string;
      timeframeLabel: string;
      color: string;
      isFvg: boolean;
      isHtf: boolean;
      status: ZoneStatus;
      inWindow: boolean;
      xStart: number;
      xEnd: number;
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
      ageBars: number | null;
      touchCount: number | null;
      strength: number | null;
      mitigatedDate: string | null;
      invalidationRule: string;
    }

    const bands: BandItem[] = [];
    const edgeHints: { side: "top" | "bottom"; label: string; color: string }[] = [];

    if (isDailyReplay && replaySnapshot) {
      const tfLabel = "回放日线";
      const allReplayZones = [...replaySnapshot.activeZones, ...replaySnapshot.mitigatedZones];
      for (const z of allReplayZones) {
        if (z.top < geo.lo || z.bottom > geo.hi) continue;
        const yTop = geo.yOf(z.top);
        const yBot = geo.yOf(z.bottom);
        const rectY = Math.min(yTop, yBot);
        const rectH = Math.max(4, Math.abs(yBot - yTop));
        const inWindow = z.formedIndex >= start && z.formedIndex < end;
        const xStart =
          z.formedIndex >= start
            ? Math.max(PAD_LEFT, geo.xOf(z.formedIndex - start) - geo.bodyW / 2)
            : PAD_LEFT;

        let xEnd = plotRight;
        if (z.status === "mitigated" && z.mitigatedIndex !== null) {
          if (z.mitigatedIndex < start) continue;
          const clampedMit = Math.min(end - 1, z.mitigatedIndex);
          xEnd = Math.max(xStart + 6, geo.xOf(clampedMit - start) + geo.bodyW / 2);
        }
        const bandW = Math.max(6, xEnd - xStart);
        const isFvg = z.zoneType === "fvg";
        const isMit = z.status === "mitigated";
        const isTest = z.status === "testing";
        const color = z.kind === "bullish" ? "var(--up)" : "var(--down)";

        bands.push({
          key: z.id,
          shortTag: isMit ? (isFvg ? "FVG×" : "OB×") : isFvg ? "FVG" : "OB",
          title: `${z.kind === "bullish" ? "看涨" : "看跌"}${isFvg ? "缺口 (FVG)" : "订单块 (OB)"}`,
          timeframeLabel: tfLabel,
          color,
          isFvg,
          isHtf: false,
          status: z.status,
          inWindow,
          xStart,
          xEnd,
          bandW,
          rectY,
          rectH,
          fillOpacity: isMit ? 0.018 : isTest ? 0.085 : isFvg ? 0.05 : 0.065,
          strokeOpacity: isMit ? 0.14 : isTest ? 0.48 : isFvg ? 0.26 : 0.32,
          anchorY: rectY + rectH / 2,
          bottom: z.bottom,
          top: z.top,
          distPct: z.distPct,
          formedDate: z.formedDate,
          ageBars: Math.max(0, activeBars.length - 1 - z.formedIndex),
          touchCount: z.touchCount,
          strength: z.strength,
          mitigatedDate: z.mitigatedDate,
          invalidationRule: isFvg
            ? z.kind === "bullish"
              ? "下破缺口下沿即回补失效"
              : "上破缺口上沿即回补失效"
            : z.kind === "bullish"
              ? "实体收盘跌破 OB 下沿失效"
              : "实体收盘站上 OB 上沿失效",
        });
      }
    } else if (priceAction) {
      const specs = [
        {
          zone: priceAction.nearest_bearish_ob,
          key: "bear-ob",
          shortTag: isHtfProjection ? "1D OB" : "OB",
          title: isHtfProjection ? "日线看跌订单块 (1D OB)" : "看跌订单块 (OB)",
          color: "var(--down)",
          isFvg: false,
          isBull: false,
        },
        {
          zone: priceAction.nearest_bullish_ob,
          key: "bull-ob",
          shortTag: isHtfProjection ? "1D OB" : "OB",
          title: isHtfProjection ? "日线看涨订单块 (1D OB)" : "看涨订单块 (OB)",
          color: "var(--up)",
          isFvg: false,
          isBull: true,
        },
        {
          zone: priceAction.nearest_bearish_fvg,
          key: "bear-fvg",
          shortTag: isHtfProjection ? "1D FVG" : "FVG",
          title: isHtfProjection ? "日线看跌缺口 (1D FVG)" : "看跌缺口 (FVG)",
          color: "var(--down)",
          isFvg: true,
          isBull: false,
        },
        {
          zone: priceAction.nearest_bullish_fvg,
          key: "bull-fvg",
          shortTag: isHtfProjection ? "1D FVG" : "FVG",
          title: isHtfProjection ? "日线看涨缺口 (1D FVG)" : "看涨缺口 (FVG)",
          color: "var(--up)",
          isFvg: true,
          isBull: true,
        },
      ] as const;

      for (const { zone, key, shortTag, title, color, isFvg, isBull } of specs) {
        if (!zone) continue;
        // Outside visible price range: on intraday, emit a subtle edge hint if within 8%
        if (zone.top < geo.lo || zone.bottom > geo.hi) {
          if (isHtfProjection && latestPrice > 0) {
            const mid = (zone.bottom + zone.top) * 0.5;
            const dist = Math.abs((mid - latestPrice) / latestPrice);
            if (dist <= 0.08) {
              const side = zone.bottom > geo.hi ? "top" : "bottom";
              if (!edgeHints.some((h) => h.side === side)) {
                edgeHints.push({
                  side,
                  label: `${side === "top" ? "↑" : "↓"} ${shortTag} ${fmtPrice(mid)}`,
                  color,
                });
              }
            }
          }
          continue;
        }

        const yTop = geo.yOf(Math.min(geo.hi, zone.top));
        const yBot = geo.yOf(Math.max(geo.lo, zone.bottom));
        const rectY = Math.min(yTop, yBot);
        const rectH = Math.max(4, Math.abs(yBot - yTop));

        const rawIdx = !isHtfProjection && zone.formed_date ? resolveBarIndex(zone.formed_date) : null;
        const inWindow = !isHtfProjection && rawIdx !== null && rawIdx >= start && rawIdx < end;
        // Intraday HTF projection: faint right-side anchor strip (22% width, never spans full screen)
        const xStart = isHtfProjection
          ? PAD_LEFT + geo.plotW * 0.78
          : inWindow
            ? Math.max(PAD_LEFT, geo.xOf(rawIdx - start) - geo.bodyW / 2)
            : PAD_LEFT;
        const bandW = Math.max(8, plotRight - xStart);

        // Count touches & testing status on current bars
        let touchCount: number | null = null;
        let ageBars: number | null = null;
        let status: ZoneStatus = "active";
        if (!isHtfProjection && rawIdx !== null) {
          ageBars = Math.max(0, activeBars.length - 1 - rawIdx);
          let touches = 0;
          for (let j = rawIdx + 1; j < activeBars.length; j += 1) {
            if (activeBars[j].l <= zone.top && activeBars[j].h >= zone.bottom) touches += 1;
          }
          touchCount = touches;
        }
        const lastBar = view[n - 1];
        if (lastBar && lastBar.l <= zone.top && lastBar.h >= zone.bottom) {
          status = "testing";
        }

        bands.push({
          key,
          shortTag,
          title,
          timeframeLabel: "日线 1D",
          color,
          isFvg,
          isHtf: isHtfProjection,
          status,
          inWindow,
          xStart,
          xEnd: plotRight,
          bandW,
          rectY,
          rectH,
          fillOpacity: isHtfProjection
            ? 0.032
            : isFvg
              ? inWindow
                ? 0.055
                : 0.035
              : inWindow
                ? 0.075
                : 0.045,
          strokeOpacity: isHtfProjection
            ? 0.2
            : isFvg
              ? inWindow
                ? 0.28
                : 0.18
              : inWindow
                ? 0.34
                : 0.22,
          anchorY: rectY + rectH / 2,
          bottom: zone.bottom,
          top: zone.top,
          distPct: zone.dist_pct,
          formedDate: zone.formed_date,
          ageBars,
          touchCount,
          strength: zone.strength ?? null,
          mitigatedDate: null,
          invalidationRule: isFvg
            ? isBull
              ? "下破缺口下沿即回补失效"
              : "上破缺口上沿即回补失效"
            : isBull
              ? "实体收盘跌破 OB 下沿失效"
              : "实体收盘站上 OB 上沿失效",
        });
      }
    }

    const activeVp = isDailyReplay ? replaySnapshot?.volumeProfile ?? null : priceAction?.volume_profile ?? null;
    const poc =
      activeVp && activeVp.poc >= geo.lo && activeVp.poc <= geo.hi
        ? {
            value: activeVp.poc,
            vah: activeVp.vah,
            val: activeVp.val,
            y: geo.yOf(activeVp.poc),
            xStart: isHtfProjection ? PAD_LEFT + geo.plotW * 0.72 : PAD_LEFT,
            distPct: activeVp.dist_poc_pct,
            lookbackDays: activeVp.lookback_days,
            isHtf: isHtfProjection,
          }
        : null;

    if (!poc && activeVp && isHtfProjection && latestPrice > 0) {
      const dist = Math.abs((activeVp.poc - latestPrice) / latestPrice);
      if (dist <= 0.08) {
        const side = activeVp.poc > geo.hi ? "top" : "bottom";
        if (!edgeHints.some((h) => h.side === side)) {
          edgeHints.push({
            side,
            label: `${side === "top" ? "↑" : "↓"} 1D POC ${fmtPrice(activeVp.poc)}`,
            color: "#d97706",
          });
        }
      }
    }

    // Minimal frosted-glass tags tucked inside the right-side breathing room
    const PILL_H = 14;
    const PILL_GAP = 3;
    const pills: {
      key: string;
      text: string;
      color: string;
      width: number;
      y: number;
      muted: boolean;
    }[] = bands
      .filter((b) => b.status !== "mitigated")
      .map((b) => ({
        key: b.key,
        text: b.shortTag,
        color: b.color,
        width: b.isHtf ? (b.isFvg ? 42 : 36) : b.isFvg ? 28 : 24,
        y: Math.min(geo.priceBottom - PILL_H / 2 - 2, Math.max(PAD_TOP + PILL_H / 2 + 2, b.anchorY)),
        muted: b.isHtf,
      }));
    if (poc) {
      pills.push({
        key: "poc",
        text: isHtfProjection ? "1D POC" : "POC",
        color: "#d97706",
        width: isHtfProjection ? 42 : 28,
        y: Math.min(geo.priceBottom - PILL_H / 2 - 2, Math.max(PAD_TOP + PILL_H / 2 + 2, poc.y)),
        muted: isHtfProjection,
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

    return { bands, poc, pills, edgeHints, xEnd: plotRight, pillH: PILL_H };
  })();

  const hoveredStructure = (() => {
    if (!hover || !structureOverlay || isDragging) return null;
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
            title: `${structureOverlay.poc.isHtf ? "日线 " : ""}POC 筹码峰 (${structureOverlay.poc.lookbackDays}D)`,
            color: "#d97706",
            rangeText: fmtPrice(structureOverlay.poc.value),
            distPct: structureOverlay.poc.distPct,
            meta: "点击展开详情 · 成交最密集均衡价位",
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
            meta: `点击展开详情 · ${b.formedDate ? `形成于 ${b.formedDate}` : "结构区"}`,
          };
        }
      }
    }
    // Priority 2: hovering inside a structural band
    const hitBand = structureOverlay.bands.find(
      (b) =>
        hover.x >= b.xStart &&
        hover.x <= b.xEnd &&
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
        meta:
          hitBand.status === "mitigated"
            ? `已失效${hitBand.mitigatedDate ? ` (${hitBand.mitigatedDate})` : ""} · 点击展开详情`
            : `点击展开详情 · ${hitBand.formedDate ? `形成于 ${hitBand.formedDate}` : "未回补结构区"}`,
      };
    }
    // Priority 3: hovering near the POC dashed line
    if (
      structureOverlay.poc &&
      hover.x >= structureOverlay.poc.xStart &&
      Math.abs(hover.y - structureOverlay.poc.y) <= 5
    ) {
      return {
        key: "poc",
        title: `${structureOverlay.poc.isHtf ? "日线 " : ""}POC 筹码峰 (${structureOverlay.poc.lookbackDays}D)`,
        color: "#d97706",
        rangeText: fmtPrice(structureOverlay.poc.value),
        distPct: structureOverlay.poc.distPct,
        meta: "点击展开详情 · 成交最密集均衡价位",
      };
    }
    return null;
  })();

  const selectedStructureDetail = ((): SelectedStructureDetail | null => {
    if (!pinnedStructureKey || !structureOverlay) return null;
    if (pinnedStructureKey === "poc" && structureOverlay.poc) {
      const p = structureOverlay.poc;
      return {
        key: "poc",
        title: `${p.isHtf ? "日线 " : ""}POC 筹码密集峰`,
        timeframeLabel: p.isHtf ? "日线 1D 投射" : replayMode ? "回放实时" : "日线 1D",
        color: "#d97706",
        status: "active",
        bottom: p.value,
        top: p.value,
        mid: p.value,
        distPct: p.distPct,
        formedDate: null,
        ageBars: p.lookbackDays,
        touchCount: null,
        strength: null,
        mitigatedDate: null,
        invalidationRule: "70% 价值区转移时动态漂移",
        extraNote: `VAH ${fmtPrice(p.vah)} / VAL ${fmtPrice(p.val)}`,
      };
    }
    const b = structureOverlay.bands.find((band) => band.key === pinnedStructureKey);
    if (!b) return null;
    return {
      key: b.key,
      title: b.title,
      timeframeLabel: b.isHtf ? "日线 1D 投射" : b.timeframeLabel,
      color: b.color,
      status: b.status,
      bottom: b.bottom,
      top: b.top,
      mid: (b.bottom + b.top) * 0.5,
      distPct: b.distPct,
      formedDate: b.formedDate,
      ageBars: b.ageBars,
      touchCount: b.touchCount,
      strength: b.strength,
      mitigatedDate: b.mitigatedDate,
      invalidationRule: b.invalidationRule,
    };
  })();

  const bpaOverlay = (() => {
    if (!showStructure || bpaSignals.length === 0 || !geo) return null;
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
                isIntraday
                  ? showStructure
                    ? "隐藏日内 PA 信号（OR 反转 + H2/L2 顺势回踩）"
                    : "在分钟线上显示日内 PA 信号（OR 反转 + H2/L2）"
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
              <span>{isIntraday ? "PA 信号" : "结构位"}</span>
            </button>
          )}

          {isIntraday && hasDailyIctLevels && (
            <button
              type="button"
              onClick={() => setShowHtfIct((v) => !v)}
              title={
                showHtfIct
                  ? "隐藏日线大周期 ICT 参考位（右侧淡色 OB / FVG / POC）"
                  : "在分钟线右侧淡显日线大周期 ICT 参考位"
              }
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-[var(--radius-control)] border text-[11px] transition-colors cursor-pointer ${
                showHtfIct
                  ? "bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-strong)]/60"
                  : "border-transparent bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
              }`}
            >
              <span>1D ICT参考</span>
            </button>
          )}

          {rawBars.length >= 10 && (
            <button
              type="button"
              onClick={() => (replayMode ? exitReplay() : enterReplay())}
              title={replayMode ? "退出 K 线回放" : "开启 K 线回放（所有指标实时重算）"}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-[var(--radius-control)] border text-[11px] transition-colors cursor-pointer ${
                replayMode
                  ? "bg-[var(--accent-brand)]/15 text-[var(--accent-brand)] border-[var(--accent-brand)]/60 font-medium"
                  : "border-transparent bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
              }`}
            >
              <Play className="w-3 h-3" />
              <span>{replayMode ? "回放中" : "回放"}</span>
            </button>
          )}

          {viewport && (
            <button
              type="button"
              title="重置左右拖动与缩放"
              onClick={() => setViewport(null)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-[var(--radius-control)] bg-[var(--bg-elevated)] text-[11px] text-[var(--accent-brand)] hover:bg-[var(--bg-surface)] cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>重置视野</span>
            </button>
          )}

          <div className="flex items-center gap-0.5 p-0.5 rounded-[var(--radius-control)] bg-[var(--bg-elevated)] overflow-x-auto max-w-full">
            {RANGES.map((r) => (
              <button
                key={r.key}
                type="button"
                onClick={() => {
                  setViewport(null);
                  setRange(r.key);
                }}
                className={`shrink-0 px-2 py-1 rounded-[var(--radius-pill)] border text-[11px] font-num transition-colors cursor-pointer ${
                  range === r.key
                    ? "bg-[var(--bg-surface)] text-[var(--text-primary)] border-[var(--border-subtle)]"
                    : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>

          {symbol && (
            <div className="inline-flex items-center gap-1.5 pl-1">
              <span
                className="inline-flex items-center gap-1 text-[10px] font-num text-[var(--text-muted)]"
                title={
                  wsConnected
                    ? "Moomoo WebSocket 实时推送中（毫秒级行情 + 实时 K 线）"
                    : marketSession === "regular"
                      ? `常规盘中自动刷新（${range === "1m" ? "15s" : "30s"}）`
                      : marketSession === "pre"
                        ? "盘前自动刷新（30s）"
                        : "当前非常规交易时段"
                }
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    wsConnected
                      ? "bg-[var(--status-ok)] animate-pulse"
                      : marketSession === "regular"
                        ? "bg-[var(--status-ok)] animate-pulse"
                        : marketSession === "pre" || marketSession === "post"
                          ? "bg-[var(--accent-warn)]"
                          : "bg-[var(--text-muted)]/50"
                  }`}
                />
                <span className={wsConnected ? "text-[var(--status-ok)] font-medium" : ""}>
                  {wsConnected
                    ? "WS LIVE"
                    : marketSession === "regular"
                      ? "LIVE"
                      : marketSession === "pre"
                        ? "盘前"
                        : marketSession === "post"
                          ? "盘后"
                          : "休市"}
                </span>
                {lastUpdatedText && <span className="hidden sm:inline">· {lastUpdatedText}</span>}
              </span>
            </div>
          )}
        </div>
      </div>

      {isIntraday && prevDay && (
        <div className="flex items-center justify-between gap-2 flex-wrap px-1 font-num text-[10px] text-[var(--text-muted)]">
          <div className="flex items-center gap-2.5 flex-wrap">
            <span className="text-[var(--text-secondary)]">前日 {prevDay.date.slice(5)}</span>
            <span>开 {fmtPrice(prevDay.o)}</span>
            <span>高 {fmtPrice(prevDay.h)}</span>
            <span>低 {fmtPrice(prevDay.l)}</span>
            <span>收 {fmtPrice(prevDay.c)}</span>
          </div>
          {regularIntradayBars[0] && prevDay.c > 0 && (
            <span>
              跳空{" "}
              <strong
                className="font-medium"
                style={{
                  color: regularIntradayBars[0].o >= prevDay.c ? "var(--up)" : "var(--down)",
                }}
              >
                {`${regularIntradayBars[0].o >= prevDay.c ? "+" : ""}${(((regularIntradayBars[0].o - prevDay.c) / prevDay.c) * 100).toFixed(2)}%`}
              </strong>
            </span>
          )}
        </div>
      )}

      <div ref={wrapRef} className="group relative select-none">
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
            className={`font-num block ${
              isDragging
                ? "cursor-grabbing"
                : hoveredBpa || hoveredStructure
                  ? "cursor-pointer"
                  : "cursor-grab"
            }`}
            role="img"
            aria-label={`${activeBars.length} 根价格蜡烛图`}
            onPointerDown={(e) => {
              if (e.button !== 0 || activeBars.length <= slotCap) return;
              dragRef.current = {
                startX: e.clientX,
                origStart: start,
                count: slotCap,
                step: geo.step,
                moved: false,
              };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (dragRef.current) {
                const dx = e.clientX - dragRef.current.startX;
                if (Math.abs(dx) > 4) {
                  dragRef.current.moved = true;
                  setIsDragging(true);
                  setHover(null);
                  const deltaBars = Math.round(-dx / Math.max(2, dragRef.current.step));
                  const maxStart = Math.max(0, activeBars.length - dragRef.current.count);
                  const nextStart = Math.max(0, Math.min(maxStart, dragRef.current.origStart + deltaBars));
                  setViewport({
                    start: replayMode && nextStart >= maxStart ? null : nextStart,
                    count: dragRef.current.count,
                  });
                }
                return;
              }
              const rect = e.currentTarget.getBoundingClientRect();
              const x = e.clientX - rect.left;
              const y = e.clientY - rect.top;
              const i = geo.indexFromX(x);
              setHover({ i, x, y });
            }}
            onPointerUp={(e) => {
              if (dragRef.current) {
                if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                  e.currentTarget.releasePointerCapture(e.pointerId);
                }
                const wasMoved = dragRef.current.moved;
                dragRef.current = null;
                setIsDragging(false);
                if (wasMoved) return;
              }
            }}
            onPointerCancel={() => {
              dragRef.current = null;
              setIsDragging(false);
            }}
            onPointerLeave={() => {
              if (!dragRef.current) setHover(null);
            }}
            onClick={() => {
              if (isDragging) return;
              if (hoveredBpa) {
                const k = bpaKeyOf(hoveredBpa.sig);
                setPinnedBpaKey((prev) => (prev === k ? null : k));
                setPinnedStructureKey(null);
              } else if (hoveredStructure) {
                const k = hoveredStructure.key;
                setPinnedStructureKey((prev) => (prev === k ? null : k));
                setPinnedBpaKey(null);
              } else {
                if (pinnedBpaKey) setPinnedBpaKey(null);
                if (pinnedStructureKey) setPinnedStructureKey(null);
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
            {/* Pre-market 60m shaded context zone + 09:30 open vertical divider */}
            {isIntraday && regularStartIdx > start && regularStartIdx <= end && (() => {
              const pmEndIdx = Math.min(n, regularStartIdx - start);
              const dividerX =
                pmEndIdx < n
                  ? (geo.xOf(pmEndIdx - 1) + geo.xOf(pmEndIdx)) / 2
                  : geo.xOf(pmEndIdx - 1) + geo.step / 2;
              const shadeW = Math.max(0, dividerX - PAD_LEFT);
              return (
                <g clipPath={`url(#${clipId})`} pointerEvents="none">
                  <rect
                    x={PAD_LEFT}
                    y={PAD_TOP}
                    width={shadeW}
                    height={geo.priceH}
                    fill="var(--text-muted)"
                    fillOpacity={0.045}
                  />
                  <line
                    x1={dividerX}
                    x2={dividerX}
                    y1={PAD_TOP}
                    y2={geo.volTop + geo.volH}
                    stroke="var(--border-strong)"
                    strokeWidth={0.9}
                    strokeDasharray="3 3"
                    opacity={0.65}
                  />
                  {shadeW >= 34 && (
                    <text
                      x={PAD_LEFT + 6}
                      y={PAD_TOP + 11}
                      fontSize={8.5}
                      fill="var(--text-muted)"
                      opacity={0.75}
                    >
                      盘前 60m
                    </text>
                  )}
                  <text
                    x={dividerX + 4}
                    y={PAD_TOP + 11}
                    fontSize={8.5}
                    fill="var(--text-muted)"
                    opacity={0.8}
                  >
                    开盘
                  </text>
                </g>
              );
            })()}

            {/* Yesterday's Close (YC) & High/Low (YH/YL) faint reference lines on intraday */}
            {isIntraday && prevDay && (
              <g clipPath={`url(#${clipId})`} pointerEvents="none">
                {prevDay.c >= geo.lo && prevDay.c <= geo.hi && (
                  <g>
                    <line
                      x1={PAD_LEFT}
                      x2={PAD_LEFT + geo.plotW}
                      y1={geo.yOf(prevDay.c)}
                      y2={geo.yOf(prevDay.c)}
                      stroke="var(--text-muted)"
                      strokeWidth={0.9}
                      strokeDasharray="3 4"
                      opacity={0.45}
                    />
                    <text
                      x={PAD_LEFT + 4}
                      y={geo.yOf(prevDay.c) - 3}
                      fontSize={8.5}
                      fill="var(--text-muted)"
                      opacity={0.78}
                    >
                      {`昨收 ${fmtPrice(prevDay.c)}`}
                    </text>
                  </g>
                )}
                {prevDay.h >= geo.lo && prevDay.h <= geo.hi && (
                  <g>
                    <line
                      x1={PAD_LEFT}
                      x2={PAD_LEFT + geo.plotW * 0.22}
                      y1={geo.yOf(prevDay.h)}
                      y2={geo.yOf(prevDay.h)}
                      stroke="var(--up)"
                      strokeWidth={0.75}
                      strokeDasharray="2 3"
                      opacity={0.35}
                    />
                    <text
                      x={PAD_LEFT + 4}
                      y={geo.yOf(prevDay.h) - 2}
                      fontSize={8}
                      fill="var(--up)"
                      opacity={0.62}
                    >
                      {`昨高 ${fmtPrice(prevDay.h)}`}
                    </text>
                  </g>
                )}
                {prevDay.l >= geo.lo && prevDay.l <= geo.hi && (
                  <g>
                    <line
                      x1={PAD_LEFT}
                      x2={PAD_LEFT + geo.plotW * 0.22}
                      y1={geo.yOf(prevDay.l)}
                      y2={geo.yOf(prevDay.l)}
                      stroke="var(--down)"
                      strokeWidth={0.75}
                      strokeDasharray="2 3"
                      opacity={0.35}
                    />
                    <text
                      x={PAD_LEFT + 4}
                      y={geo.yOf(prevDay.l) + 9}
                      fontSize={8}
                      fill="var(--down)"
                      opacity={0.62}
                    >
                      {`昨低 ${fmtPrice(prevDay.l)}`}
                    </text>
                  </g>
                )}
              </g>
            )}

            {/* Horizontal grid + right-hand price axis (auto-suppresses labels colliding with POC/BPA) */}
            {geo.ticks.map((t) => {
              const collidesPoc =
                structureOverlay?.poc && Math.abs(t.y - structureOverlay.poc.y) < 13;
              const collidesBpa = activeBpaDetail?.levels.some(
                (lv) => Math.abs(t.y - lv.pillY) < 13,
              );
              return (
                <g key={t.value}>
                  <line
                    x1={PAD_LEFT}
                    x2={PAD_LEFT + geo.plotW}
                    y1={t.y}
                    y2={t.y}
                    stroke="var(--border-subtle)"
                    strokeWidth={1}
                  />
                  {!collidesPoc && !collidesBpa && (
                    <text
                      x={PAD_LEFT + geo.plotW + 6}
                      y={t.y + 3}
                      fontSize={10}
                      fill="var(--text-muted)"
                    >
                      {fmtPrice(t.value)}
                    </text>
                  )}
                </g>
              );
            })}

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
                  const active = hoveredStructure?.key === b.key || pinnedStructureKey === b.key;
                  const isMit = b.status === "mitigated";
                  const baseOp = active
                    ? b.isHtf
                      ? 0.08
                      : 0.11
                    : b.fillOpacity;
                  const edgeOp = active ? 0.52 : b.strokeOpacity;
                  const hatchId = b.color === "var(--up)" ? obHatchUpId : obHatchDownId;
                  const dash = isMit
                    ? "2 3"
                    : b.isHtf
                      ? "4 3"
                      : b.isFvg
                        ? "3 3"
                        : undefined;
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
                      {!b.isFvg && !isMit && (
                        <rect
                          x={b.xStart}
                          y={b.rectY}
                          width={b.bandW}
                          height={b.rectH}
                          rx={2}
                          fill={`url(#${hatchId})`}
                          fillOpacity={active ? 0.3 : b.isHtf ? 0.09 : b.inWindow ? 0.16 : 0.1}
                        />
                      )}
                      <line
                        x1={b.xStart}
                        x2={b.xEnd}
                        y1={b.rectY}
                        y2={b.rectY}
                        stroke={b.color}
                        strokeOpacity={edgeOp}
                        strokeWidth={active ? 1 : 0.65}
                        strokeDasharray={dash}
                      />
                      <line
                        x1={b.xStart}
                        x2={b.xEnd}
                        y1={b.rectY + b.rectH}
                        y2={b.rectY + b.rectH}
                        stroke={b.color}
                        strokeOpacity={edgeOp}
                        strokeWidth={active ? 1 : 0.65}
                        strokeDasharray={dash}
                      />
                      {isMit && (
                        <line
                          x1={b.xEnd}
                          x2={b.xEnd}
                          y1={b.rectY}
                          y2={b.rectY + b.rectH}
                          stroke={b.color}
                          strokeOpacity={0.35}
                          strokeWidth={1}
                          strokeDasharray="2 2"
                        />
                      )}
                    </g>
                  );
                })}

                {structureOverlay.poc && (
                  <line
                    x1={structureOverlay.poc.xStart}
                    x2={structureOverlay.xEnd}
                    y1={structureOverlay.poc.y}
                    y2={structureOverlay.poc.y}
                    stroke="#f59e0b"
                    strokeWidth={
                      hoveredStructure?.key === "poc" || pinnedStructureKey === "poc" ? 1.4 : 0.95
                    }
                    strokeDasharray="5 4"
                    opacity={
                      hoveredStructure?.key === "poc" || pinnedStructureKey === "poc"
                        ? 0.9
                        : structureOverlay.poc.isHtf
                          ? 0.38
                          : 0.58
                    }
                  />
                )}

                {/* Off-screen HTF daily ICT directional hints on intraday charts */}
                {structureOverlay.edgeHints.map((hint) => (
                  <text
                    key={`${hint.side}-${hint.label}`}
                    x={structureOverlay.xEnd - 4}
                    y={hint.side === "top" ? PAD_TOP + 10 : geo.priceBottom - 4}
                    textAnchor="end"
                    fontSize={8.5}
                    fill={hint.color}
                    opacity={0.62}
                  >
                    {hint.label}
                  </text>
                ))}

                {/* Replay blind simulation entry/stop marker lines */}
                {replayMode && simTrade && simTrade.entryPrice >= geo.lo && simTrade.entryPrice <= geo.hi && (
                  <g>
                    <line
                      x1={PAD_LEFT}
                      x2={structureOverlay.xEnd}
                      y1={geo.yOf(simTrade.entryPrice)}
                      y2={geo.yOf(simTrade.entryPrice)}
                      stroke="var(--accent-brand)"
                      strokeWidth={1.1}
                      strokeDasharray="4 3"
                      opacity={0.85}
                    />
                    {simTrade.stopPrice >= geo.lo && simTrade.stopPrice <= geo.hi && (
                      <line
                        x1={PAD_LEFT}
                        x2={structureOverlay.xEnd}
                        y1={geo.yOf(simTrade.stopPrice)}
                        y2={geo.yOf(simTrade.stopPrice)}
                        stroke="var(--down)"
                        strokeWidth={0.9}
                        strokeDasharray="2 3"
                        opacity={0.6}
                      />
                    )}
                  </g>
                )}
              </g>
            )}

            {/* Candles (pre-market bars rendered muted so regular session stands out) */}
            {view.map((b, i) => {
              const isPremarket = isIntraday && start + i < regularStartIdx;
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
                    opacity={isPremarket ? 0.42 : 0.75}
                  />
                  <rect
                    x={x - geo.bodyW / 2}
                    y={top}
                    width={geo.bodyW}
                    height={bodyH}
                    fill={color}
                    opacity={isPremarket ? 0.48 : 0.92}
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
                fontWeight={structureOverlay.poc.isHtf ? 600 : 700}
                fill="#d97706"
                opacity={structureOverlay.poc.isHtf ? 0.72 : 1}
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

        {/* Ultra-compact translucent OHLC + structural-zone tooltip */}
        {hover && ((!isHoverInRightMargin && hovered) || hoveredStructure) && (
          <div
            className="pointer-events-none absolute z-10 rounded-[var(--radius-control)] border px-1.5 py-1 font-num text-[10px] leading-[1.35] whitespace-nowrap space-y-1"
            style={{
              left:
                hover.x > width * 0.55
                  ? Math.max(8, hover.x - 126)
                  : Math.min(Math.max(hover.x + 12, 8), Math.max(8, width - 132)),
              top: 6,
              backgroundColor: "color-mix(in srgb, var(--bg-surface) 34%, transparent)",
              borderColor: "color-mix(in srgb, var(--border-strong) 32%, transparent)",
              backdropFilter: "blur(2.5px)",
              WebkitBackdropFilter: "blur(2.5px)",
            }}
          >
            {!isHoverInRightMargin && hovered && (
              <div>
                <div className="text-[9.5px] text-[var(--text-muted)] mb-0.5">
                  {isIntraday ? formatTimestampInTz(hovered.t, timezone) : hovered.t}
                </div>
                <div className="grid grid-cols-[auto_auto] gap-x-2 gap-y-0">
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
                    ? "pt-1 border-t border-[var(--border-subtle)]/60 space-y-0.5"
                    : "space-y-0.5"
                }
              >
                <div className="flex items-center gap-1 font-semibold text-[10px]">
                  <span
                    className="inline-block w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: hoveredStructure.color }}
                  />
                  <span style={{ color: hoveredStructure.color }}>{hoveredStructure.title}</span>
                </div>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[var(--text-muted)]">区间</span>
                  <span className="text-[var(--text-primary)] font-medium">
                    {hoveredStructure.rangeText}
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[var(--text-muted)]">距现价</span>
                  <span style={{ color: hoveredStructure.color }}>
                    {`${hoveredStructure.distPct >= 0 ? "+" : ""}${hoveredStructure.distPct.toFixed(1)}%`}
                  </span>
                </div>
                <div className="text-[9.5px] text-[var(--text-muted)]">
                  {hoveredStructure.meta}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Hover-only subtle zoom controls tucked in bottom-left */}
        {(activeBars.length > 24 || replayMode) && geo && (
          <div className="opacity-0 group-hover:opacity-100 transition-opacity absolute left-2 bottom-7 z-10 inline-flex items-center gap-0.5 p-0.5 rounded-[var(--radius-control)] border border-[var(--border-subtle)]/80 bg-[var(--bg-surface)]/85 backdrop-blur-sm shadow-sm">
            <button
              type="button"
              title="放大视野（可按住拖动）"
              onClick={(e) => {
                e.stopPropagation();
                const baseCap = Number.isFinite(slotCap) ? slotCap : n;
                const nextCount = Math.max(20, Math.round(baseCap * 0.72));
                const followEdge = viewport?.start === null || end >= activeBars.length;
                const nextStart = followEdge ? null : Math.max(0, end - nextCount);
                setViewport({ start: nextStart, count: nextCount });
              }}
              className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <ZoomIn className="w-3 h-3" />
            </button>
            <button
              type="button"
              title="缩小视野"
              onClick={(e) => {
                e.stopPropagation();
                const baseCap = Number.isFinite(slotCap) ? slotCap : n;
                const maxCap = replayMode ? Math.max(120, activeBars.length) : activeBars.length;
                const nextCount = Math.min(maxCap, Math.round(baseCap * 1.38));
                if (!replayMode && nextCount >= activeBars.length) {
                  setViewport(null);
                } else {
                  const followEdge = viewport?.start === null || end >= activeBars.length;
                  const nextStart = followEdge ? null : Math.max(0, end - nextCount);
                  setViewport({ start: nextStart, count: nextCount });
                }
              }}
              className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <ZoomOut className="w-3 h-3" />
            </button>
          </div>
        )}
      </div>

      {/* Compact single-row Bar Replay scrubber below chart */}
      {replayMode && replaySnapshot && activeBars.length > 0 && (
        <ReplayControls
          isIntraday={isIntraday}
          currentIndex={replayIndex}
          minIndex={replayMinIndex}
          maxIndex={replayMaxIndex}
          currentLabel={
            isIntraday
              ? formatTimestampInTz(activeBars[activeBars.length - 1].t, timezone)
              : activeBars[activeBars.length - 1].t
          }
          currentClose={activeBars[activeBars.length - 1].c}
          isPlaying={replayPlaying}
          speedMs={replaySpeedMs}
          structure={replaySnapshot.structure}
          structureCn={replaySnapshot.structureCn}
          simTrade={simTrade}
          onTogglePlay={() => {
            setReplayPlaying((p) => {
              if (!p) resumeFollowLatest();
              return !p;
            });
          }}
          onStep={(delta) => {
            setReplayPlaying(false);
            resumeFollowLatest();
            setReplayIndex((p) => Math.max(replayMinIndex, Math.min(replayMaxIndex, p + delta)));
          }}
          onSeek={(idx) => {
            setReplayPlaying(false);
            resumeFollowLatest();
            setReplayIndex(Math.max(replayMinIndex, Math.min(replayMaxIndex, idx)));
          }}
          onChangeSpeed={setReplaySpeedMs}
          onReset={() => {
            setReplayPlaying(false);
            setViewport(null);
            setReplayIndex(
              isIntraday ? Math.min(regularStartIdx, rawBars.length - 1) : replayMinIndex,
            );
            setSimTrade(null);
          }}
          onExit={exitReplay}
          onMarkSimTrade={(direction) => {
            const cur = activeBars[activeBars.length - 1];
            const stopPct = isIntraday ? 0.008 : 0.03;
            const stopPrice =
              direction === "long" ? cur.c * (1 - stopPct) : cur.c * (1 + stopPct);
            setSimTrade({
              direction,
              entryIndex: activeBars.length - 1,
              entryPrice: cur.c,
              stopPrice,
            });
          }}
          onClearSimTrade={() => setSimTrade(null)}
        />
      )}

      {/* Unified single bottom inspector slot: structure detail OR BPA HUD (never stacked) */}
      {selectedStructureDetail && (
        <StructureDetailPanel
          detail={selectedStructureDetail}
          onClose={() => setPinnedStructureKey(null)}
        />
      )}

      {!selectedStructureDetail && bpaOverlay && bpaOverlay.length > 0 && (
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
                    {isIntraday && activeBpa.sig.kind === "h2"
                      ? "日内 H2 顺势回踩"
                      : isIntraday && activeBpa.sig.kind === "l2"
                        ? "日内 L2 顺势反抽"
                        : BPA_KIND_META[activeBpa.sig.kind].title}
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
                    ? formatIntradayAxis(item.sig.t, timezone, isMultiDayIntraday)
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
