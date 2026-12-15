import {
  type InsiderTradeItem,
  useInsiderTrades,
  useInstitutionalOwnership,
  useShortInterest,
  useSyncChipsOwnership,
  useSyncInsiderTrades,
} from "@/features/chips/api";
import { formatCap } from "@/features/tools/cells";
import { formatPrice, formatSignedPct, formatTimestampInTz } from "@/shared/lib/format";
import { usePreferencesStore } from "@/shared/stores/preferences";
import { useWatchlistStore } from "@/shared/stores/watchlist";
import { ExternalLink, Flame, RefreshCw, Search, Star } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";

type ChipsTab = "insider" | "shorts" | "ownership";
type InsiderFilter = "all" | "buy" | "sell" | "cluster" | "exec_buy" | "large_buy" | "watchlist";
type ShortSort = "short_pct" | "short_ratio" | "delta_up" | "delta_down";
type OwnershipSort = "inst_pct" | "top3_pct" | "delta_up" | "delta_down";

const TAG_META: Record<string, { label: string; cls: string }> = {
  cluster: {
    label: "扎堆交易",
    cls: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  },
  exec_buy: {
    label: "一把手买入",
    cls: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  },
  large_buy: {
    label: "大额 ≥$1M",
    cls: "bg-sky-500/15 text-sky-600 dark:text-sky-400",
  },
};

function dirBadge(code: "P" | "S") {
  return code === "P"
    ? "bg-[var(--up-bg)] text-[var(--up)]"
    : "bg-[var(--down-bg)] text-[var(--down)]";
}

function formatShares(shares: number | null | undefined): string {
  if (shares === null || shares === undefined) return "—";
  if (shares >= 1_000_000) return `${(shares / 1_000_000).toFixed(2)}M`;
  if (shares >= 1_000) return `${(shares / 1_000).toFixed(1)}K`;
  return shares.toLocaleString("en-US", { maximumFractionDigits: 0 });
}

