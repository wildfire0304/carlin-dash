import type { SectorConstituent, SectorDetail } from "@/features/sectors/api";
import { formatPrice, formatSignedPct } from "@/shared/lib/format";
import { type ColorScheme, type ThemeMode, usePreferencesStore } from "@/shared/stores/preferences";
import { hierarchy, treemap, treemapSquarify } from "d3-hierarchy";
import { useEffect, useMemo, useRef, useState } from "react";

export type HeatmapMetric = "change_pct" | "ret_1w_pct" | "ret_1m_pct" | "drawdown_52w_pct";
export type WeightMode = "balanced" | "mcap" | "equal";

interface LeafNodeData {
  name: string;
  constituent?: SectorConstituent;
  value?: number;
  children?: LeafNodeData[];
}

function getMetricValue(c: SectorConstituent, metric: HeatmapMetric): number {
  const raw = c[metric];
  return raw === null || raw === undefined ? 0 : raw;
}

function getSectorMetricValue(s: SectorDetail, metric: HeatmapMetric): number | null {
  if (metric === "change_pct") return s.avg_change_pct;
  if (metric === "ret_1w_pct") return s.avg_ret_1w_pct ?? null;
  if (metric === "ret_1m_pct") return s.avg_ret_1m_pct ?? null;
  return s.avg_drawdown_52w_pct;
}

function getWeightValue(c: SectorConstituent, mode: WeightMode): number {
  if (mode === "equal") return 1;
  const cap = c.market_cap && c.market_cap > 0 ? c.market_cap : 15_000_000_000;
  if (mode === "mcap") return cap;
  return Math.sqrt(cap);
}

function formatMarketCap(cap: number | null | undefined): string {
  if (!cap || cap <= 0) return "—";
  if (cap >= 1e12) return `$${(cap / 1e12).toFixed(2)}T`;
  if (cap >= 1e9) return `$${(cap / 1e9).toFixed(1)}B`;
  return `$${(cap / 1e6).toFixed(0)}M`;
}

/** Monotonic financial color scale: soft/light tint for small moves -> deep rich color for big moves */
function getTileColors(
  val: number,
  metric: HeatmapMetric,
  scheme: ColorScheme,
  theme: ThemeMode,
): { bg: string; text: string } {
  const cap = metric === "drawdown_52w_pct" ? 40 : metric === "ret_1m_pct" ? 20 : 8;
  const norm = Math.max(-1, Math.min(1, val / cap));
  const abs = Math.abs(norm);

  if (abs < 0.06) {
    return theme === "dark"
      ? { bg: "#1e2433", text: "#94a3b8" }
      : { bg: "#f1f5f9", text: "#475569" };
  }

  const isUp = val >= 0;
  const useRed = (isUp && scheme === "cn") || (!isUp && scheme === "us");

  if (theme === "light") {
    if (useRed) {
      if (abs < 0.28) return { bg: "#ffe4e6", text: "#be123c" };
      if (abs < 0.6) return { bg: "#fb7185", text: "#ffffff" };
      return { bg: "#be123c", text: "#ffffff" };
    }
    if (abs < 0.28) return { bg: "#d1fae5", text: "#047857" };
    if (abs < 0.6) return { bg: "#34d399", text: "#064e3b" };
    return { bg: "#047857", text: "#ffffff" };
  }

  if (useRed) {
    if (abs < 0.28) return { bg: "rgba(244, 63, 94, 0.22)", text: "#fda4af" };
    if (abs < 0.6) return { bg: "rgba(225, 29, 72, 0.56)", text: "#fff1f2" };
    return { bg: "#be123c", text: "#ffffff" };
  }
  if (abs < 0.28) return { bg: "rgba(16, 185, 129, 0.22)", text: "#6ee7b7" };
  if (abs < 0.6) return { bg: "rgba(5, 150, 105, 0.56)", text: "#ecfdf5" };
  return { bg: "#047857", text: "#ffffff" };
}

interface SectorCardTreemapProps {
  sector: SectorDetail;
  metric: HeatmapMetric;
  weightMode: WeightMode;
  height: number;
  expanded: boolean;
  maxTiles: number;
  onSelect: () => void;
  onHover: (item: SectorConstituent | null, clientX?: number, clientY?: number) => void;
}

