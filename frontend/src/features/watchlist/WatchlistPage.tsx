import {
  CLOSE_COL_HINT,
  ClosePriceFallback,
  ExtSessionTag,
  HeaderHint,
  MaPointCell,
  PrevCloseCell,
  PriceCell,
  SessionChangeCell,
  formatCap,
  volRatioLabel,
  volRatioTone,
} from "@/features/tools/cells";
import {
  useRefreshWatchlistEvents,
  useSymbolSearch,
  useWatchlistQuotes,
} from "@/features/watchlist/api";
import {
  OptionFlowCard,
  type ParsedOptionFlow,
  formatOptionFlowOneLiner,
  parseOptionFlowText,
} from "@/features/wire/OptionFlowCard";
import { useWireFeed } from "@/features/wire/api";
import { Sparkline } from "@/shared/components/Sparkline";
import {
  compareNullableNumbers,
  formatPrice,
  formatSignedPct,
  formatTimestampInTz,
  resolveQuoteSession,
  sessionChangeSortValue,
} from "@/shared/lib/format";
import { adxTone, ema20Tone, rsTone, rsiTone, tonePillClass } from "@/shared/lib/metricStyles";
import { useUrlParam } from "@/shared/lib/urlState";
import { useUsMarketSession } from "@/shared/lib/useUsMarketSession";
import { usePreferencesStore } from "@/shared/stores/preferences";
import {
  WATCHLIST_GROUPS,
  type WatchlistGroup,
  useWatchlistStore,
} from "@/shared/stores/watchlist";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Bell,
  ChevronDown,
  ChevronUp,
  Cloud,
  CloudOff,
  HelpCircle,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";

type FilterMode = "all" | "strong_trend" | "oversold" | "events";
type GroupTab = "all" | WatchlistGroup;
type SortField =
  | "change_pct"
  | "ext_change_pct"
  | "ret_1m_pct"
  | "drawdown_52w_pct"
  | "vol_ratio"
  | "market_cap";
type SortDir = "asc" | "desc";

const GROUP_SHORT_LABEL: Record<WatchlistGroup, string> = {
  holding: "持仓",
  buy_dip: "抄底",
  watch: "观察",
};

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

function windowBadgeClass(status: string | undefined): string {
  if (status === "blackout") {
    return "bg-rose-500/15 text-rose-500 border border-rose-500/30";
  }
  if (status === "approaching") {
    return "bg-amber-500/15 text-amber-500 border border-amber-500/30";
  }
  if (status === "open") {
    return "text-[var(--text-muted)]";
  }
  return "text-[var(--text-muted)]";
}

function signalBadgeClass(kind: string | undefined): string {
  if (kind === "pullback_buy") {
    return "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30";
  }
  if (kind === "strong_trend") {
    return "bg-[var(--accent-brand-soft)] text-[var(--accent-brand)] border border-[var(--accent-brand-border)]";
  }
  if (kind === "overextended") {
    return "bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30";
  }
  if (kind === "oversold") {
    return "bg-cyan-500/15 text-cyan-600 dark:text-cyan-400 border border-cyan-500/30";
  }
  if (kind === "bear_trend") {
    return "bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30";
  }
  return "bg-[var(--bg-elevated)] text-[var(--text-muted)]";
}

function formatShortDate(iso: string | null | undefined): string {
  if (!iso || iso.length < 10) return "—";
  return iso.slice(5, 10).replace("-", "/");
}

interface AlertSignal {
  symbol: string;
  kind: "blackout" | "earnings" | "target_buy" | "stop_loss" | "wire_bull" | "wire_bear";
  label: string;
  title?: string;
  detail?: string;
  optionFlow?: ParsedOptionFlow | null;
}

function alertTargetTab(kind: AlertSignal["kind"]): string | undefined {
  if (kind === "wire_bull" || kind === "wire_bear") return "news";
  if (kind === "blackout") return "chips";
  if (kind === "earnings") return "financials";
  return undefined;
}

