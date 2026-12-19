import { type StockBar, useStockDailyBars, useStockIntraday } from "@/features/stock-detail/api";
import { formatTimestampInTz } from "@/shared/lib/format";
import { useUrlParam } from "@/shared/lib/urlState";
import {
  type ChartDrawing,
  type DrawingAnchor,
  useChartDrawingsStore,
} from "@/shared/stores/chartDrawings";
import { type TimezoneMode, usePreferencesStore } from "@/shared/stores/preferences";
import { Skeleton } from "@/shared/ui";
import { ArrowUpRight, Minus, Ruler, Trash2, TrendingUp } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";

type DrawingTool = "pointer" | "hline" | "trendline" | "arrow" | "measure";
const EMPTY_DRAWINGS: ChartDrawing[] = [];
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

const INK_STROKE = "var(--text-primary)";

const PAD_TOP = 10;
const PAD_RIGHT = 52;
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

interface PriceChartProps {
  symbol?: string;
  bars: StockBar[];
  barsPending?: boolean;
  targetBuy?: number;
  stopLoss?: number;
  height?: number;
}

export function PriceChart({
  symbol = "",
  bars,
  barsPending = false,
  targetBuy,
  stopLoss,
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
    snapped?: boolean;
  } | null>(null);
  const [wrapRef, width] = useContainerWidth<HTMLDivElement>();
  const [tool, setTool] = useState<DrawingTool>("pointer");
  const [draftP1, setDraftP1] = useState<DrawingAnchor | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const clipId = useId();
  const arrowMarkerId = useId();

  const symbolKey = symbol.trim().toUpperCase();
  const scope = isIntraday ? "intraday" : "daily";
  const allDrawings = useChartDrawingsStore((s) => s.bySymbol[symbolKey] ?? EMPTY_DRAWINGS);
  const hiddenMAs = useChartDrawingsStore((s) => s.hiddenMAs ?? EMPTY_MAS);
  const toggleMA = useChartDrawingsStore((s) => s.toggleMA);
  const addDrawing = useChartDrawingsStore((s) => s.addDrawing);
  const removeDrawing = useChartDrawingsStore((s) => s.removeDrawing);
  const clearDrawings = useChartDrawingsStore((s) => s.clearDrawings);

  const visibleDrawings = useMemo(
    () => allDrawings.filter((d) => d.kind === "hline" || d.scope === scope),
    [allDrawings, scope],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setDraftP1(null);
        setTool("pointer");
        setSelectedId(null);
      } else if ((e.key === "Delete" || e.key === "Backspace") && selectedId && symbolKey) {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA") return;
        removeDrawing(symbolKey, selectedId);
        setSelectedId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedId, symbolKey, removeDrawing]);

  const closes = useMemo(() => activeBars.map((b) => b.c), [activeBars]);

  // Averages are computed over the FULL series then sliced, so a 1M view still
  // shows a properly warmed-up MA200 instead of a truncated one.
  const allOverlays = useMemo(
    () =>
      EMA_SPECS.map((spec) => ({
        ...spec,
        series: spec.span === 50 ? smaSeries(closes, 50) : emaSeries(closes, spec.span),
      })),
    [closes],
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

    const totalSlots = isFullSession ? 78 : range === "1m" ? Math.max(n, 100) + 20 : n;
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

    const volMax = view.reduce((m, b) => Math.max(m, b.v), 0) || 1;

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

  const xForAnchor = (t: string): number | null => {
    if (!geo) return null;
    const idx = resolveBarIndex(t);
    if (idx === null) return null;
    return geo.xOf(idx - start);
  };

  const snapPrice = (
    y: number,
    bar: StockBar | undefined,
    disableSnap = false,
  ): { price: number; y: number; snapped: boolean } => {
    if (!geo) return { price: 0, y, snapped: false };
    const rawPrice = Number(geo.priceFromY(y).toFixed(2));
    if (disableSnap) return { price: rawPrice, y, snapped: false };

    const SNAP_PX = 8;
    // Priority 1: existing horizontal lines & personal plan lines
    let bestPrice: number | null = null;
    let bestDist = SNAP_PX + 0.001;

    const linePrices: number[] = [];
    for (const d of visibleDrawings) {
      if (d.kind === "hline") linePrices.push(d.price);
    }
    for (const pl of geo.planLines) {
      linePrices.push(pl.value);
    }
    for (const lp of linePrices) {
      const dist = Math.abs(geo.yOf(lp) - y);
      if (dist < bestDist) {
        bestDist = dist;
        bestPrice = lp;
      }
    }
    if (bestPrice !== null) {
      return {
        price: Number(bestPrice.toFixed(2)),
        y: geo.yOf(bestPrice),
        snapped: true,
      };
    }

    // Priority 2: hovered candle OHLC
    if (bar) {
      for (const cp of [bar.h, bar.l, bar.c, bar.o]) {
        const dist = Math.abs(geo.yOf(cp) - y);
        if (dist < bestDist) {
          bestDist = dist;
          bestPrice = cp;
        }
      }
      if (bestPrice !== null) {
        return {
          price: Number(bestPrice.toFixed(2)),
          y: geo.yOf(bestPrice),
          snapped: true,
        };
      }
    }

    return { price: rawPrice, y, snapped: false };
  };

  const handleChartClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!geo || !symbolKey) return;
    if (tool === "pointer") {
      setSelectedId(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const i = geo.indexFromX(x);
    const bar = view[i];
    if (!bar) return;
    const { price } = snapPrice(y, bar, e.shiftKey);
    const id = `${tool}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

    if (tool === "hline") {
      addDrawing(symbolKey, { id, kind: "hline", price });
      setSelectedId(null);
      setTool("pointer");
      return;
    }

    if (tool === "arrow") {
      const midY = (geo.yOf(bar.h) + geo.yOf(bar.l)) / 2;
      const dir: "up" | "down" = y >= midY ? "up" : "down";
      addDrawing(symbolKey, {
        id,
        kind: "arrow",
        scope,
        t: bar.t,
        price: dir === "up" ? bar.l : bar.h,
        dir,
      });
      setSelectedId(null);
      setTool("pointer");
      return;
    }

    const anchor: DrawingAnchor = { t: bar.t, price };
    if (!draftP1) {
      setDraftP1(anchor);
      return;
    }
    addDrawing(symbolKey, {
      id,
      kind: tool,
      scope,
      p1: draftP1,
      p2: anchor,
    });
    setDraftP1(null);
    setSelectedId(null);
    setTool("pointer");
  };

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
          {symbolKey && (
            <div className="flex items-center gap-0.5 p-0.5 rounded-[var(--radius-control)] bg-[var(--bg-elevated)]">
              {(
                [
                  { key: "hline", label: "水平线", icon: Minus },
                  { key: "trendline", label: "趋势线", icon: TrendingUp },
                  { key: "arrow", label: "箭头", icon: ArrowUpRight },
                  { key: "measure", label: "选区", icon: Ruler },
                ] as const
              ).map(({ key, label, icon: Icon }) => (
                <button
                  key={key}
                  type="button"
                  title={tool === key ? `取消${label}` : label}
                  onClick={() => {
                    setTool((cur) => (cur === key ? "pointer" : key));
                    setDraftP1(null);
                  }}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-[var(--radius-pill)] border text-[11px] transition-colors cursor-pointer ${
                    tool === key
                      ? "bg-[var(--bg-surface)] text-[var(--accent-brand)] border-[var(--border-subtle)] font-medium"
                      : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                  }`}
                >
                  <Icon className="w-3 h-3" />
                  <span className="hidden sm:inline">{label}</span>
                </button>
              ))}
              {selectedId && (
                <button
                  type="button"
                  onClick={() => {
                    removeDrawing(symbolKey, selectedId);
                    setSelectedId(null);
                  }}
                  title="删除选中画线 (Delete)"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-[var(--radius-pill)] text-[11px] text-[var(--status-danger)] hover:bg-[var(--bg-surface)] cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              )}
              {visibleDrawings.length > 0 && !selectedId && (
                <button
                  type="button"
                  onClick={() => {
                    clearDrawings(symbolKey);
                    setSelectedId(null);
                  }}
                  title="清空当前标的画线"
                  className="inline-flex items-center gap-1 px-1.5 py-1 rounded-[var(--radius-pill)] text-[10px] font-num text-[var(--text-muted)] hover:text-[var(--status-danger)] cursor-pointer"
                >
                  清空({visibleDrawings.length})
                </button>
              )}
            </div>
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
        {tool !== "pointer" && (
          <div className="pointer-events-none absolute left-2 bottom-7 z-10 rounded-[var(--radius-pill)] border border-[var(--accent-brand-border)]/60 bg-[var(--bg-surface)]-[2px] px-2 py-0.5 text-[10px] text-[var(--accent-brand)]/90">
            {tool === "hline"
              ? "点击图表放置水平虚线 · 自动吸附 K 线与已有线（Shift 禁用）"
              : tool === "arrow"
                ? "点击 K 线上下方放置指向箭头（ESC 取消）"
                : !draftP1
                  ? `点击确定${tool === "trendline" ? "趋势线" : "选区"}起点 · 自动吸附（Shift 禁用）`
                  : `已定起点 ${draftP1.price.toFixed(2)}，点击确定终点`}
          </div>
        )}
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
            className={`font-num block ${tool !== "pointer" ? "cursor-crosshair" : ""}`}
            role="img"
            aria-label={`${activeBars.length} 根价格蜡烛图`}
            onPointerDown={handleChartClick}
            onPointerMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const x = e.clientX - rect.left;
              const rawY = e.clientY - rect.top;
              const i = geo.indexFromX(x);
              if (tool === "hline" || tool === "trendline" || tool === "measure") {
                const { y, snapped } = snapPrice(rawY, view[i], e.shiftKey);
                setHover({ i, x, y, snapped });
              } else {
                setHover({ i, x, y: rawY, snapped: false });
              }
            }}
            onPointerLeave={() => setHover(null)}
          >
            <defs>
              <clipPath id={clipId}>
                <rect x={PAD_LEFT} y={PAD_TOP} width={geo.plotW} height={geo.priceH} />
              </clipPath>
              <marker
                id={arrowMarkerId}
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill={INK_STROKE} fillOpacity={0.78} />
              </marker>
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
              const h = Math.max(0.5, (b.v / geo.volMax) * geo.volH);
              return (
                <rect
                  key={`v-${b.t}-${i}`}
                  x={geo.xOf(i) - geo.bodyW / 2}
                  y={geo.volTop + geo.volH - h}
                  width={geo.bodyW}
                  height={h}
                  fill={up ? "var(--up)" : "var(--down)"}
                  opacity={0.22}
                />
              );
            })}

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

            {/* User-drawn annotations (horizontal dashed, trendline solid, single-click arrow, measure) */}
            <g clipPath={`url(#${clipId})`}>
              {visibleDrawings.map((d: ChartDrawing) => {
                const isSel = d.id === selectedId;
                const stroke = INK_STROKE;
                const strokeOpacity = isSel ? 0.92 : 0.72;
                if (d.kind === "hline") {
                  const y = geo.yOf(d.price);
                  return (
                    <g
                      key={d.id}
                      className="cursor-pointer"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        setSelectedId(d.id);
                      }}
                    >
                      <line
                        x1={PAD_LEFT}
                        x2={PAD_LEFT + geo.plotW}
                        y1={y}
                        y2={y}
                        stroke="transparent"
                        strokeWidth={10}
                      />
                      <line
                        x1={PAD_LEFT}
                        x2={PAD_LEFT + geo.plotW}
                        y1={y}
                        y2={y}
                        stroke={stroke}
                        strokeOpacity={strokeOpacity}
                        strokeWidth={isSel ? 2 : 1.3}
                        strokeDasharray="5 3"
                      />
                    </g>
                  );
                }

                if (d.kind === "arrow") {
                  if (!("t" in d)) return null;
                  const ax = xForAnchor(d.t);
                  if (ax === null) return null;
                  const anchorY = geo.yOf(d.price);
                  const tipY = d.dir === "up" ? anchorY + 10 : anchorY - 10;
                  const tailY = d.dir === "up" ? tipY + 16 : tipY - 16;
                  return (
                    <g
                      key={d.id}
                      className="cursor-pointer"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        setSelectedId(d.id);
                      }}
                    >
                      <line
                        x1={ax}
                        y1={tailY}
                        x2={ax}
                        y2={tipY}
                        stroke="transparent"
                        strokeWidth={12}
                      />
                      <line
                        x1={ax}
                        y1={tailY}
                        x2={ax}
                        y2={tipY}
                        stroke={stroke}
                        strokeOpacity={strokeOpacity}
                        strokeWidth={isSel ? 2.2 : 1.6}
                        markerEnd={`url(#${arrowMarkerId})`}
                      />
                    </g>
                  );
                }

                const x1 = xForAnchor(d.p1.t);
                const x2 = xForAnchor(d.p2.t);
                if (x1 === null || x2 === null) return null;
                const y1 = geo.yOf(d.p1.price);
                const y2 = geo.yOf(d.p2.price);

                if (d.kind === "trendline") {
                  return (
                    <g
                      key={d.id}
                      className="cursor-pointer"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        setSelectedId(d.id);
                      }}
                    >
                      <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="transparent" strokeWidth={12} />
                      <line
                        x1={x1}
                        y1={y1}
                        x2={x2}
                        y2={y2}
                        stroke={stroke}
                        strokeOpacity={strokeOpacity}
                        strokeWidth={isSel ? 2.2 : 1.5}
                      />
                    </g>
                  );
                }

                // Measure box
                const pct = d.p1.price > 0 ? ((d.p2.price - d.p1.price) / d.p1.price) * 100 : 0;
                const diff = d.p2.price - d.p1.price;
                const up = diff >= 0;
                const boxColor = isSel ? "var(--accent-warn)" : up ? "var(--up)" : "var(--down)";
                const rx = Math.min(x1, x2);
                const ry = Math.min(y1, y2);
                const rw = Math.max(2, Math.abs(x2 - x1));
                const rh = Math.max(2, Math.abs(y2 - y1));
                const i1 = resolveBarIndex(d.p1.t) ?? 0;
                const i2 = resolveBarIndex(d.p2.t) ?? 0;
                const barsCnt = Math.abs(i2 - i1) + 1;

                return (
                  <g
                    key={d.id}
                    className="cursor-pointer"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      setSelectedId(d.id);
                    }}
                  >
                    <rect
                      x={rx}
                      y={ry}
                      width={rw}
                      height={rh}
                      fill={boxColor}
                      fillOpacity={0.1}
                      stroke={boxColor}
                      strokeWidth={isSel ? 1.8 : 1}
                      strokeDasharray="3 3"
                    />
                    <text
                      x={rx + rw / 2}
                      y={Math.max(PAD_TOP + 12, ry - 4)}
                      textAnchor="middle"
                      fontSize={10}
                      fontWeight={600}
                      fill={boxColor}
                    >
                      {`${up ? "+" : ""}${pct.toFixed(2)}% (${up ? "+" : ""}${diff.toFixed(2)}) · ${barsCnt}K`}
                    </text>
                  </g>
                );
              })}

              {/* Live drawing preview */}
              {hover && tool === "hline" && (
                <line
                  x1={PAD_LEFT}
                  x2={PAD_LEFT + geo.plotW}
                  y1={hover.y}
                  y2={hover.y}
                  stroke={INK_STROKE}
                  strokeOpacity={0.55}
                  strokeWidth={1.2}
                  strokeDasharray="5 3"
                />
              )}
              {hover &&
                tool === "arrow" &&
                view[hover.i] &&
                (() => {
                  const b = view[hover.i];
                  const ax = geo.xOf(hover.i);
                  const midY = (geo.yOf(b.h) + geo.yOf(b.l)) / 2;
                  const dir = hover.y >= midY ? "up" : "down";
                  const tipY = dir === "up" ? geo.yOf(b.l) + 10 : geo.yOf(b.h) - 10;
                  const tailY = dir === "up" ? tipY + 16 : tipY - 16;
                  return (
                    <line
                      x1={ax}
                      y1={tailY}
                      x2={ax}
                      y2={tipY}
                      stroke={INK_STROKE}
                      strokeOpacity={0.65}
                      strokeWidth={1.6}
                      markerEnd={`url(#${arrowMarkerId})`}
                    />
                  );
                })()}
              {hover &&
                draftP1 &&
                (tool === "trendline" || tool === "measure") &&
                (() => {
                  const x1 = xForAnchor(draftP1.t);
                  if (x1 === null) return null;
                  const y1 = geo.yOf(draftP1.price);
                  const x2 = geo.xOf(hover.i);
                  const y2 = hover.y;
                  if (tool === "trendline") {
                    return (
                      <line
                        x1={x1}
                        y1={y1}
                        x2={x2}
                        y2={y2}
                        stroke={INK_STROKE}
                        strokeOpacity={0.65}
                        strokeWidth={1.5}
                      />
                    );
                  }
                  const p2Price = geo.priceFromY(y2);
                  const pct =
                    draftP1.price > 0 ? ((p2Price - draftP1.price) / draftP1.price) * 100 : 0;
                  const up = p2Price >= draftP1.price;
                  return (
                    <g pointerEvents="none">
                      <rect
                        x={Math.min(x1, x2)}
                        y={Math.min(y1, y2)}
                        width={Math.max(2, Math.abs(x2 - x1))}
                        height={Math.max(2, Math.abs(y2 - y1))}
                        fill={up ? "var(--up)" : "var(--down)"}
                        fillOpacity={0.12}
                        stroke={up ? "var(--up)" : "var(--down)"}
                        strokeDasharray="3 3"
                      />
                      <text
                        x={(x1 + x2) / 2}
                        y={Math.max(PAD_TOP + 12, Math.min(y1, y2) - 4)}
                        textAnchor="middle"
                        fontSize={10}
                        fontWeight={600}
                        fill={up ? "var(--up)" : "var(--down)"}
                      >
                        {`${up ? "+" : ""}${pct.toFixed(2)}%`}
                      </text>
                    </g>
                  );
                })()}

              {/* Magnetic snap indicator */}
              {hover?.snapped &&
                (tool === "hline" || tool === "trendline" || tool === "measure") && (
                  <circle
                    cx={geo.xOf(hover.i)}
                    cy={hover.y}
                    r={4}
                    fill="var(--bg-surface)"
                    stroke={INK_STROKE}
                    strokeWidth={1.6}
                    pointerEvents="none"
                  />
                )}
            </g>

            {/* Right-axis price labels for horizontal drawings */}
            {visibleDrawings.map((d) => {
              if (d.kind !== "hline") return null;
              const y = geo.yOf(d.price);
              if (y < PAD_TOP || y > geo.priceBottom) return null;
              const isSel = d.id === selectedId;
              return (
                <text
                  key={`lbl-${d.id}`}
                  x={PAD_LEFT + geo.plotW + 6}
                  y={y + 3}
                  fontSize={9}
                  fontWeight={600}
                  fill={INK_STROKE}
                  fillOpacity={isSel ? 0.92 : 0.72}
                >
                  {fmtPrice(d.price)}
                </text>
              );
            })}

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

        {/* OHLC tooltip — hidden during active drawing so it doesn't obscure placement */}
        {hovered && hover && tool === "pointer" && (
          <div
            className="pointer-events-none absolute z-10 rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-2 shadow-[var(--shadow-card)] font-num text-[11px] leading-relaxed whitespace-nowrap"
            style={{
              left: Math.min(Math.max(hover.x + 14, 8), Math.max(8, width - 168)),
              top: 8,
            }}
          >
            <div className="text-[var(--text-muted)] mb-0.5">
              {isIntraday ? formatTimestampInTz(hovered.t, timezone) : hovered.t}
            </div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-0.5">
              <span className="text-[var(--text-muted)]">开</span>
              <span className="text-right text-[var(--text-primary)]">{hovered.o.toFixed(2)}</span>
              <span className="text-[var(--text-muted)]">高</span>
              <span className="text-right text-[var(--text-primary)]">{hovered.h.toFixed(2)}</span>
              <span className="text-[var(--text-muted)]">低</span>
              <span className="text-right text-[var(--text-primary)]">{hovered.l.toFixed(2)}</span>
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
      </div>
    </div>
  );
}