function SectorCardTreemap({
  sector,
  metric,
  weightMode,
  height,
  expanded,
  maxTiles,
  onSelect,
  onHover,
}: SectorCardTreemapProps) {
  const { colorScheme, theme } = usePreferencesStore();
  const bodyRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(300);

  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w && w > 0) setWidth(Math.floor(w));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const visibleConstituents = useMemo(
    () => (expanded ? sector.constituents : sector.constituents.slice(0, maxTiles)),
    [sector.constituents, expanded, maxTiles],
  );
  const hiddenCount = Math.max(0, sector.constituents.length - visibleConstituents.length);

  const leaves = useMemo(() => {
    const rootData: LeafNodeData = {
      name: sector.name_cn,
      children: visibleConstituents.map((c) => ({
        name: c.symbol,
        constituent: c,
        value: getWeightValue(c, weightMode),
      })),
    };
    const root = hierarchy<LeafNodeData>(rootData)
      .sum((d) => d.value ?? 0)
      .sort((a, b) => (b.value ?? 0) - (a.value ?? 0));

    const tm = treemap<LeafNodeData>()
      .tile(treemapSquarify.ratio(1.3))
      .size([width, height])
      .paddingInner(3)
      .round(true);

    return tm(root).leaves();
  }, [sector.name_cn, visibleConstituents, weightMode, width, height]);

  const secVal = getSectorMetricValue(sector, metric);
  const secValColor =
    secVal === null
      ? "text-[var(--text-muted)]"
      : secVal >= 0
        ? "text-[var(--up)]"
        : "text-[var(--down)]";

  return (
    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 overflow-hidden flex flex-col hover:border-[var(--border-strong)] transition-colors">
      {/* Always-Readable Sector Header */}
      <button
        type="button"
        onClick={onSelect}
        className="h-9 px-3 flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 hover:bg-[var(--bg-hover)] transition-colors text-left"
        title={
          expanded ? "点击返回全景" : `点击展开 ${sector.name_cn} 全部 ${sector.stock_count} 只`
        }
      >
        <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
          {sector.name_cn}
        </span>
        <div className="flex items-center gap-2 shrink-0 font-num text-[11px]">
          <span className={`font-medium ${secValColor}`}>{formatSignedPct(secVal)}</span>
          {hiddenCount > 0 ? (
            <span className="px-1.5 py-0.5 rounded bg-[var(--accent-brand)]/15 text-[var(--accent-brand)] text-[10px] font-medium">
              +{hiddenCount} 展开
            </span>
          ) : (
            <span className="text-[10px] text-[var(--text-muted)]">{sector.stock_count}股</span>
          )}
        </div>
      </button>

      {/* Per-Sector d3-hierarchy Squarified Treemap */}
      <div
        ref={bodyRef}
        className="relative p-1.5"
        style={{ height: height + 12 }}
        onMouseLeave={() => onHover(null)}
      >
        <div className="relative w-full h-full">
          {leaves.map((leaf) => {
            const c = leaf.data.constituent;
            if (!c) return null;
            const lw = leaf.x1 - leaf.x0;
            const lh = leaf.y1 - leaf.y0;
            if (lw < 4 || lh < 4) return null;

            const val = getMetricValue(c, metric);
            const { bg, text } = getTileColors(val, metric, colorScheme, theme);
            const showSymbol = lw >= 36 && lh >= 22;
            const showPct = lw >= 48 && lh >= 38;
            const largeTile = lw >= 100 && lh >= 64;

            return (
              <button
                key={c.symbol}
                type="button"
                onClick={onSelect}
                onMouseEnter={(e) => onHover(c, e.clientX, e.clientY)}
                onMouseMove={(e) => onHover(c, e.clientX, e.clientY)}
                style={{
                  left: leaf.x0,
                  top: leaf.y0,
                  width: lw,
                  height: lh,
                  backgroundColor: bg,
                  color: text,
                }}
                className="absolute rounded-[6px] flex flex-col items-center justify-center px-1 text-center transition-[filter] duration-150 hover:brightness-115 focus:outline-none"
              >
                {showSymbol && (
                  <span
                    className={`font-num font-semibold leading-tight truncate max-w-full ${
                      largeTile ? "text-sm" : "text-[11px]"
                    }`}
                  >
                    {c.symbol}
                  </span>
                )}
                {showPct && (
                  <span
                    className={`font-num leading-tight opacity-90 ${
                      largeTile ? "text-xs mt-0.5" : "text-[10px]"
                    }`}
                  >
                    {formatSignedPct(val)}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

interface SectorTreemapProps {
  sectors: SectorDetail[];
  metric: HeatmapMetric;
  weightMode: WeightMode;
  activeSectorKey: string | null;
  onSelectSector: (sectorKey: string | null) => void;
  maxTilesPerGroup?: number;
}

export function SectorTreemap({
  sectors,
  metric,
  weightMode,
  activeSectorKey,
  onSelectSector,
  maxTilesPerGroup = 8,
}: SectorTreemapProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState<{
    item: SectorConstituent;
    x: number;
    y: number;
  } | null>(null);

  const scopedSectors = useMemo(
    () => (activeSectorKey ? sectors.filter((s) => s.key === activeSectorKey) : sectors),
    [sectors, activeSectorKey],
  );

  const isSingleExpanded = activeSectorKey !== null || scopedSectors.length === 1;

  const handleHover = (item: SectorConstituent | null, clientX?: number, clientY?: number) => {
    if (!item || clientX === undefined || clientY === undefined) {
      setHovered(null);
      return;
    }
    const box = wrapperRef.current?.getBoundingClientRect();
    if (!box) return;
    setHovered({
      item,
      x: clientX - box.left,
      y: clientY - box.top,
    });
  };

  // Adaptive grid columns: 1 col when expanded, 3-4 cols in panoramic so every sector title is 100% readable
  const gridColsClass = isSingleExpanded
    ? "grid-cols-1"
    : scopedSectors.length <= 4
      ? "grid-cols-1 sm:grid-cols-2"
      : scopedSectors.length === 6 || scopedSectors.length === 9
        ? "grid-cols-1 sm:grid-cols-2 xl:grid-cols-3"
        : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4";

  return (
    <div ref={wrapperRef} className="relative w-full select-none">
      <div className={`grid gap-3 ${gridColsClass}`}>
        {scopedSectors.map((sec) => (
          <SectorCardTreemap
            key={sec.key}
            sector={sec}
            metric={metric}
            weightMode={weightMode}
            height={isSingleExpanded ? 380 : 168}
            expanded={isSingleExpanded}
            maxTiles={maxTilesPerGroup}
            onSelect={() => onSelectSector(activeSectorKey === sec.key ? null : sec.key)}
            onHover={handleHover}
          />
        ))}
      </div>

      {/* Rich Floating Hover Tooltip */}
      {hovered && (
        <div
          className="pointer-events-none fixed z-50 w-52 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)]/95 backdrop-blur-md shadow-2xl p-3 text-xs space-y-1.5"
          style={{
            left: Math.min(
              (wrapperRef.current?.getBoundingClientRect().left ?? 0) + hovered.x + 14,
              window.innerWidth - 224,
            ),
            top: Math.max(
              12,
              (wrapperRef.current?.getBoundingClientRect().top ?? 0) + hovered.y - 130,
            ),
          }}
        >
          <div className="flex items-baseline justify-between">
            <span className="font-num font-bold text-sm text-[var(--text-primary)]">
              {hovered.item.symbol}
            </span>
            <span className="text-[11px] text-[var(--text-muted)] truncate ml-2">
              {hovered.item.sector_cn}
            </span>
          </div>
          <div className="flex items-baseline justify-between font-num">
            <span className="text-[var(--text-secondary)]">现价</span>
            <span className="font-semibold text-[var(--text-primary)]">
              ${formatPrice(hovered.item.price)}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-1 pt-1 border-t border-[var(--border-subtle)] text-[11px] font-num">
            <span className="text-[var(--text-muted)]">今日</span>
            <span className="text-right">{formatSignedPct(hovered.item.change_pct)}</span>
            <span className="text-[var(--text-muted)]">近 1 周</span>
            <span className="text-right">{formatSignedPct(hovered.item.ret_1w_pct)}</span>
            <span className="text-[var(--text-muted)]">近 1 月</span>
            <span className="text-right">{formatSignedPct(hovered.item.ret_1m_pct)}</span>
            <span className="text-[var(--text-muted)]">52W回撤</span>
            <span className="text-right">{formatSignedPct(hovered.item.drawdown_52w_pct)}</span>
            <span className="text-[var(--text-muted)]">市值</span>
            <span className="text-right text-[var(--text-secondary)]">
              {formatMarketCap(hovered.item.market_cap)}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