export function WatchlistPage() {
  const navigate = useNavigate();
  const openStock = (sym: string, tab?: string) =>
    navigate(`/stock/${encodeURIComponent(sym)}${tab ? `?tab=${tab}` : ""}`);
  const timezone = usePreferencesStore((s) => s.timezone);
  const { symbols, plans, toggleSymbol, syncStatus, lastSyncedAt, retrySync } = useWatchlistStore();
  const { data, isLoading } = useWatchlistQuotes(symbols);
  const refreshEvents = useRefreshWatchlistEvents(symbols);
  const wireFeed = useWireFeed(undefined, { limit: 150 });

  const [query, setQuery] = useState("");
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const session = useUsMarketSession();
  const isExt = session !== "regular";
  const defaultSort: SortField = isExt ? "ext_change_pct" : "change_pct";
  const [groupTab, setGroupTab] = useUrlParam<GroupTab>("group", "all", [
    "all",
    "holding",
    "buy_dip",
    "watch",
  ]);
  const [filter, setFilter] = useUrlParam<FilterMode>("filter", "all", [
    "all",
    "strong_trend",
    "oversold",
    "events",
  ]);
  const [, setSearchParams] = useSearchParams();
  const [sortField] = useUrlParam<SortField>("sort", defaultSort, [
    "change_pct",
    "ext_change_pct",
    "ret_1m_pct",
    "drawdown_52w_pct",
    "vol_ratio",
    "market_cap",
  ]);
  const [sortDir] = useUrlParam<SortDir>("dir", "desc", ["asc", "desc"]);
  const [legendOpen, setLegendOpen] = useState(false);
  const [closeHintFocused, setCloseHintFocused] = useState(false);

  const updateSort = (field: SortField, nextDir: SortDir) => {
    setSearchParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        if (field === defaultSort) p.delete("sort");
        else p.set("sort", field);
        if (nextDir === "desc") p.delete("dir");
        else p.set("dir", nextDir);
        return p;
      },
      { replace: true },
    );
  };

  const toggleSort = (field: SortField, defaultDir: SortDir = "desc") => {
    const nextDir: SortDir =
      sortField === field ? (sortDir === "desc" ? "asc" : "desc") : defaultDir;
    updateSort(field, nextDir);
  };

  const renderSortIcon = (field: SortField) => {
    if (sortField !== field) {
      return <ArrowUpDown className="w-3 h-3 opacity-35 group-hover:opacity-75" />;
    }
    return sortDir === "desc" ? (
      <ArrowDown className="w-3 h-3 text-[var(--accent-brand)]" />
    ) : (
      <ArrowUp className="w-3 h-3 text-[var(--accent-brand)]" />
    );
  };

  const { data: suggestions } = useSymbolSearch(query);
  const items = data?.items ?? [];

  const getGroup = (sym: string): WatchlistGroup => plans?.[sym]?.group ?? "watch";

  const groupCounts = useMemo(() => {
    const counts: Record<GroupTab, number> = {
      all: items.length,
      holding: 0,
      buy_dip: 0,
      watch: 0,
    };
    for (const item of items) {
      const g = plans?.[item.symbol]?.group ?? "watch";
      counts[g] += 1;
    }
    return counts;
  }, [items, plans]);

  const groupItems = useMemo(() => {
    if (groupTab === "all") return items;
    return items.filter((item) => (plans?.[item.symbol]?.group ?? "watch") === groupTab);
  }, [items, groupTab, plans]);

  // Aggregate actionable in-app alerts across entire watchlist
  const alerts = useMemo<AlertSignal[]>(() => {
    const out: AlertSignal[] = [];
    for (const item of items) {
      const p = plans?.[item.symbol];
      const effPrice = resolveQuoteSession(item, session).displayPrice;

      if (p?.stopLoss !== undefined && effPrice <= p.stopLoss) {
        out.push({
          symbol: item.symbol,
          kind: "stop_loss",
          label: `${item.symbol} 触及止损 $${formatPrice(p.stopLoss)}（现 $${formatPrice(effPrice)}）`,
          title: `${item.symbol} · 交易计划止损提醒`,
          detail: `当前有效价 $${formatPrice(effPrice)} 已跌破或触及预设止损位 $${formatPrice(p.stopLoss)}。`,
        });
      }
      if (p?.targetBuy !== undefined && effPrice <= p.targetBuy) {
        out.push({
          symbol: item.symbol,
          kind: "target_buy",
          label: `${item.symbol} 已到目标买点 $${formatPrice(p.targetBuy)}（现 $${formatPrice(effPrice)}）`,
          title: `${item.symbol} · 交易计划买点提醒`,
          detail: `当前有效价 $${formatPrice(effPrice)} 已达到预设目标买点 $${formatPrice(p.targetBuy)}。`,
        });
      }
      if (item.insider_window === "blackout") {
        const dText =
          item.days_to_earnings !== null && item.days_to_earnings !== undefined
            ? `距财报 ${item.days_to_earnings} 天`
            : formatShortDate(item.next_earnings_date);
        out.push({
          symbol: item.symbol,
          kind: "blackout",
          label: `${item.symbol} 高管静默期中（${dText} · ${formatShortDate(item.next_earnings_date)}）`,
          title: `${item.symbol} · 高管静默期提醒`,
          detail: `下次财报日 ${item.next_earnings_date ?? "待定"}（${dText}），公司高管处于财报前交易静默窗口。`,
        });
      } else if (
        item.days_to_earnings !== null &&
        item.days_to_earnings !== undefined &&
        item.days_to_earnings >= 0 &&
        item.days_to_earnings <= 14
      ) {
        out.push({
          symbol: item.symbol,
          kind: "earnings",
          label: `${item.symbol} 财报临近（${item.days_to_earnings} 天后 · ${formatShortDate(item.next_earnings_date)}）`,
          title: `${item.symbol} · 财报临近提醒`,
          detail: `距离下次财报仅剩 ${item.days_to_earnings} 天（${item.next_earnings_date ?? "待定"}），注意隐含波动率与仓位控制。`,
        });
      }
    }

    // Merge 24h SEC 8-K / bullish / bearish wire alerts for watchlist symbols
    const symbolSet = new Set(symbols.map((s) => s.toUpperCase()));
    const cutoffMs = Date.now() - 24 * 60 * 60 * 1000;
    let wireAdded = 0;
    for (const w of wireFeed.data?.items ?? []) {
      if (wireAdded >= 5) break;
      const pubMs = Date.parse(w.published_at);
      if (Number.isNaN(pubMs) || pubMs < cutoffMs) continue;
      if (w.category !== "sec_8k" && w.sentiment !== "bullish" && w.sentiment !== "bearish") {
        continue;
      }
      const matched = w.symbols.find((s) => symbolSet.has(s.toUpperCase()));
      if (!matched) continue;
      const optFlow = parseOptionFlowText(w.text);
      const label = optFlow
        ? `${matched} 期权: ${formatOptionFlowOneLiner(optFlow)}`
        : `${matched} ${w.category === "sec_8k" ? "8-K" : "快讯"}: ${w.text.replace(/\s+/g, " ").slice(0, 34)}${w.text.length > 34 ? "…" : ""}`;
      const timeText = formatTimestampInTz(w.published_at, timezone);
      out.push({
        symbol: matched,
        kind: w.sentiment === "bearish" ? "wire_bear" : "wire_bull",
        label,
        title: `${matched} · ${optFlow ? "期权异动" : w.category === "sec_8k" ? "SEC 8-K" : "实时快讯"} · ${timeText}`,
        detail: optFlow ? undefined : w.text,
        optionFlow: optFlow,
      });
      wireAdded += 1;
    }

    return out;
  }, [items, plans, symbols, wireFeed.data?.items, timezone, session]);

  const summary = useMemo(() => {
    if (!groupItems.length) {
      return {
        total: 0,
        up: 0,
        down: 0,
        avgChange: 0,
        avgDrawdown: 0,
        aboveEma20: 0,
        aboveMa50: 0,
      };
    }
    const up = groupItems.filter((i) => (i.change_pct ?? 0) > 0).length;
    const down = groupItems.filter((i) => (i.change_pct ?? 0) < 0).length;
    const avgChange =
      groupItems.reduce((acc, i) => acc + (i.change_pct ?? 0), 0) / groupItems.length;
    const avgDrawdown =
      groupItems.reduce((acc, i) => acc + i.drawdown_52w_pct, 0) / groupItems.length;
    const aboveEma20 = groupItems.filter((i) => (i.dist_ema20_pct ?? -1) > 0).length;
    const aboveMa50 = groupItems.filter((i) => (i.dist_ma50_pct ?? -1) > 0).length;
    return {
      total: groupItems.length,
      up,
      down,
      avgChange,
      avgDrawdown,
      aboveEma20,
      aboveMa50,
    };
  }, [groupItems]);

  const filteredItems = useMemo(() => {
    const list = groupItems.filter((item) => {
      if (filter === "strong_trend") {
        return (
          item.ma_structure === "bull_stack" ||
          item.ma_structure === "pullback" ||
          (item.dist_ema20_pct ?? -999) > 0
        );
      }
      if (filter === "oversold") {
        return (item.dist_ma50_pct ?? 999) <= 0 || item.drawdown_52w_pct <= -20;
      }
      if (filter === "events") {
        return (
          item.insider_window === "blackout" ||
          item.insider_window === "approaching" ||
          (item.days_to_earnings !== null &&
            item.days_to_earnings !== undefined &&
            item.days_to_earnings >= 0 &&
            item.days_to_earnings <= 21)
        );
      }
      return true;
    });

    return [...list].sort((a, b) => {
      let av: number | null;
      let bv: number | null;
      if (sortField === "ext_change_pct") {
        av = sessionChangeSortValue(a, session);
        bv = sessionChangeSortValue(b, session);
      } else {
        av = a[sortField] ?? null;
        bv = b[sortField] ?? null;
      }
      return compareNullableNumbers(av, bv, sortDir, () => a.symbol.localeCompare(b.symbol));
    });
  }, [groupItems, filter, sortField, sortDir, session]);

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
    <div className="space-y-4">
      {/* Top In-App Alert Banner (站内提醒) */}
      {alerts.length > 0 && (
        <section className="rounded-xl border border-amber-500/35 bg-amber-500/[0.06] px-4 py-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-600 dark:text-amber-300">
              <Bell className="w-3.5 h-3.5 shrink-0" />
              <span>站内提醒（{alerts.length}）</span>
              <span className="font-normal text-[11px] text-[var(--text-muted)] hidden sm:inline">
                实时按最新财报排期与个人目标位计算，悬停查看详情 · 点击直达个股
              </span>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {alerts.map((al, idx) => (
              <div key={`${al.symbol}-${al.kind}-${idx.toString()}`} className="group/tip relative">
                <button
                  type="button"
                  onClick={() => openStock(al.symbol, alertTargetTab(al.kind))}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition-opacity hover:opacity-85 ${
                    al.kind === "stop_loss" || al.kind === "blackout" || al.kind === "wire_bear"
                      ? "bg-rose-500/15 text-rose-600 dark:text-rose-300 border border-rose-500/30"
                      : al.kind === "target_buy" || al.kind === "wire_bull"
                        ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border border-emerald-500/30"
                        : "bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30"
                  }`}
                >
                  <span>{al.label}</span>
                </button>

                {(al.optionFlow || al.detail) && (
                  <div className="invisible opacity-0 group-hover/tip:visible group-hover/tip:opacity-100 group-focus-within/tip:visible group-focus-within/tip:opacity-100 transition-opacity duration-150 absolute left-0 top-full pt-1.5 z-50 w-[330px] sm:w-[420px]">
                    <div
                      role="tooltip"
                      className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-3 text-left text-[var(--text-primary)]"
                    >
                      {al.title && (
                        <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                          <span className="font-medium text-[var(--text-secondary)]">
                            {al.title}
                          </span>
                          <button
                            type="button"
                            onClick={() => openStock(al.symbol, alertTargetTab(al.kind))}
                            className="shrink-0 font-medium text-[var(--accent-brand)] hover:underline cursor-pointer"
                          >
                            点击直达 →
                          </button>
                        </div>
                      )}
                      {al.optionFlow ? (
                        <OptionFlowCard flow={al.optionFlow} />
                      ) : (
                        <p className="mt-1.5 whitespace-pre-line text-xs leading-relaxed text-[var(--text-primary)]">
                          {al.detail}
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Indicator Legend Strip (指标说明) */}
      <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-secondary)]">
              <HelpCircle className="w-3.5 h-3.5 text-[var(--accent-brand)]" />
              <span>指标框架：RS 选 → E20 跟 → ADX 滤 → RSI 调</span>
            </span>
            <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-[var(--text-muted)]">
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                健康多头
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-amber-500" />
                过热 / 防追高
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-slate-400" />
                震荡 / 中性
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-rose-500" />
                弱势 / 破位
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setLegendOpen((v) => !v)}
            className="inline-flex items-center gap-1 text-[11px] text-[var(--accent-brand)] hover:underline shrink-0"
          >
            <span>{legendOpen ? "收起阈值" : "阈值说明"}</span>
            {legendOpen ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        </div>

        {legendOpen && (
          <div className="mt-2.5 pt-2.5 border-t border-[var(--border-subtle)] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-[11px] text-[var(--text-muted)]">
            <div className="rounded-lg bg-[var(--bg-canvas)]/70 p-2.5 space-y-1">
              <div className="font-semibold text-[var(--text-primary)]">1. RS（相对 QQQ）</div>
              <div>🟢 &gt; +3% 跑赢大盘 · ⚪ ±3% 跟随 · 🔴 &lt; -3% 跑输弱势</div>
            </div>
            <div className="rounded-lg bg-[var(--bg-canvas)]/70 p-2.5 space-y-1">
              <div className="font-semibold text-[var(--text-primary)]">2. E20（EMA20 偏离）</div>
              <div>
                🟢 0~+10% 线上多头 · 🟡 &gt;+10% 偏追高 · ⚪ -2.5~0% 贴线 · 🔴 &lt;-2.5% 破位
              </div>
            </div>
            <div className="rounded-lg bg-[var(--bg-canvas)]/70 p-2.5 space-y-1">
              <div className="font-semibold text-[var(--text-primary)]">3. ADX (14) 趋势度</div>
              <div>
                ⚪ &lt;25 震荡/萌芽 · 🟢 25~50 且线上多头 · 🔴 25~50 且线下空头 · 🟡 &gt;50 防回撤
              </div>
            </div>
            <div className="rounded-lg bg-[var(--bg-canvas)]/70 p-2.5 space-y-1">
              <div className="font-semibold text-[var(--text-primary)]">4. RSI (14) 情绪温度</div>
              <div>🟢 45~70 健康企稳 · 🟡 &gt;70 超买防热 · ⚪ 30~45 过渡 · 🔴 &lt;30 超卖极弱</div>
            </div>
          </div>
        )}
      </section>

      {/* Top KPI Summary Strip (3-Column Single Row, Dynamic to Active Group) */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3.5">
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span>
              {groupTab === "all"
                ? "自选池今日均涨跌"
                : `${WATCHLIST_GROUPS.find((g) => g.key === groupTab)?.label ?? ""}今日均涨跌`}
            </span>
            <span className="font-num">共 {summary.total} 只</span>
          </div>
          <div className="mt-1.5 flex items-baseline gap-2.5 font-num">
            <span className={`text-2xl font-bold ${pctTextClass(summary.avgChange)}`}>
              {formatSignedPct(summary.avgChange)}
            </span>
            <span className="text-xs text-[var(--up)]">涨 {summary.up}</span>
            <span className="text-xs text-[var(--down)]">跌 {summary.down}</span>
          </div>
        </div>

        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3.5">
          <div className="text-xs text-[var(--text-muted)]">站上 EMA20 / MA50</div>
          <div className="mt-1.5 flex items-baseline gap-2.5 font-num">
            <span className="text-2xl font-bold">
              {summary.aboveEma20}/{summary.total}
            </span>
            <span className="text-xs text-[var(--text-muted)]">
              MA50 {summary.aboveMa50}/{summary.total}
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3.5">
          <div className="text-xs text-[var(--text-muted)]">距 52W 高点均回撤</div>
          <div
            className={`mt-1.5 text-2xl font-bold font-num ${pctTextClass(summary.avgDrawdown)}`}
          >
            {formatSignedPct(summary.avgDrawdown)}
          </div>
        </div>
      </section>

      {/* Main Watchlist Panel */}
      <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 lg:p-5 space-y-4">
        {/* Row 1: Group Tabs + Search Add + Refresh Events */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Group Tabs */}
          <div className="flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] p-0.5 bg-[var(--bg-canvas)]/70 text-xs overflow-x-auto">
            {(
              [
                ["all", "全部"],
                ["holding", "核心持仓"],
                ["buy_dip", "准备抄底"],
                ["watch", "观察中"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setGroupTab(key)}
                className={`px-2.5 py-1.5 rounded-md whitespace-nowrap transition-colors flex items-center gap-1.5 ${
                  groupTab === key
                    ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] font-medium border border-[var(--border-subtle)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                }`}
              >
                <span>{label}</span>
                <span className="font-num text-[10px] opacity-75">{groupCounts[key]}</span>
              </button>
            ))}
          </div>

          {/* Search & Add + Refresh */}
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <div className="relative flex-1 sm:w-64">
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
                  placeholder="添加美股代码（如 BABA）..."
                  className="flex-1 bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none min-w-0"
                />
                {query.trim() && (
                  <button
                    type="button"
                    onClick={() => handleAddSymbol(query)}
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[var(--accent-brand)] text-white text-[10px] font-medium shrink-0"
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
                    <span>直接拉取并添加 “{query.trim().toUpperCase()}”</span>
                  </button>
                </div>
              )}
            </div>

            {syncStatus === "error" ? (
              <button
                type="button"
                onClick={() => retrySync()}
                title="自选变更尚未写入云端数据库，点击重试"
                className="inline-flex items-center gap-1 h-9 px-2 rounded-lg border border-amber-500/40 bg-amber-500/10 text-[11px] text-amber-600 dark:text-amber-300 hover:bg-amber-500/15 shrink-0 transition-colors cursor-pointer"
              >
                <CloudOff className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">未入库 · 重试</span>
              </button>
            ) : (
              <span
                title={
                  syncStatus === "synced" && lastSyncedAt
                    ? `自选与交易计划已写入云端账号（${new Date(lastSyncedAt).toLocaleTimeString("zh-CN", { hour12: false })}）`
                    : "正在将自选与交易计划写入云端账号"
                }
                className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] shrink-0"
              >
                <Cloud
                  className={`w-3.5 h-3.5 ${
                    syncStatus === "syncing"
                      ? "animate-pulse text-[var(--accent-brand)]"
                      : syncStatus === "synced"
                        ? "text-emerald-500"
                        : "text-[var(--text-muted)]"
                  }`}
                />
                <span className="hidden md:inline">
                  {syncStatus === "syncing"
                    ? "入库中…"
                    : syncStatus === "synced"
                      ? "已入云端"
                      : "待入库"}
                </span>
              </span>
            )}

            <button
              type="button"
              onClick={() => refreshEvents.mutate()}
              disabled={refreshEvents.isPending}
              title="强制刷新盘前/盘后/夜盘报价、财报日期与估值快照"
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 hover:bg-[var(--bg-hover)] text-xs text-[var(--text-secondary)] shrink-0 disabled:opacity-60 transition-colors"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${refreshEvents.isPending ? "animate-spin" : ""}`}
              />
              <span className="hidden sm:inline">刷新报价与财报</span>
            </button>
          </div>
        </div>

        {/* Row 2: Clean 4-Scenario Filter Pills (Desktop sorting moved into clickable table headers) */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--border-subtle)]">
          <div className="flex items-center rounded-lg border border-[var(--border-subtle)] p-0.5 bg-[var(--bg-canvas)]/70 text-xs overflow-x-auto">
            {(
              [
                ["all", "全部"],
                ["strong_trend", "趋势走强"],
                ["oversold", "深跌 / 破位"],
                ["events", "财报 / 静默"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`px-3 py-1 rounded-md whitespace-nowrap transition-colors ${
                  filter === key
                    ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] font-medium"
                    : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <span className="hidden lg:inline text-[11px] text-[var(--text-muted)]">
            点击表头排序 · 点击任意行查看 RSI / 估值与交易计划
          </span>

          {/* Mobile-only compact custom sort dropdown */}
          <div className="lg:hidden relative">
            <button
              type="button"
              onClick={() => setSortMenuOpen((o) => !o)}
              className="h-7 px-2.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
              aria-label="排序方式"
            >
              <ArrowUpDown className="w-3.5 h-3.5 text-[var(--text-muted)]" />
              <span>
                {(
                  {
                    ext_change_pct: "按涨跌",
                    change_pct: isExt ? "按收盘" : "按今日涨跌",
                    ret_1m_pct: "按 30 日走势",
                    drawdown_52w_pct: "按回撤幅度",
                    vol_ratio: "按量能比",
                    market_cap: "按市值",
                  } as Record<string, string>
                )[sortField] ?? "排序"}
              </span>
            </button>
            {sortMenuOpen && (
              <div className="absolute right-0 top-full mt-1 z-30 w-36 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-xl p-1 space-y-0.5">
                {(
                  [
                    ...(isExt
                      ? ([
                          ["ext_change_pct", "按涨跌"],
                          ["change_pct", "按收盘"],
                        ] as const)
                      : ([["change_pct", "按今日涨跌"]] as const)),
                    ["ret_1m_pct", "按 30 日走势"],
                    ["drawdown_52w_pct", "按回撤幅度"],
                    ["vol_ratio", "按量能比"],
                    ["market_cap", "按市值"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      updateSort(key, key === "drawdown_52w_pct" ? "asc" : "desc");
                      setSortMenuOpen(false);
                    }}
                    className={`w-full text-left px-2.5 py-1.5 rounded-lg text-[11px] transition-colors cursor-pointer ${
                      sortField === key
                        ? "bg-[var(--accent-brand)]/12 text-[var(--accent-brand)] font-medium"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Loading / Empty */}
        {isLoading ? (
          <div className="space-y-2 animate-pulse py-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <div
                key={`wsk-${i.toString()}`}
                className="h-14 rounded-lg bg-[var(--bg-elevated)]/60"
              />
            ))}
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="py-12 text-center text-xs text-[var(--text-muted)]">
            当前分组或筛选条件下暂无自选标的，可切换分组或在上方添加代码。
          </div>
        ) : (
          <>
            {/* Desktop High-Density Table */}
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)] text-left">
                    <th className="pb-2.5 font-medium">标的 / 趋势结构</th>
                    <th className="pb-2.5 font-medium text-right">现价</th>
                    {isExt ? (
                      <>
                        <th className="pb-2.5 font-medium text-right">
                          <button
                            type="button"
                            onClick={() => toggleSort("ext_change_pct", "desc")}
                            className="group inline-flex items-center justify-end gap-1 whitespace-nowrap hover:text-[var(--text-primary)] transition-colors"
                          >
                            <span>涨跌</span>
                            {renderSortIcon("ext_change_pct")}
                          </button>
                        </th>
                        <th className="pb-2.5 font-medium text-right">
                          <button
                            type="button"
                            onClick={(e) => {
                              if ((e.target as HTMLElement).closest("[data-hint]")) return;
                              toggleSort("change_pct", "desc");
                            }}
                            onFocus={() => setCloseHintFocused(true)}
                            onBlur={() => setCloseHintFocused(false)}
                            className="group inline-flex items-center justify-end gap-1 whitespace-nowrap hover:text-[var(--text-primary)] transition-colors"
                          >
                            <span>收盘</span>
                            <HeaderHint text={CLOSE_COL_HINT} forceOpen={closeHintFocused} />
                            {renderSortIcon("change_pct")}
                          </button>
                        </th>
                      </>
                    ) : (
                      <th className="pb-2.5 font-medium text-right">
                        <button
                          type="button"
                          onClick={() => toggleSort("change_pct", "desc")}
                          className="group inline-flex items-center justify-end gap-1 whitespace-nowrap hover:text-[var(--text-primary)] transition-colors"
                        >
                          <span>今日涨跌</span>
                          {renderSortIcon("change_pct")}
                        </button>
                      </th>
                    )}
                    <th className="pb-2.5 font-medium text-center">
                      <button
                        type="button"
                        onClick={() => toggleSort("ret_1m_pct", "desc")}
                        className="group inline-flex items-center justify-center gap-1 hover:text-[var(--text-primary)] transition-colors"
                      >
                        <span>30 日走势</span>
                        {renderSortIcon("ret_1m_pct")}
                      </button>
                    </th>
                    <th className="pb-2.5 font-medium text-center">
                      <button
                        type="button"
                        onClick={() => toggleSort("drawdown_52w_pct", "asc")}
                        className="group inline-flex items-center justify-center gap-1 hover:text-[var(--text-primary)] transition-colors"
                      >
                        <span>52W 区间 / 回撤</span>
                        {renderSortIcon("drawdown_52w_pct")}
                      </button>
                    </th>
                    <th className="pb-2.5 px-2 font-medium text-right whitespace-nowrap">MA50</th>
                    <th className="pb-2.5 px-2 font-medium text-right whitespace-nowrap">MA200</th>
                    <th className="pb-2.5 px-2 font-medium text-right whitespace-nowrap">
                      RS → E20 → ADX → RSI
                    </th>
                    <th className="pb-2.5 px-2 font-medium text-center whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => toggleSort("vol_ratio", "desc")}
                        className="group inline-flex items-center justify-center gap-1 hover:text-[var(--text-primary)] transition-colors"
                      >
                        <span>量能比</span>
                        {renderSortIcon("vol_ratio")}
                      </button>
                    </th>
                    <th className="pb-2.5 px-2 font-medium text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => toggleSort("market_cap", "desc")}
                        className="group inline-flex items-center justify-end gap-1 whitespace-nowrap hover:text-[var(--text-primary)] transition-colors"
                      >
                        <span>市值</span>
                        {renderSortIcon("market_cap")}
                      </button>
                    </th>
                    <th className="pb-2.5 font-medium text-right whitespace-nowrap">
                      下一次财报 / 窗口
                    </th>
                    <th className="pb-2.5 font-medium text-right pr-1">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {filteredItems.map((item) => {
                    const p = plans?.[item.symbol];
                    const grp = getGroup(item.symbol);
                    const effPrice = resolveQuoteSession(item, session).displayPrice;
                    const hitStop = p?.stopLoss !== undefined && effPrice <= p.stopLoss;
                    const hitBuy = p?.targetBuy !== undefined && effPrice <= p.targetBuy;

                    return (
                      <tr
                        key={item.symbol}
                        tabIndex={0}
                        onClick={() => openStock(item.symbol)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") openStock(item.symbol);
                        }}
                        className="hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
                      >
                        {/* Ticker + Group + Plan Snippet */}
                        <td className="py-3 pr-2">
                          <div className="flex items-center gap-1.5">
                            <span className="font-num font-semibold text-sm text-[var(--text-primary)]">
                              {item.symbol}
                            </span>
                            {grp !== "watch" && (
                              <span
                                className={`shrink-0 whitespace-nowrap px-1.5 py-0.5 rounded text-[10px] font-medium ${
                                  grp === "holding"
                                    ? "bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]"
                                    : "bg-emerald-500/15 text-emerald-500"
                                }`}
                              >
                                {GROUP_SHORT_LABEL[grp]}
                              </span>
                            )}
                            <span
                              className={`shrink-0 whitespace-nowrap px-1.5 py-0.5 rounded text-[10px] font-medium ${signalBadgeClass(item.signal_kind)}`}
                            >
                              {item.signal_label}
                            </span>
                            {hitStop && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-rose-500/15 text-rose-500">
                                触及止损
                              </span>
                            )}
                            {!hitStop && hitBuy && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-emerald-500/15 text-emerald-500">
                                已到买点
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)] truncate max-w-[190px] mt-0.5">
                            {p?.targetBuy !== undefined ? (
                              <span className="font-num text-[var(--text-secondary)]">
                                买点 ${formatPrice(p.targetBuy)}
                                {p.note ? ` · ${p.note}` : ""}
                              </span>
                            ) : p?.note ? (
                              <span className="text-[var(--text-secondary)]">{p.note}</span>
                            ) : (
                              item.sector_cn
                            )}
                          </div>
                        </td>

                        {/* Price (current session) + Session Change + Prev Close */}
                        <td className="py-3 text-right font-num">
                          <PriceCell item={item} session={session} />
                        </td>

                        <td className="py-3 text-right font-num">
                          <SessionChangeCell item={item} session={session} />
                        </td>

                        {isExt && (
                          <td className="py-3 text-right font-num">
                            <PrevCloseCell item={item} session={session} />
                          </td>
                        )}

                        {/* 30D Sparkline + 1M Return */}
                        <td className="py-3">
                          <div className="flex flex-col items-center gap-0.5">
                            <Sparkline
                              data={item.sparkline_30d}
                              positive={(item.ret_1m_pct ?? item.change_pct ?? 0) >= 0}
                              width={112}
                              height={26}
                            />
                            <span
                              className={`text-[10px] font-num ${pctTextClass(item.ret_1m_pct)}`}
                            >
                              30日 {formatSignedPct(item.ret_1m_pct)}
                            </span>
                          </div>
                        </td>

                        {/* 52W Range + Drawdown */}
                        <td className="py-3 px-3">
                          <div className="w-32 mx-auto space-y-1">
                            <div className="relative h-1.5 rounded-full bg-[var(--bg-elevated)]">
                              <div
                                className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full bg-[var(--accent-brand)] border border-[var(--bg-surface)]"
                                style={{ left: `${item.range_52w_pos_pct}%` }}
                              />
                            </div>
                            <div className="flex justify-between text-[10px] font-num">
                              <span className="text-[var(--text-muted)]">
                                ${formatPrice(item.low_52w)}
                              </span>
                              <span
                                className={`font-medium ${pctTextClass(item.drawdown_52w_pct)}`}
                              >
                                {formatSignedPct(item.drawdown_52w_pct)}
                              </span>
                            </div>
                          </div>
                        </td>

                        {/* MA50 & MA200 */}
                        <MaPointCell point={item.ma50} dist={item.dist_ma50_pct} />
                        <MaPointCell point={item.ma200} dist={item.dist_ma200_pct} />

                        {/* RS -> E20 -> ADX -> RSI (color-coded micro-badges) */}
                        <td className="py-3 text-right font-num">
                          <div className="flex items-center justify-end gap-1 whitespace-nowrap">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${tonePillClass(rsTone(item.rs_vs_qqq_1m))}`}
                            >
                              RS {formatSignedPct(item.rs_vs_qqq_1m)}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${tonePillClass(ema20Tone(item.dist_ema20_pct))}`}
                            >
                              E20 {formatSignedPct(item.dist_ema20_pct)}
                            </span>
                          </div>
                          <div className="mt-1 flex items-center justify-end gap-1 whitespace-nowrap">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${tonePillClass(adxTone(item.adx14, item.dist_ema20_pct))}`}
                            >
                              ADX{" "}
                              {item.adx14 !== null && item.adx14 !== undefined
                                ? item.adx14.toFixed(1)
                                : "—"}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${tonePillClass(rsiTone(item.rsi14))}`}
                            >
                              RSI{" "}
                              {item.rsi14 !== null && item.rsi14 !== undefined
                                ? item.rsi14.toFixed(1)
                                : "—"}
                            </span>
                          </div>
                        </td>

                        {/* Volume Ratio */}
                        <td className="py-3 px-2 text-center">
                          <span
                            title={volRatioLabel(item.vol_ratio)}
                            className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-num font-medium tabular-nums ${volRatioTone(item.vol_ratio)}`}
                          >
                            {item.vol_ratio !== null && item.vol_ratio !== undefined
                              ? `${item.vol_ratio.toFixed(2)}x`
                              : "—"}
                          </span>
                        </td>

                        {/* Market Cap */}
                        <td className="py-3 px-2 text-right font-num text-[var(--text-secondary)] whitespace-nowrap">
                          {formatCap(item.market_cap)}
                        </td>

                        {/* Next Earnings + Insider Window */}
                        <td className="py-3 text-right font-num">
                          <div className="text-[var(--text-secondary)]">
                            {item.next_earnings_date ? (
                              <>
                                <span>{formatShortDate(item.next_earnings_date)}</span>
                                {item.days_to_earnings !== null &&
                                  item.days_to_earnings !== undefined && (
                                    <span className="ml-1 text-[10px] text-[var(--text-muted)]">
                                      {item.days_to_earnings}天
                                    </span>
                                  )}
                              </>
                            ) : (
                              "—"
                            )}
                          </div>
                          <div className="mt-1">
                            <span
                              className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-medium ${windowBadgeClass(item.insider_window)}`}
                            >
                              {item.insider_window_cn}
                            </span>
                          </div>
                        </td>

                        {/* Actions */}
                        <td
                          className="py-3 text-right pr-1"
                          onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-0.5">
                            <button
                              type="button"
                              onClick={() => toggleSymbol(item.symbol)}
                              aria-label={`移出自选 ${item.symbol}`}
                              className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-rose-400 hover:bg-[var(--bg-elevated)] transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile / Tablet Compact Financial Cards */}
            <div className="lg:hidden divide-y divide-[var(--border-subtle)]">
              {filteredItems.map((item) => {
                const grp = getGroup(item.symbol);
                const v = resolveQuoteSession(item, session);
                return (
                  <button
                    key={item.symbol}
                    type="button"
                    onClick={() => openStock(item.symbol)}
                    className="w-full text-left py-3.5 cursor-pointer hover:bg-[var(--bg-hover)]/50 transition-colors rounded-lg px-1"
                  >
                    <div className="flex items-center justify-between gap-2 sm:gap-5">
                      {/* Left: Symbol + Badges + 2x2 Metrics */}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-num font-semibold text-sm">{item.symbol}</span>
                          {grp !== "watch" && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]">
                              {GROUP_SHORT_LABEL[grp]}
                            </span>
                          )}
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${signalBadgeClass(item.signal_kind)}`}
                          >
                            {item.signal_label}
                          </span>
                          {item.insider_window === "blackout" && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] bg-rose-500/15 text-rose-500">
                              高管静默期
                            </span>
                          )}
                        </div>
                        {/* 2-Row Metrics Grid: Row 1 RS/E20, Row 2 ADX/RSI */}
                        <div className="mt-1.5 space-y-1 font-num text-[10px]">
                          <div className="flex items-center gap-1 flex-wrap">
                            <span
                              className={`px-1.5 py-0.5 rounded font-medium ${tonePillClass(rsTone(item.rs_vs_qqq_1m))}`}
                            >
                              RS {formatSignedPct(item.rs_vs_qqq_1m)}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded font-medium ${tonePillClass(ema20Tone(item.dist_ema20_pct))}`}
                            >
                              E20 {formatSignedPct(item.dist_ema20_pct)}
                            </span>
                          </div>
                          <div className="flex items-center gap-1 flex-wrap">
                            <span
                              className={`px-1.5 py-0.5 rounded font-medium ${tonePillClass(adxTone(item.adx14, item.dist_ema20_pct))}`}
                            >
                              ADX{" "}
                              {item.adx14 !== null && item.adx14 !== undefined
                                ? item.adx14.toFixed(1)
                                : "—"}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded font-medium ${tonePillClass(rsiTone(item.rsi14))}`}
                            >
                              RSI{" "}
                              {item.rsi14 !== null && item.rsi14 !== undefined
                                ? item.rsi14.toFixed(1)
                                : "—"}
                            </span>
                            {item.next_earnings_date && (
                              <span className="text-[var(--text-muted)] ml-0.5">
                                财报 {formatShortDate(item.next_earnings_date)}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Middle: Stretched 30D Sparkline + 1M Return */}
                      <div className="flex-1 min-w-[64px] max-w-[320px] flex flex-col items-center px-1 sm:px-3">
                        <Sparkline
                          data={item.sparkline_30d}
                          positive={(item.ret_1m_pct ?? item.change_pct ?? 0) >= 0}
                          width={220}
                          height={36}
                          className="w-full h-9"
                        />
                        <span
                          className={`mt-1 text-[10px] font-num font-medium ${pctTextClass(item.ret_1m_pct)}`}
                        >
                          30日 {formatSignedPct(item.ret_1m_pct)}
                        </span>
                      </div>

                      {/* Right: Price + Session Change */}
                      <div className="text-right font-num shrink-0 min-w-[76px]">
                        {v.isCloseFallback ? (
                          <ClosePriceFallback price={v.prevClosePrice} className="text-sm" />
                        ) : (
                          <div className="text-sm font-medium whitespace-nowrap">
                            ${formatPrice(v.displayPrice)}
                            {v.hasExt && v.extSession && <ExtSessionTag session={v.extSession} />}
                          </div>
                        )}
                        <span
                          className={`inline-block mt-0.5 px-1.5 py-0.5 rounded text-[11px] font-medium ${pctBadgeClass(v.displayChangePct)}`}
                        >
                          {formatSignedPct(v.displayChangePct)}
                        </span>
                      </div>
                    </div>
                    {isExt && (
                      <div className="mt-1.5 text-right text-[10px] font-num text-[var(--text-muted)] whitespace-nowrap">
                        昨收 ${formatPrice(v.prevClosePrice)}{" "}
                        <span className={pctTextClass(v.prevCloseChangePct)}>
                          ({formatSignedPct(v.prevCloseChangePct)})
                        </span>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
