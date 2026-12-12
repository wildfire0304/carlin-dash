import { useTriggerDashboardSync } from "@/features/dashboard/api";
import {
  type HeatmapMetric,
  SectorTreemap,
  type WeightMode,
} from "@/features/sectors/SectorTreemap";
import { useSectorsWorkspace } from "@/features/sectors/api";
import { Sparkline } from "@/shared/components/Sparkline";
import { formatPrice, formatSignedPct } from "@/shared/lib/format";
import { usePreferencesStore } from "@/shared/stores/preferences";
import { useWatchlistStore } from "@/shared/stores/watchlist";
import { ArrowUpDown, ChevronLeft, RefreshCw, Star } from "lucide-react";
import { useMemo, useState } from "react";

type RotationHorizon = "1w" | "1m" | "3m";
type SortField = "change_pct" | "drawdown_52w_pct" | "dist_ma50_pct" | "market_cap";

function pctBadgeClass(val: number | null | undefined): string {
  if (val === null || val === undefined) {
    return "bg-[var(--bg-elevated)] text-[var(--text-muted)]";
  }
  return val >= 0 ? "bg-[var(--up-bg)] text-[var(--up)]" : "bg-[var(--down-bg)] text-[var(--down)]";
}

function pctTextClass(val: number | null | undefined): string {
  if (val === null || val === undefined) return "text-[var(--text-muted)]";
  return val >= 0 ? "text-[var(--up)]" : "text-[var(--down)]";
}

function regimePillClass(tag: string): string {
  if (tag === "强势放量") return "bg-[var(--up-bg)] text-[var(--up)]";
  if (tag === "强势缩量") return "bg-[var(--accent-brand)]/15 text-[var(--accent-brand)]";
  if (tag === "弱势放量") return "bg-amber-500/15 text-amber-400";
  return "bg-[var(--down-bg)] text-[var(--down)]";
}

