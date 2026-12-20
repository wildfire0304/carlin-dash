import type { SectorConstituent, SectorDetail } from "@/features/sectors/api";
import {
  type UsMarketSession,
  formatPrice,
  formatSignedPct,
  resolveQuoteSession,
} from "@/shared/lib/format";
import { useUsMarketSession } from "@/shared/lib/useUsMarketSession";
import { type ColorScheme, type ThemeMode, usePreferencesStore } from "@/shared/stores/preferences";
import { hierarchy, treemap, treemapSquarify } from "d3-hierarchy";
import { useEffect, useMemo, useRef, useState } from "react";

export type HeatmapMetric =
  | "change_pct"
  | "ext_change_pct"
  | "ret_1w_pct"
  | "ret_1m_pct"
  | "drawdown_52w_pct";
export type WeightMode = "balanced" | "mcap" | "equal";

interface TreeNodeData {
  name: string;
  sectorKey?: string;
  sectorDetail?: SectorDetail;
  totalCount?: number;
  hiddenCount?: number;
  constituent?: SectorConstituent;
  value?: number;
  children?: TreeNodeData[];
}

function getSectorMetricValue(
  s: SectorDetail,
  metric: HeatmapMetric,
  session: UsMarketSession,
): number | null {
  if (metric === "ext_change_pct") {
    // Equal-weighted mean of constituents with a valid current-session ext trade;
    // null means no constituent traded in the extended session -> gray tile.
    const vals: number[] = [];
    for (const c of s.constituents) {
      const v = resolveQuoteSession(c, session);
      if (v.hasExt && v.extChangePct !== null) vals.push(v.extChangePct);
    }
    return vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  }
  if (metric === "change_pct") return s.avg_change_pct;
  if (metric === "ret_1w_pct") return s.avg_ret_1w_pct ?? null;
  if (metric === "ret_1m_pct") return s.avg_ret_1m_pct ?? null;
  return s.avg_drawdown_52w_pct;
}

function getSectorWeightValue(s: SectorDetail, mode: WeightMode): number {
  if (mode === "equal") return 1;
  const totalCap = s.constituents.reduce(
    (sum, c) => sum + (c.market_cap && c.market_cap > 0 ? c.market_cap : 15_000_000_000),
    0,
  );
  if (mode === "mcap") return Math.max(totalCap, 1);
  return Math.sqrt(Math.max(totalCap, 1));
}

function getMetricValue(
  c: SectorConstituent,
  metric: HeatmapMetric,
  session: UsMarketSession,
): number | null {
  if (metric === "ext_change_pct") {
    const v = resolveQuoteSession(c, session);
    return v.hasExt ? v.extChangePct : null;
  }
  const raw = c[metric];
  return raw === null || raw === undefined ? null : raw;
}

function getWeightValue(c: SectorConstituent, mode: WeightMode): number {
  if (mode === "equal") return 1;
  const cap = c.market_cap && c.market_cap > 0 ? c.market_cap : 15_000_000_000;
  if (mode === "mcap") return cap;
  return Math.sqrt(cap);
}

function formatMarketCap(cap: number | null | undefined): string {
  if (!cap || cap <= 0) return "—";
  if (cap >= 1e12) return `${(cap / 1e12).toFixed(2)}T`;
  if (cap >= 1e9) return `${(cap / 1e9).toFixed(1)}B`;
  return `${(cap / 1e6).toFixed(0)}M`;
}

/**
 * Clean 4+4 brokerage heatmap palette:
 * - No muddy dark ends, no dark gray center block.
 * - Soft pastel tint for mild moves (<=0.8%) -> rich broker red/green for strong moves (>4%).
 */
