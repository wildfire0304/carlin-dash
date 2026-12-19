import {
  type InsiderTradeItem,
  useInsiderTrades,
  useInstitutionalOwnership,
  useShortInterest,
  useSyncChipsOwnership,
  useSyncInsiderTrades,
} from "@/features/chips/api";
import { InfiniteScrollSentinel } from "@/shared/components/InfiniteScrollSentinel";
import { formatPrice, formatTimestampInTz } from "@/shared/lib/format";
import { useUrlParam } from "@/shared/lib/urlState";
import { usePreferencesStore } from "@/shared/stores/preferences";
import { useWatchlistStore } from "@/shared/stores/watchlist";
import { Button, SegmentedTabs } from "@/shared/ui";
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Info,
  RefreshCw,
  Search,
  Star,
} from "lucide-react";
import { Fragment, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

type ChipsTab = "insider" | "shorts" | "ownership";
type InsiderFilter =
  | "all"
  | "buy"
  | "sell"
  | "congress"
  | "cluster_buy"
  | "exec_buy"
  | "large_buy"
  | "cluster_sell"
  | "watchlist";
type ShortSort = "short_pct" | "short_ratio" | "delta_up" | "delta_down";
type ShortBucketKey = "all" | "lt2" | "2_5" | "5_10" | "10_20" | "ge20";
type OwnershipSort = "inst_pct" | "top3_pct" | "delta_up" | "delta_down";

const TAG_META: Record<string, { label: string; cls: string }> = {
  cluster_buy: {
    label: "扎堆买入",
    cls: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  },
  exec_buy: {
    label: "一把手买入",
    cls: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  },
  large_buy: {
    label: "大额 ≥1M",
    cls: "bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]",
  },
  cluster_sell: {
    label: "集中减持",
    cls: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  },
};

const SHORT_BUCKETS: { key: ShortBucketKey; label: string; color: string }[] = [
  { key: "lt2", label: "< 2%", color: "bg-slate-400/50" },
  { key: "2_5", label: "2–5%", color: "bg-[var(--accent-brand)]/60" },
  { key: "5_10", label: "5–10%", color: "bg-amber-500/70" },
  { key: "10_20", label: "10–20%", color: "bg-orange-500/80" },
  { key: "ge20", label: "≥ 20%", color: "bg-rose-500/85" },
];

function shortBucketOf(pct: number | null | undefined): ShortBucketKey {
  if (pct === null || pct === undefined || pct < 2) return "lt2";
  if (pct < 5) return "2_5";
  if (pct < 10) return "5_10";
  if (pct < 20) return "10_20";
  return "ge20";
}

function formatTradeUsd(val: number): string {
  if (!val || val <= 0) return "—";
  if (val >= 1e9) return `${(val / 1e9).toFixed(2)}B`;
  if (val >= 1e6) return `${(val / 1e6).toFixed(2)}M`;
  if (val >= 1e3) return `${(val / 1e3).toFixed(1)}K`;
  return `${Math.round(val).toLocaleString("en-US")}`;
}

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

/** FINRA short-interest settlement dates fall around the 15th and month-end; the next one
 *  is the opposite half of the same / following month. Used only for the "下次结算" hint. */
function nextFinraSettlement(settlement: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(settlement);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (day <= 20) {
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return `${year}-${String(month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
  }
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;
  return `${nextYear}-${String(nextMonth).padStart(2, "0")}-15`;
}

export function ChipsPage() {
  const { timezone } = usePreferencesStore();
  const { symbols: watchSymbols, toggleSymbol } = useWatchlistStore();

  const renderWatchButton = (symbol: string) => {
    const active = watchSymbols.includes(symbol);
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          toggleSymbol(symbol);
        }}
        aria-label={active ? `移出自选 ${symbol}` : `加入自选 ${symbol}`}
        title={active ? "移出自选" : "加入自选"}
        className={`p-1 rounded-[var(--radius-pill)] transition-colors cursor-pointer shrink-0 ${
          active
            ? "text-amber-400 hover:bg-amber-500/10"
            : "text-[var(--text-muted)] hover:text-amber-400 hover:bg-[var(--bg-elevated)]"
        }`}
      >
        <Star className="w-3.5 h-3.5" fill={active ? "currentColor" : "none"} strokeWidth={1.6} />
      </button>
    );
  };
  const [, setSearchParams] = useSearchParams();
  const [tab] = useUrlParam<ChipsTab>("tab", "insider", ["insider", "shorts", "ownership"]);
  const [filter, setFilter] = useUrlParam<InsiderFilter>("filter", "all", [
    "all",
    "buy",
    "sell",
    "congress",
    "cluster_buy",
    "exec_buy",
    "large_buy",
    "cluster_sell",
    "watchlist",
  ]);
  const [shortSort, setShortSort] = useUrlParam<ShortSort>("ssort", "short_pct", [
    "short_pct",
    "short_ratio",
    "delta_up",
    "delta_down",
  ]);
  const [shortBucket, setShortBucket] = useUrlParam<ShortBucketKey>("sbucket", "all", [
    "all",
    "lt2",
    "2_5",
    "5_10",
    "10_20",
    "ge20",
  ]);
  const [ownerSort, setOwnerSort] = useUrlParam<OwnershipSort>("osort", "inst_pct", [
    "inst_pct",
    "top3_pct",
    "delta_up",
    "delta_down",
  ]);
  const [expandedOwner, setExpandedOwner] = useState<string | null>(null);
  const [wlParam, setWlParam] = useUrlParam<"0" | "1">("wl", "0", ["0", "1"]);
  const onlyWatchlist = wlParam === "1";
  const setOnlyWatchlist = (next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === "function" ? next(onlyWatchlist) : next;
    setWlParam(resolved ? "1" : "0");
  };
  const [query, setQuery] = useUrlParam<string>("q", "");
  const [visibleCount, setVisibleCount] = useState(20);

  const {
    data: insiderData,
    isLoading: insiderLoading,
    isError: insiderError,
  } = useInsiderTrades();
  const { data: shortsData, isLoading: shortsLoading } = useShortInterest();
  const { data: ownerData, isLoading: ownerLoading } = useInstitutionalOwnership();

  const syncInsider = useSyncInsiderTrades();
  const syncOwnership = useSyncChipsOwnership();

  const switchTab = (next: ChipsTab) => {
    setSearchParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        if (next === "insider") p.delete("tab");
        else p.set("tab", next);
        p.delete("q");
        return p;
      },
      { replace: true },
    );
    setVisibleCount(20);
  };

  const insiderItems = useMemo(() => insiderData?.items ?? [], [insiderData?.items]);
  const insiderQueried = useMemo(() => {
    const q = query.trim().toUpperCase();
    if (!q) return insiderItems;
    return insiderItems.filter(
      (it: InsiderTradeItem) =>
        it.symbol.includes(q) ||
        (it.name?.toUpperCase().includes(q) ?? false) ||
        it.insider_name.toUpperCase().includes(q),
    );
  }, [insiderItems, query]);

  const insiderCounts = useMemo(() => {
    let buy = 0;
    let sell = 0;
    let congress = 0;
    let clusterBuy = 0;
    let clusterSell = 0;
    let execBuy = 0;
    let largeBuy = 0;
    let watchlist = 0;
    for (const it of insiderQueried) {
      if (it.transaction_code === "P") buy += 1;
      else sell += 1;
      if (it.source_type === "congress") congress += 1;
      if (it.signal_tags.includes("cluster_buy")) clusterBuy += 1;
      if (it.signal_tags.includes("cluster_sell")) clusterSell += 1;
      if (it.signal_tags.includes("exec_buy")) execBuy += 1;
      if (it.signal_tags.includes("large_buy")) largeBuy += 1;
      if (watchSymbols.includes(it.symbol)) watchlist += 1;
    }
    return {
      all: insiderQueried.length,
      buy,
      sell,
      congress,
      cluster_buy: clusterBuy,
      cluster_sell: clusterSell,
      exec_buy: execBuy,
      large_buy: largeBuy,
      watchlist,
    };
  }, [insiderQueried, watchSymbols]);

  const filteredInsider = useMemo(() => {
    return insiderQueried.filter((it: InsiderTradeItem) => {
      if (filter === "buy" && it.transaction_code !== "P") return false;
      if (filter === "sell" && it.transaction_code !== "S") return false;
      if (filter === "congress" && it.source_type !== "congress") return false;
      if (filter === "cluster_buy" && !it.signal_tags.includes("cluster_buy")) return false;
      if (filter === "cluster_sell" && !it.signal_tags.includes("cluster_sell")) return false;
      if (filter === "exec_buy" && !it.signal_tags.includes("exec_buy")) return false;
      if (filter === "large_buy" && !it.signal_tags.includes("large_buy")) return false;
      if (filter === "watchlist" && !watchSymbols.includes(it.symbol)) return false;
      return true;
    });
  }, [insiderQueried, filter, watchSymbols]);

  const shortDistribution = useMemo(() => {
    const all = shortsData?.items ?? [];
    const counts: Record<ShortBucketKey, number> = {
      all: all.length,
      lt2: 0,
      "2_5": 0,
      "5_10": 0,
      "10_20": 0,
      ge20: 0,
    };
    const vals: number[] = [];
    for (const it of all) {
      counts[shortBucketOf(it.short_pct_float)] += 1;
      if (it.short_pct_float !== null && it.short_pct_float !== undefined) {
        vals.push(it.short_pct_float);
      }
    }
    vals.sort((a, b) => b - a);
    const top10Avg =
      vals.length > 0
        ? vals.slice(0, 10).reduce((a, b) => a + b, 0) / Math.min(10, vals.length)
        : 0;
    const mid = Math.floor(vals.length / 2);
    const median =
      vals.length === 0 ? 0 : vals.length % 2 === 1 ? vals[mid] : (vals[mid - 1] + vals[mid]) / 2;
    return { counts, median, top10Avg, total: all.length };
  }, [shortsData?.items]);

  const filteredShorts = useMemo(() => {
    const q = query.trim().toUpperCase();
    const base = (shortsData?.items ?? []).filter((it) => {
      if (onlyWatchlist && !watchSymbols.includes(it.symbol)) return false;
      if (shortBucket !== "all" && shortBucketOf(it.short_pct_float) !== shortBucket) return false;
      if (!q) return true;
      return it.symbol.includes(q) || (it.name?.toUpperCase().includes(q) ?? false);
    });
    return [...base].sort((a, b) => {
      if (shortSort === "short_ratio") return (b.short_ratio ?? -1) - (a.short_ratio ?? -1);
      if (shortSort === "delta_up" || shortSort === "delta_down") {
        // Keep tiny <1% short interest stocks after meaningful >=1% stocks
        const aSig = (a.short_pct_float ?? 0) >= 1 ? 1 : 0;
        const bSig = (b.short_pct_float ?? 0) >= 1 ? 1 : 0;
        if (aSig !== bSig) return bSig - aSig;
        const av = a.short_delta_pp ?? a.short_delta_pct ?? 0;
        const bv = b.short_delta_pp ?? b.short_delta_pct ?? 0;
        return shortSort === "delta_up" ? bv - av : av - bv;
      }
      return (b.short_pct_float ?? -1) - (a.short_pct_float ?? -1);
    });
  }, [shortsData?.items, shortSort, shortBucket, onlyWatchlist, query, watchSymbols]);

  const latestShortDate = useMemo(() => {
    let max: string | null = null;
    for (const it of shortsData?.items ?? []) {
      if (it.short_date && (!max || it.short_date > max)) max = it.short_date;
    }
    return max;
  }, [shortsData?.items]);
  const nextSettlement = latestShortDate ? nextFinraSettlement(latestShortDate) : null;

  const comparableCount = ownerData?.comparable_count ?? 0;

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

  const bgSyncing = syncOwnership.backgroundSyncing;
  const isSyncing =
    tab === "insider" ? syncInsider.isPending : syncOwnership.isPending || bgSyncing;
  const lastSynced =
    tab === "insider"
      ? insiderData?.last_synced_at
      : tab === "shorts"
        ? shortsData?.last_synced_at
        : ownerData?.last_synced_at;

  return (
    <div className="space-y-4">
      {/* Compact Top Toolbar (tabs left + sync right, no duplicate h1) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedTabs
          value={tab}
          onChange={switchTab}
          items={[
            { key: "insider", label: "内部人 & 政客", count: insiderData?.total_trades },
            { key: "shorts", label: "做空监控", count: shortsData?.total_count },
            { key: "ownership", label: "机构持股 (13F)", count: ownerData?.total_count },
          ]}
        />

        <div className="flex items-center gap-2">
          {lastSynced && (
            <span className="text-[11px] font-num text-[var(--text-muted)] hidden sm:inline">
              同步于 {formatTimestampInTz(lastSynced, timezone)}
            </span>
          )}
          <Button
            size="sm"
            variant="secondary"
            disabled={isSyncing}
            onClick={() => {
              if (tab === "insider") syncInsider.mutate();
              else if (tab === "shorts") syncOwnership.mutate("all");
              else syncOwnership.mutate("core");
            }}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? "animate-spin" : ""}`} />
            <span>
              {isSyncing
                ? bgSyncing && tab === "shorts"
                  ? "后台同步中..."
                  : "正在同步..."
                : tab === "insider"
                  ? "同步内部人/政客"
                  : tab === "shorts"
                    ? "同步全市场做空与机构"
                    : "同步机构持股"}
            </span>
          </Button>
        </div>
      </div>

      {/* Tab 1: Insider Trading */}
      {tab === "insider" && (
        <div className="space-y-3">
          <div className="rounded-[var(--radius-card)] border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { key: "all", label: "全部", count: insiderCounts.all },
                  { key: "buy", label: "仅看买入", count: insiderCounts.buy },
                  { key: "sell", label: "仅看卖出", count: insiderCounts.sell },
                  { key: "congress", label: "政客披露", count: insiderCounts.congress },
                  { key: "cluster_buy", label: "扎堆买入", count: insiderCounts.cluster_buy },
                  { key: "exec_buy", label: "一把手买入", count: insiderCounts.exec_buy },
                  { key: "large_buy", label: "大额 ≥1M", count: insiderCounts.large_buy },
                  { key: "cluster_sell", label: "集中减持", count: insiderCounts.cluster_sell },
                  { key: "watchlist", label: "仅看自选", count: insiderCounts.watchlist },
                ] as const
              ).map((f) => {
                const active = filter === f.key;
                return (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => {
                      setFilter(f.key);
                      setVisibleCount(20);
                    }}
                    className={`px-2.5 py-1 rounded-[var(--radius-pill)] border text-[11px] whitespace-nowrap transition-all flex items-center gap-1.5 ${
                      active
                        ? "border-[var(--border-frame)] bg-[var(--inverse-bg)] text-[var(--inverse-ink)] shadow-[var(--shadow-pill-active)] font-bold"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] font-medium hover:border-[var(--border-frame)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <span>{f.label}</span>
                    {"count" in f && (
                      <span
                        className={`font-num text-[10px] ${active ? "opacity-80" : "text-[var(--text-muted)]"}`}
                      >
                        {f.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2 px-2.5 h-8 rounded-[var(--radius-control)] border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-canvas)] focus-within:border-[var(--accent-brand)] w-full sm:w-52">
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

          <div className="rounded-[var(--radius-card)] border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] p-3 lg:p-4">
            {insiderLoading ? (
              <div className="space-y-2 animate-pulse">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div
                    key={`ck-${i.toString()}`}
                    className="h-12 rounded-[var(--radius-control)] bg-[var(--bg-elevated)]"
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
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[var(--radius-control)] border-[1.5px] border-[var(--border-frame)] text-xs font-bold bg-[var(--accent-brand)] text-[var(--accent-brand-ink)] shadow-[var(--shadow-control)] disabled:opacity-60"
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
                当前筛选条件下暂无符合的交易记录。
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
                      {filteredInsider.slice(0, visibleCount).map((it) => {
                        return (
                          <tr
                            key={it.external_id}
                            className="hover:bg-[var(--bg-hover)] transition-colors"
                          >
                            <td className="py-2.5 pl-1 pr-3 font-num text-[var(--text-secondary)] whitespace-nowrap">
                              {it.transaction_date}
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <div className="flex items-center gap-1">
                                {renderWatchButton(it.symbol)}
                                <div>
                                  <Link
                                    to={`/stock/${encodeURIComponent(it.symbol)}?tab=chips`}
                                    className="inline-flex items-center gap-1.5 font-num font-semibold text-[var(--text-primary)] hover:text-[var(--accent-brand)]"
                                  >
                                    <span>{it.symbol}</span>
                                  </Link>
                                  {it.sector_cn && (
                                    <div className="text-[10px] text-[var(--text-muted)]">
                                      {it.sector_cn}
                                    </div>
                                  )}
                                </div>
                              </div>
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
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-medium ${dirBadge(it.transaction_code)}`}
                                >
                                  {it.transaction_code === "P" ? "买入" : "卖出"}
                                </span>
                                {it.source_type === "congress" && (
                                  <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-indigo-500/15 text-indigo-500 dark:text-indigo-400">
                                    政客
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-right font-num whitespace-nowrap">
                              {it.source_type === "congress" ? (
                                <span className="text-[11px] text-[var(--text-muted)]">
                                  披露区间
                                </span>
                              ) : (
                                <>
                                  <div className="text-[var(--text-primary)]">
                                    {formatShares(it.shares)} 股
                                    {it.fill_count > 1 && (
                                      <span className="ml-1 text-[10px] text-[var(--text-muted)]">
                                        ({it.fill_count}笔)
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[10px] text-[var(--text-muted)]">
                                    {it.price > 0 ? `${formatPrice(it.price)}` : "—"}
                                  </div>
                                </>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right font-num font-medium whitespace-nowrap">
                              {it.amount_label ? it.amount_label : formatTradeUsd(it.value_usd)}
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
                                <span>{it.source_type === "congress" ? "披露" : "SEC"}</span>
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
                  {filteredInsider.slice(0, visibleCount).map((it) => (
                    <div key={it.external_id} className="py-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {renderWatchButton(it.symbol)}
                          <Link
                            to={`/stock/${encodeURIComponent(it.symbol)}?tab=chips`}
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
                        <span className="font-num font-semibold text-xs shrink-0">
                          {it.amount_label ? it.amount_label : formatTradeUsd(it.value_usd)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                        <span className="truncate">
                          {it.insider_name} · {it.insider_title}
                          {it.fill_count > 1 ? ` · 合并${it.fill_count}笔` : ""}
                        </span>
                        <span className="font-num shrink-0 ml-2">{it.transaction_date}</span>
                      </div>
                    </div>
                  ))}
                </div>
                <InfiniteScrollSentinel
                  visibleCount={visibleCount}
                  totalCount={filteredInsider.length}
                  step={20}
                  onLoadMore={() => setVisibleCount((c) => c + 20)}
                />
              </>
            )}
          </div>
        </div>
      )}

      {/* Tab 2: Short Interest */}
      {tab === "shorts" && (
        <div className="space-y-3">
          <div className="rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2 text-[11px] leading-relaxed text-[var(--text-muted)] flex items-start gap-2">
            <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>
              做空数据来自 FINRA 半月报（每月 15 日与月末结算，通常滞后 7–10
              天才公布），并非实时行情
              {latestShortDate && (
                <>
                  {" "}
                  · 当前结算日{" "}
                  <span className="font-num text-[var(--text-secondary)]">{latestShortDate}</span>
                </>
              )}
              {nextSettlement && (
                <>
                  {" "}
                  · 下次结算约{" "}
                  <span className="font-num text-[var(--text-secondary)]">{nextSettlement}</span>
                  （随后 7–10 天公布）
                </>
              )}
              ；后台每日 06:00 ET 自动同步，也可手动拉取全市场。
            </span>
          </div>

          {bgSyncing && (
            <div className="rounded-[var(--radius-control)] border border-[var(--accent-brand)]/30 bg-[var(--accent-brand)]/5 px-3.5 py-2 text-[11px] text-[var(--accent-brand)]">
              正在后台同步全市场做空与机构数据（约 1–2 分钟），完成后自动刷新列表…
            </div>
          )}

          {/* 5-Bucket Short Distribution Panorama */}
          {shortDistribution.total > 0 && (
            <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-[var(--text-secondary)]">
                  做空分布全景（点击档位快速过滤）
                </span>
                <div className="flex items-center gap-4 text-[11px] font-num text-[var(--text-muted)]">
                  <span>
                    篮子中位数{" "}
                    <span className="text-[var(--text-primary)] font-semibold">
                      {shortDistribution.median.toFixed(2)}%
                    </span>
                  </span>
                  <span>
                    Top 10 均值{" "}
                    <span className="text-[var(--text-primary)] font-semibold">
                      {shortDistribution.top10Avg.toFixed(2)}%
                    </span>
                  </span>
                </div>
              </div>

              <div className="h-2.5 rounded-full overflow-hidden flex bg-[var(--bg-elevated)]">
                {SHORT_BUCKETS.map((b) => {
                  const cnt = shortDistribution.counts[b.key];
                  const pct = (cnt / Math.max(1, shortDistribution.total)) * 100;
                  if (cnt === 0) return null;
                  return (
                    <button
                      key={b.key}
                      type="button"
                      title={`${b.label}: ${cnt} 家`}
                      onClick={() => setShortBucket((cur) => (cur === b.key ? "all" : b.key))}
                      className={`${b.color} h-full transition-opacity ${
                        shortBucket !== "all" && shortBucket !== b.key
                          ? "opacity-35"
                          : "opacity-100"
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                {SHORT_BUCKETS.map((b) => {
                  const cnt = shortDistribution.counts[b.key];
                  const active = shortBucket === b.key;
                  return (
                    <button
                      key={b.key}
                      type="button"
                      onClick={() => setShortBucket((cur) => (cur === b.key ? "all" : b.key))}
                      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[var(--radius-pill)] border transition-colors ${
                        active
                          ? "border-[var(--accent-brand)] bg-[var(--accent-brand)]/10 text-[var(--accent-brand)] font-medium"
                          : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      <span className={`w-2 h-2 rounded-full ${b.color}`} />
                      <span>{b.label}</span>
                      <span className="font-num text-[10px] opacity-75">{cnt}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="rounded-[var(--radius-card)] border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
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
                  className={`px-2.5 py-1 rounded-[var(--radius-pill)] text-[11px] whitespace-nowrap transition-colors ${
                    shortSort === s.key
                      ? "bg-[var(--accent-brand)] text-[var(--accent-brand-ink)] font-bold"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {s.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setOnlyWatchlist((v) => !v)}
                className={`px-2.5 py-1 rounded-[var(--radius-pill)] text-[11px] whitespace-nowrap transition-colors ${
                  onlyWatchlist
                    ? "bg-amber-500/15 text-amber-500 font-medium"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                }`}
              >
                仅看自选
              </button>
            </div>

            <div className="flex items-center gap-2 px-2.5 h-8 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] focus-within:border-[var(--accent-brand)] w-full sm:w-48">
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

          <div className="rounded-[var(--radius-card)] border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] p-3 lg:p-4">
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
                  onClick={() => syncOwnership.mutate("all")}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[var(--radius-control)] border-[1.5px] border-[var(--border-frame)] text-xs font-bold bg-[var(--accent-brand)] text-[var(--accent-brand-ink)] shadow-[var(--shadow-control)] disabled:opacity-60"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${syncOwnership.isPending ? "animate-spin" : ""}`}
                  />
                  <span>
                    {syncOwnership.isPending ? "正在同步..." : "立即同步全市场做空与机构"}
                  </span>
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)] text-left">
                      <th className="pb-2 pl-1 pr-3 font-medium sticky left-0 bg-[var(--bg-surface)]">
                        标的
                      </th>
                      <th className="pb-2 px-3 font-medium text-right whitespace-nowrap">
                        做空占流通股
                      </th>
                      <th className="pb-2 px-3 font-medium text-right whitespace-nowrap">
                        回补天数
                      </th>
                      <th className="pb-2 px-3 font-medium text-right whitespace-nowrap">
                        本期做空股数
                      </th>
                      <th className="pb-2 px-3 font-medium text-right whitespace-nowrap">
                        较上月变化
                      </th>
                      <th className="pb-2 pl-3 pr-1 font-medium text-right whitespace-nowrap">
                        结算日
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {filteredShorts.slice(0, visibleCount).map((it) => {
                      const pp = it.short_delta_pp;
                      const pct = it.short_delta_pct;
                      const val = pp ?? pct;
                      return (
                        <tr
                          key={it.symbol}
                          className="hover:bg-[var(--bg-hover)] transition-colors"
                        >
                          <td className="py-2.5 pl-1 pr-3 whitespace-nowrap sticky left-0 bg-[var(--bg-surface)]">
                            <div className="flex items-center gap-1">
                              {renderWatchButton(it.symbol)}
                              <div className="min-w-0">
                                <Link
                                  to={`/stock/${encodeURIComponent(it.symbol)}?tab=chips`}
                                  className="inline-flex items-center gap-1.5 font-num font-semibold text-[var(--text-primary)] hover:text-[var(--accent-brand)]"
                                >
                                  <span>{it.symbol}</span>
                                </Link>
                                <div className="text-[10px] text-[var(--text-muted)] truncate max-w-[150px]">
                                  {it.name}
                                </div>
                              </div>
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
                          <td className="py-2.5 px-3 text-right font-num whitespace-nowrap">
                            {val === null || val === undefined ? (
                              <span className="text-[var(--text-muted)]">—</span>
                            ) : val > 0 ? (
                              <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-medium bg-amber-500/12 text-amber-600 dark:text-amber-400">
                                加仓 +{val.toFixed(2)}
                                {pp !== null && pp !== undefined ? " pp" : "%"}
                              </span>
                            ) : val < 0 ? (
                              <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-medium bg-emerald-500/12 text-emerald-600 dark:text-emerald-400">
                                回补 {val.toFixed(2)}
                                {pp !== null && pp !== undefined ? " pp" : "%"}
                              </span>
                            ) : (
                              <span className="text-[var(--text-muted)]">0.00</span>
                            )}
                          </td>
                          <td className="py-2.5 pl-3 pr-1 text-right font-num text-[var(--text-muted)] whitespace-nowrap">
                            {it.short_date ?? "—"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <InfiniteScrollSentinel
                  visibleCount={visibleCount}
                  totalCount={filteredShorts.length}
                  step={20}
                  onLoadMore={() => setVisibleCount((c) => c + 20)}
                />
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tab 3: Institutional Ownership (13F) */}
      {tab === "ownership" && (
        <div className="space-y-3">
          <div className="rounded-[var(--radius-card)] border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { key: "inst_pct", label: "机构总占比最高", needCompare: false },
                  { key: "top3_pct", label: "前三大机构集中度", needCompare: false },
                  { key: "delta_up", label: "机构增持最多", needCompare: true },
                  { key: "delta_down", label: "机构减持最多", needCompare: true },
                ] as const
              ).map((s) => {
                const disabled = s.needCompare && comparableCount === 0;
                return (
                  <button
                    key={s.key}
                    type="button"
                    disabled={disabled}
                    title={disabled ? "需要跨报告期归档（≥2期）后自动启用" : undefined}
                    onClick={() => setOwnerSort(s.key)}
                    className={`px-2.5 py-1 rounded-[var(--radius-pill)] text-[11px] whitespace-nowrap transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                      ownerSort === s.key
                        ? "bg-[var(--accent-brand)] text-[var(--accent-brand-ink)] font-bold"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {s.label}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setOnlyWatchlist((v) => !v)}
                className={`px-2.5 py-1 rounded-[var(--radius-pill)] text-[11px] whitespace-nowrap transition-colors ${
                  onlyWatchlist
                    ? "bg-amber-500/15 text-amber-500 font-medium"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                }`}
              >
                仅看自选
              </button>
            </div>

            <div className="flex items-center gap-2 px-2.5 h-8 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] focus-within:border-[var(--accent-brand)] w-full sm:w-48">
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

          {comparableCount === 0 && (ownerData?.items.length ?? 0) > 0 && (
            <div className="rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2 text-[11px] text-[var(--text-muted)]">
              当前已完成首期 13F 快照归档，跨报告期产生第二期快照后将自动开启「增持 /
              减持」变化榜；点击任意行可展开前 5 大机构明细。
            </div>
          )}

          <div className="rounded-[var(--radius-card)] border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] p-3 lg:p-4">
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
                  onClick={() => syncOwnership.mutate("core")}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[var(--radius-control)] border-[1.5px] border-[var(--border-frame)] text-xs font-bold bg-[var(--accent-brand)] text-[var(--accent-brand-ink)] shadow-[var(--shadow-control)] disabled:opacity-60"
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
                      <th className="pb-2 pl-1 pr-3 font-medium sticky left-0 bg-[var(--bg-surface)]">
                        标的
                      </th>
                      <th className="pb-2 px-3 font-medium text-right whitespace-nowrap">
                        机构总占比
                      </th>
                      <th
                        className="pb-2 px-3 font-medium text-right whitespace-nowrap cursor-help"
                        title="取自 Yahoo 披露的前三大机构持仓加总，不含母公司战略控股"
                      >
                        前三大合计 ⓘ
                      </th>
                      <th className="pb-2 px-3 font-medium text-right whitespace-nowrap">
                        内部人占比
                      </th>
                      <th className="pb-2 px-3 font-medium text-right whitespace-nowrap">
                        较上期变化
                      </th>
                      <th className="pb-2 pl-3 pr-1 font-medium whitespace-nowrap">
                        第一大机构（点击展开前5）
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {filteredOwnership.slice(0, visibleCount).map((it) => {
                      const top1 = it.top_holders[0];
                      const isOpen = expandedOwner === it.symbol;
                      return (
                        <Fragment key={it.symbol}>
                          <tr
                            tabIndex={0}
                            onClick={() =>
                              setExpandedOwner((cur) => (cur === it.symbol ? null : it.symbol))
                            }
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                setExpandedOwner((cur) => (cur === it.symbol ? null : it.symbol));
                              }
                            }}
                            className="hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
                          >
                            <td className="py-2.5 pl-1 pr-3 whitespace-nowrap sticky left-0 bg-[var(--bg-surface)]">
                              <div className="flex items-center gap-1">
                                {renderWatchButton(it.symbol)}
                                <div className="min-w-0">
                                  <Link
                                    to={`/stock/${encodeURIComponent(it.symbol)}?tab=chips`}
                                    onClick={(e) => e.stopPropagation()}
                                    className="inline-flex items-center gap-1.5 font-num font-semibold text-[var(--text-primary)] hover:text-[var(--accent-brand)]"
                                  >
                                    <span>{it.symbol}</span>
                                  </Link>
                                  <div className="text-[10px] text-[var(--text-muted)] truncate max-w-[150px]">
                                    {it.name}
                                  </div>
                                </div>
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
                            <td className="py-2.5 pl-3 pr-1 text-[var(--text-secondary)] whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                {isOpen ? (
                                  <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                                ) : (
                                  <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                                )}
                                <span className="truncate max-w-[220px]">
                                  {top1
                                    ? `${top1.holder} (${top1.pct_held?.toFixed(2) ?? "—"}%)`
                                    : "—"}
                                </span>
                              </div>
                            </td>
                          </tr>
                          {isOpen && it.top_holders.length > 0 && (
                            <tr className="bg-[var(--bg-canvas)]">
                              <td colSpan={6} className="px-4 py-2.5">
                                <div className="flex flex-wrap gap-2">
                                  {it.top_holders.map((h, idx) => (
                                    <div
                                      key={`${it.symbol}-h-${idx.toString()}`}
                                      className="inline-flex items-center gap-2 px-2.5 py-1 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[11px]"
                                    >
                                      <span className="font-num text-[var(--text-muted)]">
                                        #{idx + 1}
                                      </span>
                                      <span className="text-[var(--text-primary)]">{h.holder}</span>
                                      <span className="font-num font-medium text-[var(--accent-brand)]">
                                        {h.pct_held !== null && h.pct_held !== undefined
                                          ? `${h.pct_held.toFixed(2)}%`
                                          : "—"}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
                <InfiniteScrollSentinel
                  visibleCount={visibleCount}
                  totalCount={filteredOwnership.length}
                  step={20}
                  onLoadMore={() => setVisibleCount((c) => c + 20)}
                />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