export function SectorsPage() {
  const { colorScheme } = usePreferencesStore();
  const { symbols: watchlist, toggleSymbol } = useWatchlistStore();
  const { data, isLoading } = useSectorsWorkspace();
  const syncMutation = useTriggerDashboardSync();

  const [metric, setMetric] = useState<HeatmapMetric>("change_pct");
  const [weightMode, setWeightMode] = useState<WeightMode>("balanced");
  const [activeSectorKey, setActiveSectorKey] = useState<string | null>(null);
  const [horizon, setHorizon] = useState<RotationHorizon>("1m");
  const [sortField, setSortField] = useState<SortField>("change_pct");

  const selectedSector = useMemo(() => {
    if (!data?.sectors.length) return null;
    if (activeSectorKey) {
      return data.sectors.find((s) => s.key === activeSectorKey) ?? data.sectors[0];
    }
    return data.sectors[0];
  }, [data?.sectors, activeSectorKey]);

  const sortedConstituents = useMemo(() => {
    if (!selectedSector) return [];
    return [...selectedSector.constituents].sort((a, b) => {
      const av = a[sortField] ?? -999999;
      const bv = b[sortField] ?? -999999;
      return sortField === "drawdown_52w_pct" ? av - bv : bv - av;
    });
  }, [selectedSector, sortField]);

  const rotationList = useMemo(() => {
    if (!data) return [];
    if (horizon === "1w") return data.rotation_1w;
    if (horizon === "3m") return data.rotation_3m;
    return data.rotation_1m;
  }, [data, horizon]);

  if (isLoading) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="h-[440px] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5 h-80 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]" />
          <div className="lg:col-span-7 h-80 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]" />
        </div>
      </div>
    );
  }

  if (!data || !data.synced) {
    return (
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-10 text-center space-y-3">
        <div className="text-sm text-[var(--text-secondary)]">暂无板块快照数据</div>
        <button
          type="button"
          onClick={() => syncMutation.mutate()}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium bg-[var(--accent-brand)] text-white"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${syncMutation.isPending ? "animate-spin" : ""}`} />
          立即同步板块数据
        </button>
      </div>
    );
  }

  const legendStops =
    colorScheme === "cn"
      ? ["#10b981", "#047857", "#1e2433", "#9f1239", "#e11d48"]
      : ["#e11d48", "#9f1239", "#1e2433", "#047857", "#10b981"];

  return (
    <div className="space-y-5">
      {/* Heatmap Card */}
      <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 lg:p-5 space-y-3.5">
        {/* Controls Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {activeSectorKey && selectedSector && (
              <button
                type="button"
                onClick={() => setActiveSectorKey(null)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:brightness-110"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>全部赛道</span>
              </button>
            )}

            <div className="flex items-center rounded-lg border border-[var(--border-subtle)] p-0.5 bg-[var(--bg-canvas)]/70 text-xs">
              {(
                [
                  ["change_pct", "今日涨跌"],
                  ["ret_1w_pct", "近 1 周"],
                  ["ret_1m_pct", "近 1 月"],
                  ["drawdown_52w_pct", "52W 回撤"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setMetric(key)}
                  className={`px-2.5 py-1 rounded-md transition-colors ${
                    metric === key
                      ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] font-medium"
                      : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {/* Weighting Toggle */}
            <div className="flex items-center rounded-lg border border-[var(--border-subtle)] p-0.5 bg-[var(--bg-canvas)]/70 text-xs">
              {(
                [
                  ["balanced", "视觉平衡"],
                  ["mcap", "真实市值"],
                  ["equal", "等权"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setWeightMode(key)}
                  className={`px-2.5 py-1 rounded-md transition-colors ${
                    weightMode === key
                      ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] font-medium"
                      : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* 5-Stop Legend */}
            <div className="hidden sm:flex items-center gap-1.5 text-[10px] font-num text-[var(--text-muted)]">
              <span>{metric === "drawdown_52w_pct" ? "-40%" : "-8%"}</span>
              <div className="flex items-center gap-0.5">
                {legendStops.map((c) => (
                  <span
                    key={c}
                    className="w-4 h-2.5 rounded-[2px]"
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
              <span>{metric === "drawdown_52w_pct" ? "0%" : "+8%"}</span>
            </div>
          </div>
        </div>

        {/* Lightweight d3-hierarchy Treemap */}
        <SectorTreemap
          sectors={data.sectors}
          metric={metric}
          weightMode={weightMode}
          activeSectorKey={activeSectorKey}
          onSelectSector={setActiveSectorKey}
        />
      </section>

      {/* Bottom Split: Rotation Leaderboard (Left 5) + Constituents Table (Right 7) */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Sector Rotation Heat Score */}
        <div className="lg:col-span-5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold">资金轮动热度榜</h2>
              <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                相对标普强弱 50% · 量能比 25% · MA50 宽度 25%
              </p>
            </div>
            <div className="flex items-center shrink-0 rounded-lg border border-[var(--border-subtle)] p-0.5 bg-[var(--bg-canvas)]/70 text-xs">
              {(
                [
                  ["1w", "1周"],
                  ["1m", "1月"],
                  ["3m", "3月"],
                ] as const
              ).map(([h, label]) => (
                <button
                  key={h}
                  type="button"
                  onClick={() => setHorizon(h)}
                  className={`px-2 py-1 rounded-md whitespace-nowrap transition-colors ${
                    horizon === h
                      ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] font-medium"
                      : "text-[var(--text-muted)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2.5">
            {rotationList.map((r) => {
              const isSelected = selectedSector?.key === r.sector_key;
              return (
                <button
                  key={r.sector_key}
                  type="button"
                  onClick={() => setActiveSectorKey(r.sector_key)}
                  className={`w-full text-left p-2.5 rounded-lg border transition-colors space-y-1.5 ${
                    isSelected
                      ? "border-[var(--accent-brand)]/60 bg-[var(--bg-elevated)]/80"
                      : "border-transparent hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-[var(--text-primary)] truncate">
                      {r.name_cn}
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`font-num text-[11px] ${pctTextClass(r.rel_return_vs_spx_pct)}`}
                      >
                        vs标普 {formatSignedPct(r.rel_return_vs_spx_pct)}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${regimePillClass(r.regime_tag)}`}
                      >
                        {r.regime_tag}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <div className="flex-1 h-1.5 rounded-full bg-[var(--bg-elevated)] overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all"
                        style={{
                          width: `${Math.max(4, r.heat_score)}%`,
                          backgroundColor: r.heat_score >= 50 ? "var(--up)" : "var(--down)",
                        }}
                      />
                    </div>
                    <span className="w-8 text-right text-xs font-num font-semibold text-[var(--text-primary)]">
                      {Math.round(r.heat_score)}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right: Sector Constituents Table / Mobile Cards */}
        <div className="lg:col-span-7 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold">
                赛道成分股明细 · {selectedSector?.name_cn ?? "—"}
              </h2>
              <p className="text-[11px] text-[var(--text-muted)] mt-0.5 font-num">
                共 {selectedSector?.stock_count ?? 0} 只 · 均涨跌{" "}
                {formatSignedPct(selectedSector?.avg_change_pct)} · 52W均回撤{" "}
                {formatSignedPct(selectedSector?.avg_drawdown_52w_pct)}
              </p>
            </div>

            <div className="flex items-center gap-1.5 text-xs">
              <ArrowUpDown className="w-3.5 h-3.5 text-[var(--text-muted)]" />
              {(
                [
                  ["change_pct", "涨跌"],
                  ["drawdown_52w_pct", "深回撤"],
                  ["dist_ma50_pct", "距MA50"],
                  ["market_cap", "市值"],
                ] as const
              ).map(([field, label]) => (
                <button
                  key={field}
                  type="button"
                  onClick={() => setSortField(field)}
                  className={`px-2 py-1 rounded-md border transition-colors ${
                    sortField === field
                      ? "bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--text-primary)] font-medium"
                      : "border-transparent text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Sector Quick Switch Pills */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            {data.sectors.map((sec) => {
              const active = selectedSector?.key === sec.key;
              return (
                <button
                  key={sec.key}
                  type="button"
                  onClick={() => setActiveSectorKey(sec.key)}
                  className={`px-2.5 py-1 rounded-full text-xs whitespace-nowrap transition-colors border ${
                    active
                      ? "bg-[var(--accent-brand)]/15 border-[var(--accent-brand)]/40 text-[var(--accent-brand)] font-medium"
                      : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  {sec.name_cn}
                </button>
              );
            })}
          </div>

          {/* Desktop High-Density Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)] text-left">
                  <th className="pb-2 font-medium">代码</th>
                  <th className="pb-2 font-medium text-right">现价</th>
                  <th className="pb-2 font-medium text-right">今日涨跌</th>
                  <th className="pb-2 font-medium text-center">30日走势</th>
                  <th className="pb-2 font-medium text-right">52W回撤</th>
                  <th className="pb-2 font-medium text-right">距MA50</th>
                  <th className="pb-2 font-medium text-right">自选</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {sortedConstituents.map((c) => {
                  const starred = watchlist.includes(c.symbol);
                  return (
                    <tr key={c.symbol} className="hover:bg-[var(--bg-hover)] transition-colors">
                      <td className="py-2.5 font-num font-semibold text-[var(--text-primary)]">
                        {c.symbol}
                      </td>
                      <td className="py-2.5 text-right font-num">${formatPrice(c.price)}</td>
                      <td className="py-2.5 text-right font-num">
                        <span
                          className={`px-1.5 py-0.5 rounded font-medium ${pctBadgeClass(c.change_pct)}`}
                        >
                          {formatSignedPct(c.change_pct)}
                        </span>
                      </td>
                      <td className="py-2.5">
                        <div className="flex justify-center">
                          <Sparkline
                            data={c.sparkline_30d}
                            positive={(c.change_pct ?? 0) >= 0}
                            width={68}
                            height={22}
                          />
                        </div>
                      </td>
                      <td
                        className={`py-2.5 text-right font-num ${pctTextClass(c.drawdown_52w_pct)}`}
                      >
                        {formatSignedPct(c.drawdown_52w_pct)}
                      </td>
                      <td className={`py-2.5 text-right font-num ${pctTextClass(c.dist_ma50_pct)}`}>
                        {formatSignedPct(c.dist_ma50_pct)}
                      </td>
                      <td className="py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => toggleSymbol(c.symbol)}
                          aria-label={`切换自选 ${c.symbol}`}
                          className="p-1 rounded hover:bg-[var(--bg-elevated)]"
                        >
                          <Star
                            className={`w-3.5 h-3.5 ${
                              starred ? "fill-amber-400 text-amber-400" : "text-[var(--text-muted)]"
                            }`}
                          />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Compact Financial Cards */}
          <div className="md:hidden divide-y divide-[var(--border-subtle)]">
            {sortedConstituents.map((c) => {
              const starred = watchlist.includes(c.symbol);
              return (
                <div key={c.symbol} className="py-3 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={() => toggleSymbol(c.symbol)}
                      className="p-1"
                      aria-label={`切换自选 ${c.symbol}`}
                    >
                      <Star
                        className={`w-3.5 h-3.5 ${
                          starred ? "fill-amber-400 text-amber-400" : "text-[var(--text-muted)]"
                        }`}
                      />
                    </button>
                    <div>
                      <div className="font-num font-semibold text-sm">{c.symbol}</div>
                      <div className="text-[11px] font-num text-[var(--text-muted)]">
                        回撤 {formatSignedPct(c.drawdown_52w_pct)} · MA50{" "}
                        {formatSignedPct(c.dist_ma50_pct)}
                      </div>
                    </div>
                  </div>
                  <div className="text-right font-num shrink-0">
                    <div className="text-sm font-medium">${formatPrice(c.price)}</div>
                    <span
                      className={`inline-block mt-0.5 px-1.5 py-0.5 rounded text-[11px] font-medium ${pctBadgeClass(c.change_pct)}`}
                    >
                      {formatSignedPct(c.change_pct)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
}
