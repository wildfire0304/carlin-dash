import {
  type InsiderTradeItem,
  useInsiderTrades,
  useSyncInsiderTrades,
} from "@/features/chips/api";
import { formatCap } from "@/features/tools/cells";
import { formatPrice, formatTimestampInTz } from "@/shared/lib/format";
import { usePreferencesStore } from "@/shared/stores/preferences";
import { useWatchlistStore } from "@/shared/stores/watchlist";
import { ExternalLink, Flame, RefreshCw, Search, Star } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";

type ChipsTab = "insider" | "shorts" | "ownership";
type InsiderFilter = "all" | "buy" | "sell" | "cluster" | "exec_buy" | "large_buy" | "watchlist";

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

function formatShares(shares: number): string {
  if (shares >= 1_000_000) return `${(shares / 1_000_000).toFixed(2)}M`;
  if (shares >= 1_000) return `${(shares / 1_000).toFixed(1)}K`;
  return shares.toLocaleString("en-US", { maximumFractionDigits: 0 });
}

export function ChipsPage() {
  const { timezone } = usePreferencesStore();
  const { symbols: watchSymbols } = useWatchlistStore();
  const [tab, setTab] = useState<ChipsTab>("insider");
  const [filter, setFilter] = useState<InsiderFilter>("all");
  const [query, setQuery] = useState("");

  const { data, isLoading, isError } = useInsiderTrades();
  const syncMutation = useSyncInsiderTrades();

  const items = useMemo(() => data?.items ?? [], [data?.items]);

  const filtered = useMemo(() => {
    const q = query.trim().toUpperCase();
    return items.filter((it: InsiderTradeItem) => {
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
  }, [items, filter, query, watchSymbols]);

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
            SEC EDGAR Form 4 公开市场高管真实买卖（已过滤期权行权/税扣噪音）· 覆盖核心龙头池
          </p>
        </div>

        <div className="flex items-center gap-2">
          {data?.last_synced_at && (
            <span className="text-[11px] font-num text-[var(--text-muted)] hidden sm:inline">
              同步于 {formatTimestampInTz(data.last_synced_at, timezone)}
            </span>
          )}
          <button
            type="button"
            disabled={syncMutation.isPending}
            onClick={() => syncMutation.mutate()}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-xs text-[var(--text-secondary)] disabled:opacity-60 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncMutation.isPending ? "animate-spin" : ""}`} />
            <span>{syncMutation.isPending ? "正在抓取 SEC..." : "同步 Form 4"}</span>
          </button>
        </div>
      </section>

      {/* 3-Tab Switcher */}
      <div className="inline-flex items-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 gap-1">
        {(
          [
            { key: "insider", label: "内部人交易 (Form 4)", count: data?.total_trades },
            { key: "shorts", label: "做空监控" },
            { key: "ownership", label: "机构持股 (13F)" },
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
            {"count" in t && t.count !== undefined && (
              <span className="font-num text-[10px] opacity-75">{t.count}</span>
            )}
          </button>
        ))}
      </div>

      {tab === "insider" ? (
        <div className="space-y-3">
          {/* Filter + Search Bar */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  { key: "all", label: "全部", count: data?.total_trades ?? 0 },
                  { key: "buy", label: "仅看买入", count: data?.buy_count ?? 0 },
                  { key: "sell", label: "仅看卖出", count: data?.sell_count ?? 0 },
                  { key: "cluster", label: "扎堆交易", count: data?.cluster_count ?? 0 },
                  { key: "exec_buy", label: "一把手买", count: data?.exec_buy_count ?? 0 },
                  { key: "large_buy", label: "大额 ≥$1M", count: data?.large_buy_count ?? 0 },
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

          {/* Content */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 lg:p-4">
            {isLoading ? (
              <div className="space-y-2 animate-pulse">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div
                    key={`ck-${i.toString()}`}
                    className="h-12 rounded-lg bg-[var(--bg-elevated)]/40"
                  />
                ))}
              </div>
            ) : isError ? (
              <div className="py-10 text-center text-xs text-rose-500">
                读取内部人交易数据失败，请检查后端与 MongoDB 连接。
              </div>
            ) : items.length === 0 ? (
              <div className="py-12 text-center space-y-3">
                <div className="text-xs text-[var(--text-secondary)]">
                  MongoDB 尚未初始化 SEC Form 4 内部人交易记录
                </div>
                <button
                  type="button"
                  disabled={syncMutation.isPending}
                  onClick={() => syncMutation.mutate()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium bg-[var(--accent-brand)] text-white disabled:opacity-60"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${syncMutation.isPending ? "animate-spin" : ""}`}
                  />
                  <span>
                    {syncMutation.isPending
                      ? "正在从 SEC EDGAR 拉取..."
                      : "立即同步核心龙头 Form 4"}
                  </span>
                </button>
              </div>
            ) : filtered.length === 0 ? (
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
                      {filtered.map((it) => {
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
                  {filtered.map((it) => (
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
      ) : (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-8 text-center space-y-2">
          <div className="text-sm font-medium text-[var(--text-primary)]">
            {tab === "shorts" ? "做空监控（Step 2 即将上线）" : "机构持股 13F（Step 2 即将上线）"}
          </div>
          <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto">
            {tab === "shorts"
              ? "将展示全池做空占流通股比例、回补天数（Days to Cover）及 MongoDB 半月归档后的环比变化榜。"
              : "将展示机构总持股占比、前三大机构合计占比、持股机构家数及季度归档后的增减仓变化榜。"}
          </p>
        </div>
      )}
    </div>
  );
}