function getTileColors(
  val: number | null,
  metric: HeatmapMetric,
  scheme: ColorScheme,
  _theme: ThemeMode,
): { bg: string; text: string } {
  if (val === null) {
    // No extended-hours trade or missing metric -> gray tile with "—".
    return { bg: "var(--bg-elevated)", text: "var(--text-muted)" };
  }
  if (Math.abs(val) < 0.005) {
    return { bg: "var(--bg-elevated)", text: "var(--text-secondary)" };
  }
  const scale = metric === "drawdown_52w_pct" ? 5 : metric === "ret_1m_pct" ? 2.5 : 1;
  const abs = Math.abs(val) / scale;

  const isUp = val >= 0;
  const useRed = (isUp && scheme === "cn") || (!isUp && scheme === "us");

  if (useRed) {
    if (abs <= 0.8) return { bg: "#fca5a5", text: "#7f1d1d" };
    if (abs <= 2.0) return { bg: "#f07178", text: "#ffffff" };
    if (abs <= 4.0) return { bg: "#e53935", text: "#ffffff" };
    return { bg: "#c62828", text: "#ffffff" };
  }

  if (abs <= 0.8) return { bg: "#86efac", text: "#14532d" };
  if (abs <= 2.0) return { bg: "#52b788", text: "#ffffff" };
  if (abs <= 4.0) return { bg: "#2d936c", text: "#ffffff" };
  return { bg: "#1b7a52", text: "#ffffff" };
}

interface SectorTreemapProps {
  sectors: SectorDetail[];
  metric: HeatmapMetric;
  weightMode: WeightMode;
  /** Backend-authoritative market session passed down from SectorsPage */
  session?: UsMarketSession;
  activeSectorKey: string | null;
  onSelectSector: (sectorKey: string | null) => void;
  /** Optional handler invoked when clicking a stock leaf inside an already-expanded group */
  onSelectStock?: (symbol: string) => void;
  /** Max tiles per group in panoramic view; clicking a group expands 100% of its constituents */
  maxTilesPerGroup?: number;
  /** When true and no sector is selected, render each sector itself as a single large tile; click to drill into stocks */
  sectorTilesOnlyWhenPanoramic?: boolean;
}