export function ChipsPage() {
  const { timezone } = usePreferencesStore();
  const { symbols: watchSymbols } = useWatchlistStore();
  const [tab, setTab] = useState<ChipsTab>("insider");
  const [filter, setFilter] = useState<InsiderFilter>("all");
  const [shortSort, setShortSort] = useState<ShortSort>("short_pct");
  const [ownerSort, setOwnerSort] = useState<OwnershipSort>("inst_pct");
  const [onlyWatchlist, setOnlyWatchlist] = useState(false);
  const [query, setQuery] = useState("");

  const {
    data: insiderData,
    isLoading: insiderLoading,
    isError: insiderError,
  } = useInsiderTrades();
  const { data: shortsData, isLoading: shortsLoading } = useShortInterest();
  const { data: ownerData, isLoading: ownerLoading } = useInstitutionalOwnership();

  const syncInsider = useSyncInsiderTrades();
  const syncOwnership = useSyncChipsOwnership();

  const insiderItems = useMemo(() => insiderData?.items ?? [], [insiderData?.items]);
  const filteredInsider = useMemo(() => {
    const q = query.trim().toUpperCase();
    return insiderItems.filter((it: InsiderTradeItem) => {
      if (filter === "buy" && it.transaction_code !== "P") return false;
      if (filter === "sell" && it.transaction_code !== "S") return false;
      if (filter === "cluster" && !it.signal_tags.includes("cluster")) return false;
      if (filter === "exec_buy" && !it.signal_tags.includes("exec_buy")) return false;
      if (filter === "large_buy" && !it.signal_tags.includes("large_buy")) return false;
      if (filter === "watchlist" && !watchSymbols.includes(it.symbol)) return false;
      if (!q) return true;
      return (
        it.symbol.includes(q) ||
        (it.name?.toUpperCase().includes(q) ?? false) ||
        it.insider_name.toUpperCase().includes(q)
      );
    });
  }, [insiderItems, filter, query, watchSymbols]);

  const filteredShorts = useMemo(() => {
    const q = query.trim().toUpperCase();
    const base = (shortsData?.items ?? []).filter((it) => {
      if (onlyWatchlist && !watchSymbols.includes(it.symbol)) return false;
      if (!q) return true;
      return it.symbol.includes(q) || (it.name?.toUpperCase().includes(q) ?? false);
    });
    return [...base].sort((a, b) => {
      if (shortSort === "short_ratio") return (b.short_ratio ?? -1) - (a.short_ratio ?? -1);
      if (shortSort === "delta_up")
        return (b.short_delta_pct ?? -999) - (a.short_delta_pct ?? -999);
      if (shortSort === "delta_down")
        return (a.short_delta_pct ?? 999) - (b.short_delta_pct ?? 999);
      return (b.short_pct_float ?? -1) - (a.short_pct_float ?? -1);
    });
  }, [shortsData?.items, shortSort, onlyWatchlist, query, watchSymbols]);

  const filteredOwnership = useMemo(() => {
    const q = query.trim().toUpperCase();
    const base = (ownerData?.items ?? []).filter((it) => {
      if (onlyWatchlist && !watchSymbols.includes(it.symbol)) return false;
      if (!q) return true;
      return it.symbol.includes(q) || (it.name?.toUpperCase().includes(q) ?? false);
    });
    return [...base].sort((a, b) => {
      if (ownerSort === "top3_pct") return (b.top3_pct ?? -1) - (a.top3_pct ?? -1);
      if (ownerSort === "delta_up") return (b.inst_delta_pct ?? -999) - (a.inst_delta_pct ?? -999);
      if (ownerSort === "delta_down") return (a.inst_delta_pct ?? 999) - (b.inst_delta_pct ?? 999);
      return (b.inst_own_pct ?? -1) - (a.inst_own_pct ?? -1);
    });
  }, [ownerData?.items, ownerSort, onlyWatchlist, query, watchSymbols]);

  const isSyncing = tab === "insider" ? syncInsider.isPending : syncOwnership.isPending;
  const lastSynced =
    tab === "insider"
      ? insiderData?.last_synced_at
      : tab === "shorts"
        ? shortsData?.last_synced_at
        : ownerData?.last_synced_at;

  return (
    <div className="space-y-4">
      {/* Header */}
      <section className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight flex items-center gap-2">
            <Flame className="w-4 h-4 text-[var(--accent-brand)]" strokeWidth={1.6} />
            筹码与内部人
          </h1>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
            SEC EDGAR Form 4 高管买卖 · 做空与回补天数 · 13F 机构持股集中度与归档变化
          </p>
        </div>

        <div className="flex items-center gap-2">
          {lastSynced && (
            <span className="text-[11px] font-num text-[var(--text-muted)] hidden sm:inline">
              同步于 {formatTimestampInTz(lastSynced, timezone)}
            </span>
          )}
          <button
            type="button"
            disabled={isSyncing}
            onClick={() => (tab === "insider" ? syncInsider.mutate() : syncOwnership.mutate())}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-xs text-[var(--text-secondary)] disabled:opacity-60 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? "animate-spin" : ""}`} />
            <span>
              {isSyncing ? "正在同步..." : tab === "insider" ? "同步 Form 4" : "同步做空与机构"}
            </span>
          </button>
        </div>
      </section>

      {/* 3-Tab Switcher */}
      <div className="inline-flex items-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 gap-1">
        {(
          [
            { key: "insider", label: "内部人交易 (Form 4)", count: insiderData?.total_trades },
            { key: "shorts", label: "做空监控", count: shortsData?.total_count },
            { key: "ownership", label: "机构持股 (13F)", count: ownerData?.total_count },
          ] as const
        ).map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs transition-colors ${
              tab === t.key
                ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] font-medium shadow-sm"
                : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
            }`}
          >
            <span>{t.label}</span>
            {t.count !== undefined && (
              <span className="font-num text-[10px] opacity-75">{t.count}</span>
            )}
          </button>
        ))}
      </div>

      {/* Tab 1: Insider Trading */}
      {tab === "insider" && (
        <div className="space-y-3">
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  { key: "all", label: "全部", count: insiderData?.total_trades ?? 0 },
                  { key: "buy", label: "仅看买入", count: insiderData?.buy_count ?? 0 },
                  { key: "sell", label: "仅看卖出", count: insiderData?.sell_count ?? 0 },
                  { key: "cluster", label: "扎堆交易", count: insiderData?.cluster_count ?? 0 },
                  { key: "exec_buy", label: "一把手买", count: insiderData?.exec_buy_count ?? 0 },
                  {
                    key: "large_buy",
                    label: "大额 ≥$1M",
                    count: insiderData?.large_buy_count ?? 0,
                  },
                  { key: "watchlist", label: "仅看自选" },
                ] as const
              ).map((f) => {
                const active = filter === f.key;
                return (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => setFilter(f.key)}
                    className={`px-2.5 py-1 rounded-md text-[11px] whitespace-nowrap transition-colors flex items-center gap-1.5 ${
                      active
                        ? "bg-[var(--accent-brand)] text-white font-medium"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <span>{f.label}</span>
                    {"count" in f && (
                      <span
                        className={`font-num text-[10px] ${active ? "text-white/80" : "text-[var(--text-muted)]"}`}
                      >
                        {f.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2 px-2.5 h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 focus-within:border-[var(--accent-brand)] w-full sm:w-52">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="代码 / 公司 / 高管..."
                className="flex-1 bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none min-w-0"
              />
            </div>
          </div>

          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 lg:p-4">
            {insiderLoading ? (
              <div className="space-y-2 animate-pulse">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div
                    key={`ck-${i.toString()}`}
                    className="h-12 rounded-lg bg-[var(--bg-elevated)]/40"
                  />
                ))}
              </div>
            ) : insiderError ? (
              <div className="py-10 text-center text-xs text-rose-500">
                读取内部人交易数据失败，请检查后端与 MongoDB 连接。
              </div>
            ) : insiderItems.length === 0 ? (
              <div className="py-12 text-center space-y-3">
                <div className="text-xs text-[var(--text-secondary)]">
                  MongoDB 尚未初始化 SEC Form 4 内部人交易记录
                </div>
                <button
                  type="button"
                  disabled={syncInsider.isPending}
                  onClick={() => syncInsider.mutate()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium bg-[var(--accent-brand)] text-white disabled:opacity-60"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${syncInsider.isPending ? "animate-spin" : ""}`}
                  />
                  <span>
                    {syncInsider.isPending ? "正在从 SEC EDGAR 拉取..." : "立即同步核心龙头 Form 4"}
                  </span>
                </button>
              </div>
            ) : filteredInsider.length === 0 ? (
              <div className="py-10 text-center text-xs text-[var(--text-muted)]">
                当前筛选条件下暂无符合的 Form 4 买卖记录。
              </div>
            ) : (
              <>
                <div className="hidden lg:block overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)] text-left">
                        <th className="pb-2 pl-1 pr-3 font-medium whitespace-nowrap">交易日</th>
                        <th className="pb-2 px-3 font-medium whitespace-nowrap">标的</th>
                        <th className="pb-2 px-3 font-medium whitespace-nowrap">高管与职务</th>
                        <th className="pb-2 px-3 font-medium whitespace-nowrap">方向</th>
                        <th className="pb-2 px-3 font-medium text-right whitespace-nowrap">
                          股数 / 均价
                        </th>
                        <th className="pb-2 px-3 font-medium text-right whitespace-nowrap">
                          交易金额
                        </th>
                        <th className="pb-2 px-3 font-medium whitespace-nowrap">异动信号</th>
                        <th className="pb-2 pl-3 pr-1 font-medium text-right whitespace-nowrap">
                          原文
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)]">
                      {filteredInsider.map((it) => {
                        const inWatch = watchSymbols.includes(it.symbol);
                        return (
                          <tr
                            key={it.external_id}
                            className="hover:bg-[var(--bg-hover)] transition-colors"
                          >
                            <td className="py-2.5 pl-1 pr-3 font-num text-[var(--text-secondary)] whitespace-nowrap">
                              {it.transaction_date}
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <Link
                                to={`/stock/${encodeURIComponent(it.symbol)}`}
                                className="inline-flex items-center gap-1.5 font-num font-semibold text-[var(--text-primary)] hover:text-[var(--accent-brand)]"
                              >
                                {inWatch && (
                                  <Star
                                    className="w-3 h-3 text-amber-400 shrink-0"
                                    fill="currentColor"
                                  />
                                )}
                                <span>{it.symbol}</span>
                              </Link>
                              {it.sector_cn && (
                                <div className="text-[10px] text-[var(--text-muted)]">
                                  {it.sector_cn}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 max-w-[220px]">
                              <div className="font-medium text-[var(--text-primary)] truncate">
                                {it.insider_name}
                              </div>
                              <div className="text-[10px] text-[var(--text-muted)] truncate">
                                {it.insider_title}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <span
                                className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-medium ${dirBadge(it.transaction_code)}`}
                              >
                                {it.transaction_code === "P" ? "买入" : "卖出"}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-right font-num whitespace-nowrap">
                              <div className="text-[var(--text-primary)]">
                                {formatShares(it.shares)} 股
                              </div>
                              <div className="text-[10px] text-[var(--text-muted)]">
                                {it.price > 0 ? `$${formatPrice(it.price)}` : "—"}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-right font-num font-medium whitespace-nowrap">
                              {it.value_usd > 0 ? formatCap(it.value_usd) : "—"}
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <div className="flex items-center gap-1 flex-wrap">
                                {it.signal_tags.length === 0 ? (
                                  <span className="text-[var(--text-muted)]">—</span>
                                ) : (
                                  it.signal_tags.map((tag) => {
                                    const meta = TAG_META[tag];
                                    return (
                                      <span
                                        key={tag}
                                        className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${meta?.cls ?? ""}`}
                                      >
                                        {meta?.label ?? tag}
                                      </span>
                                    );
                                  })
                                )}
                              </div>
                            </td>
                            <td className="py-2.5 pl-3 pr-1 text-right whitespace-nowrap">
                              <a
                                href={it.sec_url}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] text-[var(--accent-brand)] hover:underline"
                              >
                                <span>SEC</span>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Mobile cards */}
                <div className="lg:hidden divide-y divide-[var(--border-subtle)]/70">
                  {filteredInsider.map((it) => (
                    <div key={it.external_id} className="py-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Link
                            to={`/stock/${encodeURIComponent(it.symbol)}`}
                            className="font-num font-semibold text-sm text-[var(--text-primary)]"
                          >
                            {it.symbol}
                          </Link>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${dirBadge(it.transaction_code)}`}
                          >
                            {it.transaction_code === "P" ? "买入" : "卖出"}
                          </span>
                          {it.signal_tags.map((tag) => {
                            const meta = TAG_META[tag];
                            return (
                              <span
                                key={tag}
                                className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${meta?.cls ?? ""}`}
                              >
                                {meta?.label ?? tag}
                              </span>
                            );
                          })}
                        </div>
                        <span className="font-num font-semibold text-xs">
                          {it.value_usd > 0 ? formatCap(it.value_usd) : "—"}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                        <span className="truncate">
                          {it.insider_name} · {it.insider_title}
                        </span>
                        <span className="font-num shrink-0 ml-2">{it.transaction_date}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Tab 2: Short Interest */}
      {tab === "shorts" && (
        <div className="space-y-3">
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  { key: "short_pct", label: "做空比例最高" },
                  { key: "short_ratio", label: "回补天数最长" },
                  { key: "delta_up", label: "空头加仓最多" },
                  { key: "delta_down", label: "空头撤退最多" },
                ] as const
              ).map((s) => (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => setShortSort(s.key)}
                  className={`px-2.5 py-1 rounded-md text-[11px] whitespace-nowrap transition-colors ${
                    shortSort === s.key
                      ? "bg-[var(--accent-brand)] text-white font-medium"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {s.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setOnlyWatchlist((v) => !v)}
                className={`px-2.5 py-1 rounded-md text-[11px] whitespace-nowrap transition-colors ${
                  onlyWatchlist
                    ? "bg-amber-500/15 text-amber-500 font-medium"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                }`}
              >
                仅看自选
              </button>
            </div>

            <div className="flex items-center gap-2 px-2.5 h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 focus-within:border-[var(--accent-brand)] w-full sm:w-48">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="代码 / 名称..."
                className="flex-1 bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none min-w-0"
              />
            </div>
          </div>

          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 lg:p-4">
            {shortsLoading ? (
              <div className="py-10 text-center text-xs text-[var(--text-muted)]">加载中...</div>
            ) : (shortsData?.items.length ?? 0) === 0 ? (
              <div className="py-12 text-center space-y-3">
                <div className="text-xs text-[var(--text-secondary)]">
                  尚未同步核心龙头的做空与机构快照
                </div>
                <button
                  type="button"
                  disabled={syncOwnership.isPending}
                  onClick={() => syncOwnership.mutate()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium bg-[var(--accent-brand)] text-white disabled:opacity-60"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${syncOwnership.isPending ? "animate-spin" : ""}`}
                  />
                  <span>
                    {syncOwnership.isPending ? "正在同步..." : "立即同步核心龙头做空与机构"}
                  </span>
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)] text-left">
                      <th className="pb-2 pl-1 pr-3 font-medium">标的</th>
                      <th className="pb-2 px-3 font-medium text-right">做空占流通股</th>
                      <th className="pb-2 px-3 font-medium text-right">回补天数</th>
                      <th className="pb-2 px-3 font-medium text-right">本期做空股数</th>
                      <th className="pb-2 px-3 font-medium text-right">较上月变化</th>
                      <th className="pb-2 pl-3 pr-1 font-medium text-right">结算日</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {filteredShorts.map((it) => (
                      <tr key={it.symbol} className="hover:bg-[var(--bg-hover)] transition-colors">
                        <td className="py-2.5 pl-1 pr-3 whitespace-nowrap">
                          <Link
                            to={`/stock/${encodeURIComponent(it.symbol)}`}
                            className="inline-flex items-center gap-1.5 font-num font-semibold text-[var(--text-primary)] hover:text-[var(--accent-brand)]"
                          >
                            {watchSymbols.includes(it.symbol) && (
                              <Star className="w-3 h-3 text-amber-400" fill="currentColor" />
                            )}
                            <span>{it.symbol}</span>
                          </Link>
                          <div className="text-[10px] text-[var(--text-muted)] truncate max-w-[180px]">
                            {it.name}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-num font-semibold whitespace-nowrap">
                          {it.short_pct_float !== null && it.short_pct_float !== undefined
                            ? `${it.short_pct_float.toFixed(2)}%`
                            : "—"}
                        </td>
                        <td className="py-2.5 px-3 text-right font-num whitespace-nowrap">
                          {it.short_ratio !== null && it.short_ratio !== undefined
                            ? `${it.short_ratio.toFixed(1)} 天`
                            : "—"}
                        </td>
                        <td className="py-2.5 px-3 text-right font-num text-[var(--text-secondary)] whitespace-nowrap">
                          {formatShares(it.shares_short)}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-num font-medium whitespace-nowrap ${
                            (it.short_delta_pct ?? 0) > 0
                              ? "text-rose-500"
                              : (it.short_delta_pct ?? 0) < 0
                                ? "text-emerald-500"
                                : "text-[var(--text-muted)]"
                          }`}
                        >
                          {formatSignedPct(it.short_delta_pct)}
                        </td>
                        <td className="py-2.5 pl-3 pr-1 text-right font-num text-[var(--text-muted)] whitespace-nowrap">
                          {it.short_date ?? "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tab 3: Institutional Ownership (13F) */}
      {tab === "ownership" && (
        <div className="space-y-3">
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  { key: "inst_pct", label: "机构总占比最高" },
                  { key: "top3_pct", label: "前三大机构集中度" },
                  { key: "delta_up", label: "机构增持最多" },
                  { key: "delta_down", label: "机构减持最多" },
                ] as const
              ).map((s) => (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => setOwnerSort(s.key)}
                  className={`px-2.5 py-1 rounded-md text-[11px] whitespace-nowrap transition-colors ${
                    ownerSort === s.key
                      ? "bg-[var(--accent-brand)] text-white font-medium"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {s.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setOnlyWatchlist((v) => !v)}
                className={`px-2.5 py-1 rounded-md text-[11px] whitespace-nowrap transition-colors ${
                  onlyWatchlist
                    ? "bg-amber-500/15 text-amber-500 font-medium"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                }`}
              >
                仅看自选
              </button>
            </div>

            <div className="flex items-center gap-2 px-2.5 h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 focus-within:border-[var(--accent-brand)] w-full sm:w-48">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="代码 / 名称..."
                className="flex-1 bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none min-w-0"
              />
            </div>
          </div>

          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 lg:p-4">
            {ownerLoading ? (
              <div className="py-10 text-center text-xs text-[var(--text-muted)]">加载中...</div>
            ) : (ownerData?.items.length ?? 0) === 0 ? (
              <div className="py-12 text-center space-y-3">
                <div className="text-xs text-[var(--text-secondary)]">
                  尚未同步核心龙头的 13F 机构持股快照
                </div>
                <button
                  type="button"
                  disabled={syncOwnership.isPending}
                  onClick={() => syncOwnership.mutate()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium bg-[var(--accent-brand)] text-white disabled:opacity-60"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${syncOwnership.isPending ? "animate-spin" : ""}`}
                  />
                  <span>
                    {syncOwnership.isPending ? "正在同步..." : "立即同步核心龙头机构持股"}
                  </span>
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)] text-left">
                      <th className="pb-2 pl-1 pr-3 font-medium">标的</th>
                      <th className="pb-2 px-3 font-medium text-right">机构总占比</th>
                      <th className="pb-2 px-3 font-medium text-right">前三大合计</th>
                      <th className="pb-2 px-3 font-medium text-right">内部人占比</th>
                      <th className="pb-2 px-3 font-medium text-right">较上期变化</th>
                      <th className="pb-2 pl-3 pr-1 font-medium">第一大机构</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {filteredOwnership.map((it) => {
                      const top1 = it.top_holders[0];
                      return (
                        <tr
                          key={it.symbol}
                          className="hover:bg-[var(--bg-hover)] transition-colors"
                        >
                          <td className="py-2.5 pl-1 pr-3 whitespace-nowrap">
                            <Link
                              to={`/stock/${encodeURIComponent(it.symbol)}`}
                              className="inline-flex items-center gap-1.5 font-num font-semibold text-[var(--text-primary)] hover:text-[var(--accent-brand)]"
                            >
                              {watchSymbols.includes(it.symbol) && (
                                <Star className="w-3 h-3 text-amber-400" fill="currentColor" />
                              )}
                              <span>{it.symbol}</span>
                            </Link>
                            <div className="text-[10px] text-[var(--text-muted)] truncate max-w-[180px]">
                              {it.name}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-num font-semibold whitespace-nowrap">
                            {it.inst_own_pct !== null && it.inst_own_pct !== undefined
                              ? `${it.inst_own_pct.toFixed(2)}%`
                              : "—"}
                          </td>
                          <td className="py-2.5 px-3 text-right font-num text-[var(--text-secondary)] whitespace-nowrap">
                            {it.top3_pct !== null && it.top3_pct !== undefined
                              ? `${it.top3_pct.toFixed(2)}%`
                              : "—"}
                          </td>
                          <td className="py-2.5 px-3 text-right font-num text-[var(--text-muted)] whitespace-nowrap">
                            {it.insider_own_pct !== null && it.insider_own_pct !== undefined
                              ? `${it.insider_own_pct.toFixed(2)}%`
                              : "—"}
                          </td>
                          <td
                            className={`py-2.5 px-3 text-right font-num font-medium whitespace-nowrap ${
                              (it.inst_delta_pct ?? 0) > 0
                                ? "text-emerald-500"
                                : (it.inst_delta_pct ?? 0) < 0
                                  ? "text-rose-500"
                                  : "text-[var(--text-muted)]"
                            }`}
                          >
                            {it.inst_delta_pct !== null && it.inst_delta_pct !== undefined
                              ? `${it.inst_delta_pct > 0 ? "+" : ""}${it.inst_delta_pct.toFixed(2)} pp`
                              : "首期归档"}
                          </td>
                          <td className="py-2.5 pl-3 pr-1 text-[var(--text-secondary)] truncate max-w-[240px]">
                            {top1 ? `${top1.holder} (${top1.pct_held?.toFixed(2) ?? "—"}%)` : "—"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
