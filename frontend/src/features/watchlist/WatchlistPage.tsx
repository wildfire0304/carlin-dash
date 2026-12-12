import { useSymbolSearch, useWatchlistQuotes } from "@/features/watchlist/api";
import { Sparkline } from "@/shared/components/Sparkline";
import { formatPrice, formatSignedPct } from "@/shared/lib/format";
import { useWatchlistStore } from "@/shared/stores/watchlist";
import { ArrowUpDown, Plus, Search, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";

type FilterMode = "all" | "above_ma50" | "below_ma50" | "deep_drawdown";
type SortField = "change_pct" | "drawdown_52w_pct" | "dist_ma50_pct" | "dist_ma200_pct";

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

export function WatchlistPage() {
  const { symbols, toggleSymbol } = useWatchlistStore();
  const { data, isLoading } = useWatchlistQuotes(symbols);

  const [query, setQuery] = useState("");
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [filter, setFilter] = useState<FilterMode>("all");
  const [sortField, setSortField] = useState<SortField>("change_pct");

  const { data: suggestions } = useSymbolSearch(query);

  const items = data?.items ?? [];

  const summary = useMemo(() => {
    if (!items.length) {
      return { total: 0, up: 0, down: 0, avgChange: 0, avgDrawdown: 0, aboveMa50: 0 };
    }
    const up = items.filter((i) => (i.change_pct ?? 0) > 0).length;
    const down = items.filter((i) => (i.change_pct ?? 0) < 0).length;
    const avgChange = items.reduce((acc, i) => acc + (i.change_pct ?? 0), 0) / items.length;
    const avgDrawdown = items.reduce((acc, i) => acc + i.drawdown_52w_pct, 0) / items.length;
    const aboveMa50 = items.filter((i) => (i.dist_ma50_pct ?? -1) > 0).length;
    return {
      total: items.length,
      up,
      down,
      avgChange,
      avgDrawdown,
      aboveMa50,
    };
  }, [items]);

  const filteredItems = useMemo(() => {
    const list = items.filter((item) => {
      if (filter === "above_ma50") return (item.dist_ma50_pct ?? -999) > 0;
      if (filter === "below_ma50") return (item.dist_ma50_pct ?? 999) <= 0;
      if (filter === "deep_drawdown") return item.drawdown_52w_pct <= -20;
      return true;
    });

    return [...list].sort((a, b) => {
      const av = a[sortField] ?? -999999;
      const bv = b[sortField] ?? -999999;
      return sortField === "drawdown_52w_pct" ? av - bv : bv - av;
    });
  }, [items, filter, sortField]);

  const handleAddSymbol = (sym: string) => {
    const clean = sym.trim().toUpperCase();
    if (!clean) return;
    if (!symbols.includes(clean)) {
      toggleSymbol(clean);
    }
    setQuery("");
    setDropdownOpen(false);
  };

  return (
    <div className="space-y-5">
      {/* Top KPI Summary Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
          <div className="text-xs text-[var(--text-muted)]">自选标的数</div>
          <div className="mt-1.5 flex items-baseline gap-2 font-num">
            <span className="text-2xl font-bold">{summary.total}</span>
            <span className="text-xs text-[var(--up)]">涨 {summary.up}</span>
            <span className="text-xs text-[var(--down)]">跌 {summary.down}</span>
          </div>
        </div>

        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
          <div className="text-xs text-[var(--text-muted)]">自选池今日均涨跌</div>
          <div className={`mt-1.5 text-2xl font-bold font-num ${pctTextClass(summary.avgChange)}`}>
            {formatSignedPct(summary.avgChange)}
          </div>
        </div>

        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
          <div className="text-xs text-[var(--text-muted)]">距 52W 高点均回撤</div>
          <div
            className={`mt-1.5 text-2xl font-bold font-num ${pctTextClass(summary.avgDrawdown)}`}
          >
            {formatSignedPct(summary.avgDrawdown)}
          </div>
        </div>

        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
          <div className="text-xs text-[var(--text-muted)]">站上 50 日均线</div>
          <div className="mt-1.5 flex items-baseline gap-2 font-num">
            <span className="text-2xl font-bold">
              {summary.aboveMa50}/{summary.total}
            </span>
            <span className="text-xs text-[var(--text-muted)]">
              {summary.total > 0
                ? `${Math.round((summary.aboveMa50 / summary.total) * 100)}%`
                : "—"}
            </span>
          </div>
        </div>
      </section>

      {/* Main Watchlist Panel */}
      <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 lg:p-5 space-y-4">
        {/* Add Ticker Bar + Filters + Sort */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Search & Add Input */}
          <div className="relative w-full sm:w-72">
            <div className="flex items-center gap-2 px-3 h-9 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 focus-within:border-[var(--accent-brand)]">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
              <input
                type="text"
                value={query}
                onFocus={() => setDropdownOpen(true)}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setDropdownOpen(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && query.trim()) {
                    handleAddSymbol(query);
                  } else if (e.key === "Escape") {
                    setDropdownOpen(false);
                  }
                }}
                placeholder="输入代码添加自选（如 BABA、NVDA）..."
                className="flex-1 bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
              />
              {query.trim() && (
                <button
                  type="button"
                  onClick={() => handleAddSymbol(query)}
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[var(--accent-brand)] text-white text-[10px] font-medium"
                >
                  <Plus className="w-3 h-3" />
                  <span>添加</span>
                </button>
              )}
            </div>

            {dropdownOpen && query.trim().length > 0 && (
              <div className="absolute left-0 right-0 mt-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl p-1.5 z-30 max-h-64 overflow-y-auto">
                {(suggestions ?? []).map((s) => {
                  const exists = symbols.includes(s.symbol);
                  return (
                    <button
                      key={s.symbol}
                      type="button"
                      onClick={() => handleAddSymbol(s.symbol)}
                      className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs hover:bg-[var(--bg-hover)] transition-colors text-left"
                    >
                      <div className="min-w-0">
                        <span className="font-num font-semibold text-[var(--text-primary)]">
                          {s.symbol}
                        </span>
                        <span className="ml-2 text-[11px] text-[var(--text-muted)] truncate">
                          {s.name}
                        </span>
                      </div>
                      <span className="text-[10px] text-[var(--text-muted)] shrink-0">
                        {exists ? "已在自选" : s.sector_cn}
                      </span>
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => handleAddSymbol(query)}
                  className="w-full flex items-center gap-1.5 px-2.5 py-2 rounded-lg text-xs text-[var(--accent-brand)] hover:bg-[var(--bg-hover)] transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>直接拉取并添加美股代码 “{query.trim().toUpperCase()}”</span>
                </button>
              </div>
            )}
          </div>

          {/* Filter Pills & Sort */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center rounded-lg border border-[var(--border-subtle)] p-0.5 bg-[var(--bg-canvas)]/70 text-xs">
              {(
                [
                  ["all", "全部"],
                  ["above_ma50", "站上 MA50"],
                  ["below_ma50", "跌破 MA50"],
                  ["deep_drawdown", "回撤 >20%"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  className={`px-2.5 py-1 rounded-md whitespace-nowrap transition-colors ${
                    filter === key
                      ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] font-medium"
                      : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 text-xs">
              <ArrowUpDown className="w-3.5 h-3.5 text-[var(--text-muted)]" />
              {(
                [
                  ["change_pct", "涨跌"],
                  ["drawdown_52w_pct", "回撤"],
                  ["dist_ma50_pct", "距MA50"],
                  ["dist_ma200_pct", "距MA200"],
                ] as const
              ).map(([field, label]) => (
                <button
                  key={field}
                  type="button"
                  onClick={() => setSortField(field)}
                  className={`px-2 py-1 rounded-md whitespace-nowrap border transition-colors ${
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
        </div>

        {/* Loading / Empty */}
        {isLoading ? (
          <div className="space-y-2 animate-pulse py-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <div
                key={`wsk-${i.toString()}`}
                className="h-12 rounded-lg bg-[var(--bg-elevated)]/60"
              />
            ))}
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="py-12 text-center text-xs text-[var(--text-muted)]">
            当前筛选条件下暂无自选标的，可在上方输入美股代码添加，或在「板块与热力图」点亮 ☆ 星标。
          </div>
        ) : (
          <>
            {/* Desktop High-Density Key Levels Table */}
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)] text-left">
                    <th className="pb-2.5 font-medium">标的 / 赛道</th>
                    <th className="pb-2.5 font-medium text-right">现价</th>
                    <th className="pb-2.5 font-medium text-right">今日涨跌</th>
                    <th className="pb-2.5 font-medium text-center">30日走势</th>
                    <th className="pb-2.5 font-medium text-center">52周区间位置</th>
                    <th className="pb-2.5 font-medium text-right">距52W高</th>
                    <th className="pb-2.5 font-medium text-right">MA50 (偏离)</th>
                    <th className="pb-2.5 font-medium text-right">MA200 (偏离)</th>
                    <th className="pb-2.5 font-medium text-right pr-1">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {filteredItems.map((item) => (
                    <tr key={item.symbol} className="hover:bg-[var(--bg-hover)] transition-colors">
                      <td className="py-3 pr-2">
                        <div className="font-num font-semibold text-sm text-[var(--text-primary)]">
                          {item.symbol}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] truncate max-w-[160px]">
                          {item.sector_cn}
                        </div>
                      </td>
                      <td className="py-3 text-right font-num font-medium text-sm">
                        ${formatPrice(item.price)}
                      </td>
                      <td className="py-3 text-right font-num">
                        <span
                          className={`px-1.5 py-0.5 rounded font-medium ${pctBadgeClass(item.change_pct)}`}
                        >
                          {formatSignedPct(item.change_pct)}
                        </span>
                      </td>
                      <td className="py-3">
                        <div className="flex justify-center">
                          <Sparkline
                            data={item.sparkline_30d}
                            positive={(item.change_pct ?? 0) >= 0}
                            width={72}
                            height={24}
                          />
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="w-36 mx-auto space-y-1">
                          <div className="relative h-1.5 rounded-full bg-[var(--bg-elevated)]">
                            <div
                              className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full bg-[var(--accent-brand)] border border-[var(--bg-surface)]"
                              style={{ left: `${item.range_52w_pos_pct}%` }}
                            />
                          </div>
                          <div className="flex justify-between text-[10px] font-num text-[var(--text-muted)]">
                            <span>${formatPrice(item.low_52w)}</span>
                            <span>${formatPrice(item.high_52w)}</span>
                          </div>
                        </div>
                      </td>
                      <td
                        className={`py-3 text-right font-num font-medium ${pctTextClass(item.drawdown_52w_pct)}`}
                      >
                        {formatSignedPct(item.drawdown_52w_pct)}
                      </td>
                      <td className="py-3 text-right font-num">
                        <div className="text-[var(--text-secondary)]">
                          {item.ma50 ? `$${formatPrice(item.ma50)}` : "—"}
                        </div>
                        <div className={`text-[10px] ${pctTextClass(item.dist_ma50_pct)}`}>
                          {formatSignedPct(item.dist_ma50_pct)}
                        </div>
                      </td>
                      <td className="py-3 text-right font-num">
                        <div className="text-[var(--text-secondary)]">
                          {item.ma200 ? `$${formatPrice(item.ma200)}` : "—"}
                        </div>
                        <div className={`text-[10px] ${pctTextClass(item.dist_ma200_pct)}`}>
                          {formatSignedPct(item.dist_ma200_pct)}
                        </div>
                      </td>
                      <td className="py-3 text-right pr-1">
                        <button
                          type="button"
                          onClick={() => toggleSymbol(item.symbol)}
                          aria-label={`移出自选 ${item.symbol}`}
                          className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-red-400 hover:bg-[var(--bg-elevated)] transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile / Tablet Compact Financial Cards */}
            <div className="lg:hidden divide-y divide-[var(--border-subtle)]">
              {filteredItems.map((item) => (
                <div key={item.symbol} className="py-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-num font-semibold text-sm">{item.symbol}</span>
                        <span className="text-[11px] text-[var(--text-muted)]">
                          {item.sector_cn}
                        </span>
                      </div>
                      <div className="text-[11px] font-num text-[var(--text-muted)] mt-0.5">
                        回撤 {formatSignedPct(item.drawdown_52w_pct)} · MA50{" "}
                        <span className={pctTextClass(item.dist_ma50_pct)}>
                          {formatSignedPct(item.dist_ma50_pct)}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2.5 shrink-0">
                      <div className="text-right font-num">
                        <div className="text-sm font-medium">${formatPrice(item.price)}</div>
                        <span
                          className={`inline-block mt-0.5 px-1.5 py-0.5 rounded text-[11px] font-medium ${pctBadgeClass(item.change_pct)}`}
                        >
                          {formatSignedPct(item.change_pct)}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => toggleSymbol(item.symbol)}
                        aria-label={`移出自选 ${item.symbol}`}
                        className="p-1.5 text-[var(--text-muted)]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