export function SectorTreemap({
  sectors,
  metric,
  weightMode,
  session: sessionProp,
  activeSectorKey,
  onSelectSector,
  onSelectStock,
  maxTilesPerGroup = 10,
  sectorTilesOnlyWhenPanoramic = false,
}: SectorTreemapProps) {
  const { colorScheme, theme } = usePreferencesStore();
  const clientSession = useUsMarketSession();
  const session = sessionProp ?? clientSession;
  const containerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 960, height: 460 });
  const [hovered, setHovered] = useState<{
    item: SectorConstituent;
    x: number;
    y: number;
  } | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0) {
        const h = rect.width < 640 ? 360 : 480;
        setSize({ width: Math.floor(rect.width), height: h });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const scopedSectors = useMemo(
    () => (activeSectorKey ? sectors.filter((s) => s.key === activeSectorKey) : sectors),
    [sectors, activeSectorKey],
  );

  const isSectorOverviewMode = sectorTilesOnlyWhenPanoramic && activeSectorKey === null;

  const layout = useMemo(() => {
    const isExpanded = activeSectorKey !== null || scopedSectors.length === 1;
    const rootData: TreeNodeData = isSectorOverviewMode
      ? {
          name: "root",
          children: scopedSectors.map((sec) => ({
            name: sec.name_cn,
            sectorKey: sec.key,
            sectorDetail: sec,
            value: getSectorWeightValue(sec, weightMode),
          })),
        }
      : {
          name: "root",
          children: scopedSectors.map((sec) => {
            const visibleConstituents = isExpanded
              ? sec.constituents
              : sec.constituents.slice(0, maxTilesPerGroup);
            const hiddenCount = Math.max(0, sec.constituents.length - visibleConstituents.length);
            return {
              name: sec.name_cn,
              sectorKey: sec.key,
              totalCount: sec.constituents.length,
              hiddenCount,
              children: visibleConstituents.map((c) => ({
                name: c.symbol,
                sectorKey: sec.key,
                constituent: c,
                value: getWeightValue(c, weightMode),
              })),
            };
          }),
        };

    const root = hierarchy<TreeNodeData>(rootData)
      .sum((d) => d.value ?? 0)
      .sort((a, b) => (b.value ?? 0) - (a.value ?? 0));

    const tm = treemap<TreeNodeData>()
      .tile(treemapSquarify.ratio(1.35))
      .size([size.width, size.height])
      .paddingOuter(isSectorOverviewMode ? 6 : 4)
      .paddingTop(isSectorOverviewMode ? 6 : 24)
      .paddingInner(isSectorOverviewMode ? 6 : 3)
      .round(true);

    return tm(root);
  }, [
    scopedSectors,
    activeSectorKey,
    isSectorOverviewMode,
    maxTilesPerGroup,
    weightMode,
    size.width,
    size.height,
  ]);

  const sectorNodes = layout.children ?? [];

  return (
    <div ref={containerRef} className="relative w-full select-none">
      <div
        className="relative overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
        style={{ width: "100%", height: size.height }}
        onMouseLeave={() => setHovered(null)}
      >
        {isSectorOverviewMode
          ? sectorNodes.map((node) => {
              const sec = node.data.sectorDetail;
              if (!sec) return null;
              const sw = node.x1 - node.x0;
              const sh = node.y1 - node.y0;
              if (sw < 10 || sh < 10) return null;
              const val = getSectorMetricValue(sec, metric, session);
              const { bg, text } = getTileColors(val, metric, colorScheme, theme);
              const isLarge = sw >= 170 && sh >= 110;
              const topSymbols = sec.constituents
                .slice(0, 3)
                .map((c) => c.symbol)
                .join(" · ");

              return (
                <button
                  key={sec.key}
                  type="button"
                  onClick={() => onSelectSector(sec.key)}
                  style={{
                    left: node.x0,
                    top: node.y0,
                    width: sw,
                    height: sh,
                    backgroundColor: bg,
                    color: text,
                  }}
                  className="absolute rounded-[var(--radius-pill)] p-3 flex flex-col items-center justify-center text-center transition-[filter,transform] duration-150 hover:brightness-110 focus:outline-none border border-[var(--bg-canvas)]"
                  title={`点击查看 ${sec.name_cn} 全部 ${sec.stock_count} 只成分股`}
                >
                  <span
                    className={`font-semibold leading-snug truncate max-w-full ${
                      isLarge ? "text-base" : "text-xs"
                    }`}
                  >
                    {sec.name_cn}
                  </span>
                  <span className={`font-num font-bold mt-1 ${isLarge ? "text-xl" : "text-sm"}`}>
                    {formatSignedPct(val)}
                  </span>
                  {sh >= 78 && (
                    <span className="mt-1.5 text-[11px] font-num opacity-85 truncate max-w-full">
                      {sec.stock_count} 股{isLarge && topSymbols ? ` · ${topSymbols}` : ""}
                    </span>
                  )}
                </button>
              );
            })
          : sectorNodes.map((secNode) => {
              const sw = secNode.x1 - secNode.x0;
              const sh = secNode.y1 - secNode.y0;
              const secKey = secNode.data.sectorKey ?? null;
              const hiddenCount = secNode.data.hiddenCount ?? 0;
              if (sw < 10 || sh < 10) return null;

              return (
                <div
                  key={secNode.data.name}
                  style={{
                    left: secNode.x0,
                    top: secNode.y0,
                    width: sw,
                    height: sh,
                  }}
                  className="absolute rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden"
                >
                  {/* Sector Group Header with +N Expand Badge */}
                  <button
                    type="button"
                    onClick={() => onSelectSector(activeSectorKey === secKey ? null : secKey)}
                    className="w-full h-6 px-2 flex items-center justify-between gap-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
                    title={
                      activeSectorKey === secKey
                        ? "点击返回全景"
                        : `点击展开 ${secNode.data.name} 全部 ${secNode.data.totalCount ?? 0} 只标的`
                    }
                  >
                    <span className="truncate">{secNode.data.name}</span>
                    {sw > 90 && (
                      <span className="text-[10px] font-num shrink-0">
                        {hiddenCount > 0 ? (
                          <span className="px-1.5 py-0.2 rounded bg-[var(--accent-brand)]/15 text-[var(--accent-brand)]">
                            +{hiddenCount} 展开
                          </span>
                        ) : (
                          <span className="text-[var(--text-muted)]">
                            {secNode.data.totalCount ?? 0}
                          </span>
                        )}
                      </span>
                    )}
                  </button>

                  {/* Leaf Stock Tiles */}
                  {(secNode.children ?? []).map((leaf) => {
                    const c = leaf.data.constituent;
                    if (!c) return null;
                    const lx = leaf.x0 - secNode.x0;
                    const ly = leaf.y0 - secNode.y0;
                    const lw = leaf.x1 - leaf.x0;
                    const lh = leaf.y1 - leaf.y0;
                    if (lw < 4 || lh < 4) return null;

                    const val = getMetricValue(c, metric, session);
                    const { bg, text } = getTileColors(val, metric, colorScheme, theme);
                    const showSymbol = lw >= 36 && lh >= 22;
                    const showPct = lw >= 52 && lh >= 38;
                    const largeTile = lw >= 96 && lh >= 64;

                    return (
                      <button
                        key={`${secNode.data.name}-${c.symbol}`}
                        type="button"
                        onClick={() => {
                          if (activeSectorKey === secKey && onSelectStock) {
                            onSelectStock(c.symbol);
                          } else {
                            onSelectSector(secKey);
                          }
                        }}
                        onMouseEnter={(e) => {
                          const box = containerRef.current?.getBoundingClientRect();
                          if (box) {
                            setHovered({
                              item: c,
                              x: e.clientX - box.left,
                              y: e.clientY - box.top,
                            });
                          }
                        }}
                        onMouseMove={(e) => {
                          const box = containerRef.current?.getBoundingClientRect();
                          if (box) {
                            setHovered({
                              item: c,
                              x: e.clientX - box.left,
                              y: e.clientY - box.top,
                            });
                          }
                        }}
                        style={{
                          left: lx,
                          top: ly,
                          width: lw,
                          height: lh,
                          backgroundColor: bg,
                          color: text,
                        }}
                        className="absolute rounded-[var(--radius-pill)] border border-[var(--bg-canvas)] flex flex-col items-center justify-center px-1 text-center transition-[filter] duration-150 hover:brightness-115 focus:outline-none cursor-pointer"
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
              );
            })}
      </div>

      {/* Rich Floating Hover Tooltip */}
      {hovered &&
        (() => {
          const hv = resolveQuoteSession(hovered.item, session);
          return (
            <div
              className="pointer-events-none absolute z-30 w-52 rounded-[var(--radius-card)] border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] p-3 text-xs space-y-1.5"
              style={{
                left: Math.min(hovered.x + 14, Math.max(8, size.width - 220)),
                top: Math.max(8, hovered.y - 120),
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
                  {hv.isCloseFallback
                    ? `C${formatPrice(hv.prevClosePrice)}`
                    : `${formatPrice(hv.displayPrice)}`}
                  {hv.hasExt && hv.extSession && (
                    <span className="ml-1 text-[10px] font-normal text-[var(--text-muted)]">
                      {hv.extLabel}
                    </span>
                  )}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-x-3 gap-y-1 pt-1 border-t border-[var(--border-subtle)] text-[11px] font-num">
                <span className="text-[var(--text-muted)]">
                  {hv.isRegular ? "今日" : hv.session === "closed" ? "收盘" : "昨收"}
                </span>
                <span className="text-right">{formatSignedPct(hovered.item.change_pct)}</span>
                {!hv.isRegular && hv.session !== "closed" && (
                  <>
                    <span className="text-[var(--text-muted)]">涨跌</span>
                    <span className="text-right">{formatSignedPct(hv.extChangePct)}</span>
                  </>
                )}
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
          );
        })()}
    </div>
  );
}
