import {
  useDashboardOverview,
  useLiveBenchmarks,
  useTriggerDashboardSync,
} from "@/features/dashboard/api";
import { formatOptionFlowOneLiner, parseOptionFlowText } from "@/features/wire/OptionFlowCard";
import { useWireFeed } from "@/features/wire/api";
import { MarketSessionPill } from "@/shared/components/MarketSessionBar";
import { MiniCandles } from "@/shared/components/MiniCandles";
import { RollingNumber } from "@/shared/components/RollingNumber";
import { Sparkline } from "@/shared/components/Sparkline";
import { SpotlightCard } from "@/shared/components/SpotlightCard";
import { formatPrice, formatSignedPct, formatTimestampInTz } from "@/shared/lib/format";
import { type TimezoneMode, usePreferencesStore } from "@/shared/stores/preferences";
import { useWatchlistStore } from "@/shared/stores/watchlist";
import {
  ArrowRight,
  LayoutGrid,
  Radio,
  RefreshCw,
  Star,
  Table2,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";

type AssetFilter = "all" | "index" | "macro_asset";
type BenchmarkViewMode = "cards" | "levels";

function pctTextStyle(val: number | null | undefined): string {
  if (val === null || val === undefined || val === 0) return "text-[var(--text-muted)]";
  return val > 0 ? "text-[var(--up)]" : "text-[var(--down)]";
}

/** 点位表一格 = 均线点位 + 偏离百分比，和 /tools 点位页保持同一语法 */
function LevelCell({
  point,
  dist,
  category,
  className = "px-3",
}: {
  point: number | null | undefined;
  dist: number | null | undefined;
  category: string;
  className?: string;
}) {
  return (
    <td className={`py-2.5 text-right whitespace-nowrap font-num ${className}`}>
      <div className="text-[var(--text-primary)]">
        {point !== null && point !== undefined ? formatPrice(point, category) : "—"}
      </div>
      <div className={`text-[11px] ${pctTextStyle(dist)}`}>{formatSignedPct(dist)}</div>
    </td>
  );
}

function sentimentColor(score: number): string {
  if (score < 25) return "#ef4444";
  if (score < 45) return "#f97316";
  if (score <= 55) return "#eab308";
  if (score < 75) return "#22c55e";
  return "#10b981";
}

export function DashboardPage() {
  const { timezone } = usePreferencesStore();
  const { data, isLoading, isError } = useDashboardOverview();
  const { data: liveBenchmarks } = useLiveBenchmarks();
  const syncMutation = useTriggerDashboardSync();
  const [assetFilter, setAssetFilter] = useState<AssetFilter>("all");
  const [viewMode, setViewMode] = useState<BenchmarkViewMode>("cards");
  const [moverTab, setMoverTab] = useState<"gainers" | "losers">("gainers");
  const { symbols: watchSymbols, toggleSymbol } = useWatchlistStore();

  if (isLoading) {
    return (
      <div className="space-y-5 animate-pulse">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          {Array.from({ length: 8 }).map((_, i) => (
            <div
              key={`sk-${i.toString()}`}
              className="h-28 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
            />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="h-72 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)]" />
          <div className="h-72 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)]" />
        </div>
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-8 text-center space-y-3">
        <div className="text-sm text-[var(--text-secondary)]">无法加载市场总览数据</div>
        <button
          type="button"
          onClick={() => syncMutation.mutate()}
          className="px-4 py-2 rounded-[var(--radius-control)] border-[1.5px] border-[var(--border-frame)] text-xs font-bold bg-[var(--accent-brand)] text-[var(--accent-brand-ink)] shadow-[var(--shadow-control)]"
        >
          立即触发同步
        </button>
      </div>
    );
  }

  if (!data.synced) {
    return (
      <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-10 text-center space-y-4">
        <div className="text-base font-medium">MongoDB 尚未初始化市场快照</div>
        <p className="text-xs text-[var(--text-secondary)]">
          点击下方按钮拉取 Yahoo Finance、FRED 宏观与 CNN 情绪并写入本地 MongoDB。
        </p>
        <button
          type="button"
          disabled={syncMutation.isPending}
          onClick={() => syncMutation.mutate()}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-[var(--radius-control)] border-[1.5px] border-[var(--border-frame)] text-xs font-bold bg-[var(--accent-brand)] text-[var(--accent-brand-ink)] shadow-[var(--shadow-control)] disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${syncMutation.isPending ? "animate-spin" : ""}`} />
          {syncMutation.isPending ? "正在同步全量数据..." : "立即初始化市场数据"}
        </button>
      </div>
    );
  }

  const isIndexGroup = (cat: string) => cat === "index" || cat === "volatility";
  const visibleBenchmarks = data.benchmarks.filter((b) => {
    if (assetFilter === "index") return isIndexGroup(b.category);
    if (assetFilter === "macro_asset") return !isIndexGroup(b.category);
    return true;
  });

  const drawdownBenchmarks = data.benchmarks
    .filter((b) => ["^GSPC", "^NDX", "^RUI"].includes(b.symbol))
    .sort((a, b) => Math.abs(a.drawdown_52w_pct) - Math.abs(b.drawdown_52w_pct));

  const movers = moverTab === "gainers" ? data.top_gainers : data.top_losers;

  return (
    <div className="space-y-5">
      {/* Top Status & Controls Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <MarketSessionPill />
          {(
            [
              ["all", "全部资产"],
              ["index", "主要指数"],
              ["macro_asset", "美债 · 汇率 · 商品 · 加密"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setAssetFilter(key)}
              className={`px-3 py-1.5 rounded-[var(--radius-control)] text-xs transition-all border-[1.5px] ${
                assetFilter === key
                  ? "bg-[var(--inverse-bg)] border-[var(--border-frame)] text-[var(--inverse-ink)] shadow-[var(--shadow-pill-active)] font-bold"
                  : "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-secondary)] font-semibold hover:border-[var(--border-frame)] hover:text-[var(--text-primary)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2.5 text-xs text-[var(--text-muted)]">
          <div className="inline-flex items-center rounded-[var(--radius-control)] border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] p-0.5 shadow-[var(--shadow-control)]">
            <button
              type="button"
              onClick={() => setViewMode("cards")}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-[var(--radius-pill)] text-[11px] transition-colors ${
                viewMode === "cards"
                  ? "bg-[var(--inverse-bg)] text-[var(--inverse-ink)] font-bold"
                  : "text-[var(--text-secondary)] font-medium hover:text-[var(--text-primary)]"
              }`}
            >
              <LayoutGrid className="w-3 h-3" strokeWidth={1.75} />
              <span>卡片</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode("levels")}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-[var(--radius-pill)] text-[11px] transition-colors ${
                viewMode === "levels"
                  ? "bg-[var(--inverse-bg)] text-[var(--inverse-ink)] font-bold"
                  : "text-[var(--text-secondary)] font-medium hover:text-[var(--text-primary)]"
              }`}
            >
              <Table2 className="w-3 h-3" strokeWidth={1.75} />
              <span>点位表</span>
            </button>
          </div>
          <span className="font-num hidden sm:inline">
            交易日 {data.trade_date} · 同步于 {formatTimestampInTz(data.updated_at_utc, timezone)}
          </span>
          <button
            type="button"
            disabled={syncMutation.isPending}
            onClick={() => syncMutation.mutate()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[var(--radius-control)] border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-control)] text-[var(--text-primary)] font-semibold hover:border-[var(--border-frame)] hover:bg-[var(--bg-hover)] transition-colors disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${syncMutation.isPending ? "animate-spin" : ""}`}
              strokeWidth={1.5}
            />
            <span>{syncMutation.isPending ? "同步中" : "刷新数据"}</span>
          </button>
        </div>
      </div>

      {/* Row 1: Cross-Asset Core Cards OR Full Key-Levels Table */}
      {viewMode === "cards" ? (
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {visibleBenchmarks.map((item) => {
            const live = liveBenchmarks?.items?.[item.symbol];
            const displayPrice = live?.price ?? item.price;
            const displayChg = live?.change_pct ?? item.change_pct;
            const isUp = (displayChg ?? 0) >= 0;
            const posPct = item.pos_52w_pct ?? null;
            const shortCode =
              item.symbol === "^GSPC" ? "SPX" : item.symbol === "^NDX" ? "NDX" : item.symbol;
            return (
              <SpotlightCard
                key={item.symbol}
                className="terminal-card p-3.5 flex flex-col justify-between gap-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-baseline gap-1.5 min-w-0">
                      <span className="text-xs font-medium text-[var(--text-primary)] truncate">
                        {item.name_cn}
                      </span>
                      <span className="text-[10px] font-num text-[var(--text-muted)] shrink-0">
                        {shortCode}
                      </span>
                    </div>
                    <div className="mt-1 text-[19px] font-semibold font-num tracking-tight leading-none text-[var(--text-primary)]">
                      <RollingNumber value={formatPrice(displayPrice, item.category)} />
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-0.5 shrink-0 font-num">
                    <RollingNumber
                      value={formatSignedPct(displayChg)}
                      className={`text-xs font-semibold leading-tight ${pctTextStyle(displayChg)}`}
                    />
                    {live?.proxy_symbol && live.proxy_change_pct != null ? (
                      <span
                        title={`${live.proxy_label}: ${live.proxy_price}`}
                        className="text-[10px] leading-tight text-[var(--accent-warn)] font-medium whitespace-nowrap"
                      >
                        {live.proxy_label} {formatSignedPct(live.proxy_change_pct)}
                      </span>
                    ) : (
                      <span className="text-[10px] leading-tight text-[var(--text-muted)] whitespace-nowrap">
                        距高 {formatSignedPct(item.drawdown_52w_pct)}
                      </span>
                    )}
                  </div>
                </div>

                {/* Full-width 30d Candlesticks */}
                <div className="w-full pt-0.5">
                  {item.candles_30d && item.candles_30d.length >= 2 ? (
                    <MiniCandles
                      data={item.candles_30d}
                      width={240}
                      height={44}
                      className="w-full h-[44px]"
                    />
                  ) : (
                    <Sparkline
                      data={item.sparkline_30d}
                      positive={isUp}
                      width={240}
                      height={40}
                      className="w-full h-[40px]"
                    />
                  )}
                </div>

                {/* 52W Range Bar */}
                {posPct !== null && item.low_52w !== null && item.low_52w !== undefined && (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-1.5 text-[10px] font-num text-[var(--text-muted)]">
                      <span className="truncate">
                        低 {formatPrice(item.low_52w, item.category)}
                      </span>
                      <span className="shrink-0">52W {Math.round(posPct)}%</span>
                      <span className="truncate">
                        高 {formatPrice(item.high_52w, item.category)}
                      </span>
                    </div>
                    <div className="relative h-1 rounded-full bg-[var(--bg-elevated)]">
                      <div
                        className="absolute inset-y-0 left-0 rounded-full bg-[var(--text-muted)]/35"
                        style={{ width: `${posPct}%` }}
                      />
                      <div
                        className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-1.5 h-1.5 rounded-full bg-[var(--text-primary)] ring-2 ring-[var(--bg-surface)]"
                        style={{ left: `${posPct}%` }}
                      />
                    </div>
                  </div>
                )}

                {/* EMA20 / MA50 / MA200 Key Levels */}
                <div className="pt-2 border-t border-[var(--border-subtle)] grid grid-cols-3 text-[11px] font-num">
                  {[
                    { label: "EMA20", point: item.ema20, dist: item.dist_ema20_pct },
                    { label: "MA50", point: item.ma50, dist: item.dist_ma50_pct },
                    { label: "MA200", point: item.ma200, dist: item.dist_ma200_pct },
                  ].map((lv, idx) => (
                    <div
                      key={lv.label}
                      className={
                        idx === 0
                          ? "pr-2 space-y-0.5"
                          : "pl-2 space-y-0.5 border-l border-[var(--border-subtle)]"
                      }
                    >
                      <div className="text-[10px] text-[var(--text-muted)] tracking-wide">
                        {lv.label}
                      </div>
                      <div className="text-[var(--text-secondary)] leading-tight">
                        {lv.point !== null && lv.point !== undefined
                          ? formatPrice(lv.point, item.category)
                          : "—"}
                      </div>
                      <div className={`text-[10px] leading-tight ${pctTextStyle(lv.dist)}`}>
                        {formatSignedPct(lv.dist)}
                      </div>
                    </div>
                  ))}
                </div>
              </SpotlightCard>
            );
          })}
        </section>
      ) : (
        <section className="rounded-[var(--radius-card)] border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse table-fixed">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[11px] font-medium text-[var(--text-muted)]">
                  <th className="py-2.5 pl-4 pr-3 whitespace-nowrap w-[168px]">标的</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap w-[116px]">
                    现价 / 今日
                  </th>
                  <th className="py-2.5 px-3 whitespace-nowrap w-[132px]">近 30 日走势</th>
                  <th className="py-2.5 px-3 whitespace-nowrap w-[190px]">52W 区间 (低 – 高)</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap w-[84px]">距 52W 高</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap w-[90px]">EMA20</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap w-[90px]">MA50</th>
                  <th className="py-2.5 pl-3 pr-4 text-right whitespace-nowrap w-[98px]">MA200</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)] text-xs">
                {visibleBenchmarks.map((item) => {
                  const isUp = (item.change_pct ?? 0) >= 0;
                  const posPct = item.pos_52w_pct ?? null;
                  return (
                    <tr key={item.symbol} className="hover:bg-[var(--bg-hover)] transition-colors">
                      <td className="py-2.5 pl-4 pr-3 whitespace-nowrap">
                        <div className="font-medium text-[var(--text-primary)]">{item.name_cn}</div>
                        <div className="text-[11px] font-num text-[var(--text-muted)]">
                          {item.symbol}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap font-num">
                        <div className="font-semibold text-[var(--text-primary)]">
                          {formatPrice(item.price, item.category)}
                        </div>
                        <div className={`text-[11px] ${pctTextStyle(item.change_pct)}`}>
                          {formatSignedPct(item.change_pct)}
                        </div>
                      </td>{" "}
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <Sparkline
                          data={item.sparkline_30d}
                          positive={isUp}
                          width={120}
                          height={26}
                          className="w-full h-6"
                        />
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap min-w-[170px]">
                        {posPct !== null && item.low_52w !== null && item.low_52w !== undefined ? (
                          <div className="space-y-1">
                            <div className="flex justify-between text-[10px] font-num text-[var(--text-muted)]">
                              <span>{formatPrice(item.low_52w, item.category)}</span>
                              <span className="text-[var(--text-secondary)]">
                                {Math.round(posPct)}%
                              </span>
                              <span>{formatPrice(item.high_52w, item.category)}</span>
                            </div>
                            <div className="relative h-1.5 rounded-full bg-[var(--bg-elevated)]">
                              <div
                                className="absolute inset-y-0 left-0 rounded-full bg-[var(--accent-brand)]/40"
                                style={{ width: `${posPct}%` }}
                              />
                              <div
                                className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2 h-2 rounded-full bg-[var(--accent-brand)] ring-2 ring-[var(--bg-surface)]"
                                style={{ left: `${posPct}%` }}
                              />
                            </div>
                          </div>
                        ) : (
                          <span className="text-[var(--text-muted)]">—</span>
                        )}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right whitespace-nowrap font-num font-medium ${pctTextStyle(item.drawdown_52w_pct)}`}
                      >
                        {formatSignedPct(item.drawdown_52w_pct)}
                      </td>
                      <LevelCell
                        point={item.ema20}
                        dist={item.dist_ema20_pct}
                        category={item.category}
                      />
                      <LevelCell
                        point={item.ma50}
                        dist={item.dist_ma50_pct}
                        category={item.category}
                      />
                      <LevelCell
                        point={item.ma200}
                        dist={item.dist_ma200_pct}
                        category={item.category}
                        className="pl-3 pr-4"
                      />
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Row 2: 4-Factor Sentiment (Left) + VIX Thermometer & Index Drawdowns (Right) */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Self-Calculated 4-Factor Market Sentiment */}
        <SpotlightCard className="lg:col-span-7 rounded-[var(--radius-card)] border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] p-5 flex flex-col justify-between gap-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="text-xs text-[var(--text-muted)]">自算四因子市场情绪指数</div>
              <div className="mt-1.5 flex items-baseline gap-3">
                <span
                  className="text-4xl font-bold font-num tracking-tight"
                  style={{
                    color: sentimentColor(data.sentiment?.composite_score ?? 50),
                  }}
                >
                  {data.sentiment ? (
                    <RollingNumber value={String(Math.round(data.sentiment.composite_score))} />
                  ) : (
                    "—"
                  )}
                </span>
                <span className="px-2 py-0.5 rounded-[var(--radius-pill)] text-xs font-bold bg-[var(--bg-elevated)] border-[1.5px] border-[var(--border-strong)]">
                  {data.sentiment?.regime_cn ?? "—"}
                </span>
              </div>
            </div>

            {data.sentiment?.cnn && (
              <div className="rounded-[var(--radius-control)] border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3.5 py-2 text-right">
                <div className="text-[11px] text-[var(--text-muted)]">CNN 恐惧贪婪对照</div>
                <div className="mt-0.5 flex items-baseline justify-end gap-2 font-num">
                  <span className="text-base font-semibold">
                    {Math.round(data.sentiment.cnn.score)}
                  </span>
                  <span className="text-[11px] text-[var(--text-muted)]">
                    1周前 {data.sentiment.cnn.previous_1_week ?? "—"} · 1月前{" "}
                    {data.sentiment.cnn.previous_1_month ?? "—"}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* 0-100 Gradient Gauge Bar */}
          <div>
            <div className="relative h-2 rounded-full bg-gradient-to-r from-red-500 via-amber-400 to-emerald-500">
              {data.sentiment && (
                <div
                  className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-white border-2 border-[#0b0e14] shadow-[var(--shadow-card)]"
                  style={{ left: `${Math.min(100, Math.max(0, data.sentiment.composite_score))}%` }}
                />
              )}
            </div>
            <div className="mt-1.5 flex justify-between text-[10px] text-[var(--text-muted)]">
              <span>0 极度恐惧</span>
              <span>25 恐惧</span>
              <span>50 中性</span>
              <span>75 贪婪</span>
              <span>100 极度贪婪</span>
            </div>
          </div>

          {/* 4 Factor Breakdown */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            {data.sentiment?.factors.map((f) => (
              <div
                key={f.key}
                className="rounded-[var(--radius-control)] border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-canvas)] p-3 space-y-1.5"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[var(--text-primary)]">
                    {f.label_cn}{" "}
                    <span className="text-[10px] text-[var(--text-muted)] font-num">
                      {Math.round(f.weight * 100)}%
                    </span>
                  </span>
                  <span className="font-num font-semibold text-[var(--text-primary)]">
                    {f.raw_display}
                  </span>
                </div>
                <div className="h-2 rounded-[var(--radius-pill)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] overflow-hidden">
                  <div
                    className="h-full transition-all"
                    style={{
                      width: `${f.score ?? 0}%`,
                      backgroundColor: sentimentColor(f.score ?? 50),
                    }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                  <span className="truncate">{f.detail_cn}</span>
                  <span className="font-num shrink-0 ml-2">
                    {f.score !== null ? `${Math.round(f.score)}分` : "缺项"}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </SpotlightCard>

        {/* Right: VIX 5Y Thermometer + Major Index Drawdowns + Breadth */}
        <SpotlightCard className="lg:col-span-5 rounded-[var(--radius-card)] border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] p-5 flex flex-col justify-between gap-5">
          {/* VIX 5Y Block */}
          {data.vix && (
            <div className="space-y-3">
              <div className="flex items-baseline justify-between">
                <div>
                  <div className="text-xs text-[var(--text-muted)]">VIX 恐慌温度计（5年分位）</div>
                  <div className="mt-1 flex items-baseline gap-2.5">
                    <span className="text-3xl font-bold font-num">
                      <RollingNumber value={data.vix.latest.toFixed(2)} />
                    </span>
                    <span className="text-xs text-[var(--text-secondary)] font-num">
                      高于近 5 年 {data.vix.percentile_5y.toFixed(0)}% 交易日
                    </span>
                  </div>
                </div>
                <div className="text-right text-[11px] font-num text-[var(--text-muted)]">
                  30日均值 {data.vix.avg_30d.toFixed(2)}
                </div>
              </div>

              <div className="relative h-2.5 rounded-[var(--radius-pill)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] overflow-hidden">
                <div
                  className="h-full bg-[var(--accent-brand)]"
                  style={{ width: `${Math.min(100, data.vix.percentile_5y)}%` }}
                />
              </div>
              <div className="flex justify-between text-[11px] font-num text-[var(--text-muted)]">
                <span>中位数 {data.vix.median_5y}</span>
                <span>75分位 {data.vix.p75_5y}</span>
                <span>90分位 {data.vix.p90_5y}</span>
              </div>
            </div>
          )}

          {/* Major Index 52W Drawdowns */}
          <div className="space-y-2.5 border-t border-[var(--border-subtle)] pt-4">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[var(--text-secondary)]">大盘距 52 周高点回撤</span>
              <span className="text-[11px] font-num text-[var(--text-muted)]">满格 -100%</span>
            </div>
            <div className="space-y-2">
              {drawdownBenchmarks.map((b) => {
                const absDd = Math.min(100, Math.abs(b.drawdown_52w_pct));
                return (
                  <div key={b.symbol} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[var(--text-secondary)]">{b.name_cn}</span>
                      <span className={`font-num font-medium ${pctTextStyle(b.drawdown_52w_pct)}`}>
                        {formatSignedPct(b.drawdown_52w_pct)}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-[var(--bg-elevated)] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[var(--down)]/80"
                        style={{ width: `${absDd}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Core Pool Breadth */}
          {data.breadth && (
            <div className="space-y-2 border-t border-[var(--border-subtle)] pt-4">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[var(--text-secondary)]">
                  核心池涨跌宽度（{data.breadth.total_tracked} 只）
                </span>
                <span className="font-num text-[11px] text-[var(--text-muted)]">
                  站上 MA50: {data.breadth.above_ma50_count}/{data.breadth.total_tracked} (
                  {data.breadth.above_ma50_pct}%)
                </span>
              </div>
              <div className="h-2 rounded-full overflow-hidden flex bg-[var(--bg-elevated)]">
                <div
                  className="bg-[var(--up)] h-full"
                  style={{
                    width: `${(data.breadth.advancers / Math.max(1, data.breadth.total_tracked)) * 100}%`,
                  }}
                />
                <div
                  className="bg-[var(--down)] h-full ml-auto"
                  style={{
                    width: `${(data.breadth.decliners / Math.max(1, data.breadth.total_tracked)) * 100}%`,
                  }}
                />
              </div>
              <div className="flex justify-between text-[11px] font-num">
                <span className="text-[var(--up)]">上涨 {data.breadth.advancers}</span>
                <span className="text-[var(--text-muted)]">平盘 {data.breadth.unchanged}</span>
                <span className="text-[var(--down)]">下跌 {data.breadth.decliners}</span>
              </div>
            </div>
          )}
        </SpotlightCard>
      </section>

      {/* Row 3: 11 Core Sectors Overview (Left 7) + Top Movers Gainers/Losers (Right 5) */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Sectors */}
        <SpotlightCard className="lg:col-span-7 terminal-card p-5">
          <div className="flex items-center justify-between mb-3.5">
            <div>
              <h2 className="text-sm font-semibold">
                核心赛道今日热度（{data.sectors.length} 赛道）
              </h2>
              <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                按等权平均涨跌幅与 52 周回撤追踪主线资金方向
              </p>
            </div>
            <Link
              to="/sectors"
              className="inline-flex items-center gap-1 text-xs text-[var(--accent-brand)] hover:underline"
            >
              <span>全部板块</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)] text-left">
                  <th className="pb-2 font-medium">赛道</th>
                  <th className="pb-2 font-medium text-right">今日均涨跌</th>
                  <th className="pb-2 font-medium text-right">52W均回撤</th>
                  <th className="pb-2 font-medium text-right hidden sm:table-cell">领涨龙头</th>
                  <th className="pb-2 font-medium text-right hidden md:table-cell">领跌标的</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {data.sectors.map((sec) => (
                  <tr key={sec.key} className="hover:bg-[var(--bg-hover)] transition-colors">
                    <td className="py-2.5 pr-2">
                      <span className="font-medium text-[var(--text-primary)]">{sec.name_cn}</span>
                      <span className="ml-1.5 text-[10px] font-num text-[var(--text-muted)]">
                        {sec.stock_count}
                      </span>
                    </td>
                    <td className="py-2.5 text-right font-num">
                      <div className="inline-flex items-center justify-end gap-2">
                        <div className="hidden sm:flex items-center w-14 h-1.5 rounded-full bg-[var(--bg-elevated)] overflow-hidden relative">
                          <span className="absolute left-1/2 top-0 bottom-0 w-px bg-[var(--border-strong)]" />
                          {sec.avg_change_pct !== null && sec.avg_change_pct !== undefined && (
                            <span
                              className={`h-full rounded-full ${sec.avg_change_pct >= 0 ? "bg-[var(--up)]" : "bg-[var(--down)]"}`}
                              style={{
                                width: `${Math.min(50, Math.abs(sec.avg_change_pct) * 10)}%`,
                                marginLeft:
                                  sec.avg_change_pct >= 0
                                    ? "50%"
                                    : `${50 - Math.min(50, Math.abs(sec.avg_change_pct) * 10)}%`,
                              }}
                            />
                          )}
                        </div>
                        <span
                          className={`font-semibold w-[52px] text-right ${pctTextStyle(sec.avg_change_pct)}`}
                        >
                          {formatSignedPct(sec.avg_change_pct)}
                        </span>
                      </div>
                    </td>
                    <td
                      className={`py-2.5 text-right font-num ${pctTextStyle(sec.avg_drawdown_52w_pct)}`}
                    >
                      {formatSignedPct(sec.avg_drawdown_52w_pct)}
                    </td>
                    <td className="py-2.5 text-right font-num hidden sm:table-cell">
                      {sec.leader_symbol ? (
                        <Link
                          to={`/stock/${encodeURIComponent(sec.leader_symbol)}`}
                          className="hover:underline"
                        >
                          <span className="text-[var(--text-primary)] hover:text-[var(--accent-brand)]">
                            {sec.leader_symbol}
                          </span>{" "}
                          <span className={pctTextStyle(sec.leader_change_pct)}>
                            {formatSignedPct(sec.leader_change_pct)}
                          </span>
                        </Link>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="py-2.5 text-right font-num hidden md:table-cell">
                      {sec.laggard_symbol ? (
                        <Link
                          to={`/stock/${encodeURIComponent(sec.laggard_symbol)}`}
                          className="hover:underline"
                        >
                          <span className="text-[var(--text-secondary)] hover:text-[var(--accent-brand)]">
                            {sec.laggard_symbol}
                          </span>{" "}
                          <span className={pctTextStyle(sec.laggard_change_pct)}>
                            {formatSignedPct(sec.laggard_change_pct)}
                          </span>
                        </Link>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SpotlightCard>

        {/* Right: Top Movers */}
        <SpotlightCard className="lg:col-span-5 terminal-card p-5 flex flex-col">
          <div className="flex items-center justify-between mb-3.5">
            <h2 className="text-sm font-semibold">核心池今日异动</h2>
            <div className="flex items-center rounded-[var(--radius-control)] border border-[var(--border-subtle)] p-0.5 bg-[var(--bg-canvas)] text-xs">
              <button
                type="button"
                onClick={() => setMoverTab("gainers")}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-[var(--radius-pill)] transition-colors ${
                  moverTab === "gainers"
                    ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] font-medium"
                    : "text-[var(--text-muted)]"
                }`}
              >
                <TrendingUp className="w-3 h-3" />
                <span>领涨 Top 5</span>
              </button>
              <button
                type="button"
                onClick={() => setMoverTab("losers")}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-[var(--radius-pill)] transition-colors ${
                  moverTab === "losers"
                    ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] font-medium"
                    : "text-[var(--text-muted)]"
                }`}
              >
                <TrendingDown className="w-3 h-3" />
                <span>领跌 Top 5</span>
              </button>
            </div>
          </div>

          <div className="divide-y divide-[var(--border-subtle)] flex-1">
            {movers.map((m) => {
              const starred = watchSymbols.includes(m.symbol);
              return (
                <div
                  key={m.symbol}
                  className="py-3 flex items-center justify-between gap-3 hover:bg-[var(--bg-hover)] -mx-2 px-2 rounded-[var(--radius-control)] transition-colors"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => toggleSymbol(m.symbol)}
                      aria-label={starred ? `移出自选 ${m.symbol}` : `加入自选 ${m.symbol}`}
                      title={starred ? "移出自选" : "加入自选"}
                      className={`p-1 rounded-[var(--radius-pill)] transition-colors cursor-pointer shrink-0 ${
                        starred
                          ? "text-amber-400 hover:bg-amber-500/10"
                          : "text-[var(--text-muted)] hover:text-amber-400 hover:bg-[var(--bg-elevated)]"
                      }`}
                    >
                      <Star
                        className="w-3.5 h-3.5"
                        fill={starred ? "currentColor" : "none"}
                        strokeWidth={1.6}
                      />
                    </button>
                    <Link to={`/stock/${encodeURIComponent(m.symbol)}`} className="min-w-0 group">
                      <div className="font-num font-semibold text-sm text-[var(--text-primary)] group-hover:text-[var(--accent-brand)] transition-colors">
                        {m.symbol}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] truncate">
                        {m.sector_cn} · 距高 {formatSignedPct(m.drawdown_52w_pct)}
                      </div>
                    </Link>
                  </div>

                  <div className="hidden sm:block">
                    <Sparkline
                      data={m.sparkline_30d}
                      positive={m.change_pct >= 0}
                      width={64}
                      height={22}
                    />
                  </div>

                  <div className="text-right font-num shrink-0">
                    <div className="text-sm font-medium text-[var(--text-primary)]">
                      {formatPrice(m.price)}
                    </div>
                    <div
                      className={`mt-0.5 text-[11px] font-semibold ${pctTextStyle(m.change_pct)}`}
                    >
                      {formatSignedPct(m.change_pct)}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </SpotlightCard>
      </section>

      {/* Row 4: FRED Core Macro Indicators */}
      {data.macro.length > 0 && (
        <section className="rounded-[var(--radius-card)] border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold">美国核心宏观指标（FRED 官方源）</h2>
            <span className="text-[11px] text-[var(--text-muted)]">最新公布期次与前值变动</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {data.macro.map((m) => (
              <div
                key={m.series_id}
                className="rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 space-y-1"
              >
                <div className="text-[11px] text-[var(--text-muted)] truncate">{m.label_cn}</div>
                <div className="text-base font-semibold font-num text-[var(--text-primary)]">
                  {m.display_value}
                </div>
                <div className="flex items-center justify-between text-[10px] font-num text-[var(--text-muted)]">
                  <span>{m.obs_date}</span>
                  <span>{m.delta_display}</span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Row 5: Latest Market Wire (最新市场快讯) */}
      <DashboardLatestWire timezone={timezone} />
    </div>
  );
}

function DashboardLatestWire({ timezone }: { timezone: TimezoneMode }) {
  const wireQuery = useWireFeed(undefined, { limit: 60 });
  const latest = (wireQuery.data?.items ?? [])
    .filter((i) => i.category === "macro" || i.category === "sec_8k" || i.category === "mover")
    .slice(0, 5);

  return (
    <section className="rounded-[var(--radius-card)] border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] p-5">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <Radio className="w-4 h-4 text-[var(--accent-brand)]" />
          <h2 className="text-sm font-semibold">最新市场快讯</h2>
          <span className="text-[11px] text-[var(--text-muted)] hidden sm:inline">
            宏观 · SEC 8-K · 盘前异动
          </span>
        </div>
        <Link
          to="/wire"
          className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent-brand)] hover:underline"
        >
          <span>全部快讯</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </Link>
      </div>

      {latest.length === 0 ? (
        <div className="py-4 text-xs text-[var(--text-muted)]">
          暂无快讯数据，可前往{" "}
          <Link to="/wire" className="text-[var(--accent-brand)] hover:underline">
            /wire
          </Link>{" "}
          同步。
        </div>
      ) : (
        <div className="divide-y divide-[var(--border-subtle)]">
          {latest.map((item) => {
            const optFlow = parseOptionFlowText(item.text);
            return (
              <div key={item.external_id} className="py-2.5 flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 text-[11px]">
                    <span className="font-mono text-[var(--text-muted)]">
                      {formatTimestampInTz(item.published_at, timezone)}
                    </span>
                    <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
                      {optFlow
                        ? "期权"
                        : item.category === "sec_8k"
                          ? "SEC 8-K"
                          : item.category === "macro"
                            ? "宏观"
                            : "异动"}
                    </span>
                    {item.symbols.slice(0, 3).map((sym) => (
                      <Link
                        key={sym}
                        to={`/stock/${sym}?tab=news`}
                        className="font-num text-[11px] font-medium text-[var(--accent-brand)] hover:underline"
                      >
                        ${sym}
                      </Link>
                    ))}
                  </div>
                  <p className="text-xs text-[var(--text-primary)] line-clamp-2">
                    {optFlow ? formatOptionFlowOneLiner(optFlow) : item.text}
                  </p>
                </div>
                <span
                  className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                    item.sentiment === "bullish"
                      ? "bg-[var(--up-bg)] text-[var(--up)]"
                      : item.sentiment === "bearish"
                        ? "bg-[var(--down-bg)] text-[var(--down)]"
                        : "bg-[var(--bg-elevated)] text-[var(--text-muted)]"
                  }`}
                >
                  {item.sentiment === "bullish"
                    ? "偏多"
                    : item.sentiment === "bearish"
                      ? "偏空"
                      : "中性"}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
