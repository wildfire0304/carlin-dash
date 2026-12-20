import {
  CLOSE_COL_HINT,
  HeaderHint,
  MobileStockCard,
  PA_PRESETS,
  PA_PRESET_KEYS,
  type PaPresetKey,
  PrevCloseCell,
  PriceCell,
  Range52Cell,
  SessionChangeCell,
  WatchStar,
  formatCap,
  matchesPaPreset,
  signalBadgeClass,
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
  resolveBatchSession,
  resolveQuoteSession,
  sessionChangeSortValue,
} from "@/shared/lib/format";
import { adxTone, ema20Tone, rsTone, rsiTone, tonePillClass } from "@/shared/lib/metricStyles";
import { useUrlParam } from "@/shared/lib/urlState";
import { useUsMarketSession } from "@/shared/lib/useUsMarketSession";
import { usePreferencesStore } from "@/shared/stores/preferences";
import { useWatchlistStore } from "@/shared/stores/watchlist";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Bell,
  ChevronDown,
  ChevronUp,
  CloudOff,
  HelpCircle,
  Plus,
  RefreshCw,
  Search,
} from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";

type SortField =
  | "change_pct"
  | "ext_change_pct"
  | "ret_1m_pct"
  | "drawdown_52w_pct"
  | "vol_ratio"
  | "market_cap";
type SortDir = "asc" | "desc";

const WATCHLIST_FILTER_TABS: { key: PaPresetKey; label: string; hint?: string }[] = [
  { key: "all", label: "全部" },
  ...PA_PRESETS,
];

function pctTextClass(val: number | null | undefined): string {
  if (val === null || val === undefined) return "text-[var(--text-muted)]";
  return val >= 0 ? "text-[var(--up)]" : "text-[var(--down)]";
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
  const { symbols, plans, toggleSymbol, syncStatus, retrySync } = useWatchlistStore();
  const { data, isLoading } = useWatchlistQuotes(symbols);
  const refreshEvents = useRefreshWatchlistEvents(symbols);
  const wireFeed = useWireFeed(undefined, { limit: 150 });

  const [query, setQuery] = useState("");
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const clientSession = useUsMarketSession();
  const session = resolveBatchSession(data?.items ?? [], clientSession);
  const isExt = session !== "regular" && session !== "closed";
  const defaultSort: SortField = isExt ? "ext_change_pct" : "change_pct";
  const [filter, setFilter] = useUrlParam<PaPresetKey>("filter", "all", PA_PRESET_KEYS);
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
  const [alertsOpen, setAlertsOpen] = useState(false);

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

  const filterCounts = useMemo(() => {
    const counts: Record<PaPresetKey, number> = {
      all: items.length,
      bull_momentum: 0,
      pullback_zone: 0,
      choch_bull: 0,
      above_poc: 0,
      bear_break: 0,
    };
    for (const item of items) {
      for (const p of PA_PRESETS) {
        if (matchesPaPreset(item, p.key)) counts[p.key] += 1;
      }
    }
    return counts;
  }, [items]);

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
          label: `${item.symbol} 触及止损 ${formatPrice(p.stopLoss)}（现 ${formatPrice(effPrice)}）`,
          title: `${item.symbol} · 交易计划止损提醒`,
          detail: `当前有效价 ${formatPrice(effPrice)} 已跌破或触及预设止损位 ${formatPrice(p.stopLoss)}。`,
        });
      }
      if (p?.targetBuy !== undefined && effPrice <= p.targetBuy) {
        out.push({
          symbol: item.symbol,
          kind: "target_buy",
          label: `${item.symbol} 已到目标买点 ${formatPrice(p.targetBuy)}（现 ${formatPrice(effPrice)}）`,
          title: `${item.symbol} · 交易计划买点提醒`,
          detail: `当前有效价 ${formatPrice(effPrice)} 已达到预设目标买点 ${formatPrice(p.targetBuy)}。`,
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
    if (!items.length) {
      return {
        total: 0,
        up: 0,
        down: 0,
        avgChange: 0,
        avgDrawdown: 0,
        aboveEma20: 0,
        bullStructure: 0,
      };
    }
    const up = items.filter((i) => (i.change_pct ?? 0) > 0).length;
    const down = items.filter((i) => (i.change_pct ?? 0) < 0).length;
    const avgChange = items.reduce((acc, i) => acc + (i.change_pct ?? 0), 0) / items.length;
    const avgDrawdown = items.reduce((acc, i) => acc + i.drawdown_52w_pct, 0) / items.length;
    const aboveEma20 = items.filter((i) => (i.dist_ema20_pct ?? -1) > 0).length;
    const bullStructure = items.filter(
      (i) => i.pa_structure === "bos_bull" || i.pa_structure === "choch_bull",
    ).length;
    return {
      total: items.length,
      up,
      down,
      avgChange,
      avgDrawdown,
      aboveEma20,
      bullStructure,
    };
  }, [items]);

  const filteredItems = useMemo(() => {
    const list = items.filter((item) => matchesPaPreset(item, filter));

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
  }, [items, filter, sortField, sortDir, session]);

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
      {/* Top In-App Alert Banner (站内提醒) — collapsed by default */}
      {alerts.length > 0 && (
        <section className="rounded-[var(--radius-card)] border border-amber-500/35 bg-amber-500/[0.06] px-4 py-2.5">
          <button
            type="button"
            onClick={() => setAlertsOpen((v) => !v)}
            aria-expanded={alertsOpen}
            aria-controls="watchlist-alerts"
            className="flex min-h-[28px] w-full items-center justify-between gap-2 text-left"
          >
            <span className="flex items-center gap-2 text-xs font-semibold text-amber-600 dark:text-amber-300">
              <Bell className="w-3.5 h-3.5 shrink-0" />
              <span>站内提醒（{alerts.length}）</span>
              <span className="font-normal text-[11px] text-[var(--text-muted)] hidden sm:inline">
                {alertsOpen
                  ? "实时按最新财报排期与个人目标位计算，悬停查看详情 · 点击直达个股"
                  : "点击展开查看详情"}
              </span>
            </span>
            <ChevronDown
              className={`w-4 h-4 shrink-0 text-[var(--text-muted)] transition-transform duration-150 ${
                alertsOpen ? "rotate-180" : ""
              }`}
              strokeWidth={1.75}
            />
          </button>
          {alertsOpen && (
            <div id="watchlist-alerts" className="pt-2 pb-0.5">
              <div className="flex flex-wrap gap-2">
                {alerts.map((al, idx) => (
                  <div
                    key={`${al.symbol}-${al.kind}-${idx.toString()}`}
                    className="group/tip relative"
                  >
                    <button
                      type="button"
                      onClick={() => openStock(al.symbol, alertTargetTab(al.kind))}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[var(--radius-control)] text-xs font-medium transition-opacity hover:opacity-85 ${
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
                          className="rounded-[var(--radius-card)] border border-[var(--border-strong)] bg-[var(--bg-surface)] p-3 text-left text-[var(--text-primary)]"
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
            </div>
          )}
        </section>
      )}

      {/* Indicator Legend Strip (指标说明) */}
      <section className="rounded-[var(--radius-card)] border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] px-4 py-2.5 text-xs">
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
            <div className="rounded-[var(--radius-control)] bg-[var(--bg-canvas)] p-2.5 space-y-1">
              <div className="font-semibold text-[var(--text-primary)]">1. RS（相对 QQQ）</div>
              <div>🟢 &gt; +3% 跑赢大盘 · ⚪ ±3% 跟随 · 🔴 &lt; -3% 跑输弱势</div>
            </div>
            <div className="rounded-[var(--radius-control)] bg-[var(--bg-canvas)] p-2.5 space-y-1">
              <div className="font-semibold text-[var(--text-primary)]">2. E20（EMA20 偏离）</div>
              <div>
                🟢 0~+10% 线上多头 · 🟡 &gt;+10% 偏追高 · ⚪ -2.5~0% 贴线 · 🔴 &lt;-2.5% 破位
              </div>
            </div>
            <div className="rounded-[var(--radius-control)] bg-[var(--bg-canvas)] p-2.5 space-y-1">
              <div className="font-semibold text-[var(--text-primary)]">3. ADX (14) 趋势度</div>
              <div>
                ⚪ &lt;25 震荡/萌芽 · 🟢 25~50 且线上多头 · 🔴 25~50 且线下空头 · 🟡 &gt;50 防回撤
              </div>
            </div>
            <div className="rounded-[var(--radius-control)] bg-[var(--bg-canvas)] p-2.5 space-y-1">
              <div className="font-semibold text-[var(--text-primary)]">4. RSI (14) 情绪温度</div>
              <div>🟢 45~70 健康企稳 · 🟡 &gt;70 超买防热 · ⚪ 30~45 过渡 · 🔴 &lt;30 超卖极弱</div>
            </div>
          </div>
        )}
      </section>

      {/* Top KPI Summary Strip (3-Column Single Row) */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-[var(--radius-card)] border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] px-4 py-3.5">
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span>自选池今日均涨跌</span>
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

        <div className="rounded-[var(--radius-card)] border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] px-4 py-3.5">
          <div className="text-xs text-[var(--text-muted)]">站上 EMA20 / 看涨结构</div>
          <div className="mt-1.5 flex items-baseline gap-2.5 font-num">
            <span className="text-2xl font-bold">
              {summary.aboveEma20}/{summary.total}
            </span>
            <span className="text-xs text-[var(--text-muted)]">
              看涨结构 {summary.bullStructure}/{summary.total}
            </span>
          </div>
        </div>

        <div className="rounded-[var(--radius-card)] border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] px-4 py-3.5">
          <div className="text-xs text-[var(--text-muted)]">距 52W 高点均回撤</div>
          <div
            className={`mt-1.5 text-2xl font-bold font-num ${pctTextClass(summary.avgDrawdown)}`}
          >
            {formatSignedPct(summary.avgDrawdown)}
          </div>
        </div>
      </section>

      {/* Main Watchlist Panel */}
      <section className="rounded-[var(--radius-card)] border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] p-4 lg:p-5 space-y-4">
        {/* Single-row toolbar: Price Action filter pills + Search Add + Refresh Quotes */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-0.5 rounded-[var(--radius-control)] border border-[var(--border-subtle)] p-0.5 bg-[var(--bg-canvas)] text-xs overflow-x-auto">
            {WATCHLIST_FILTER_TABS.map(({ key, label, hint }) => (
              <button
                key={key}
                type="button"
                title={hint}
                onClick={() => setFilter(key)}
                className={`px-2.5 py-1.5 rounded-[var(--radius-pill)] whitespace-nowrap transition-colors flex items-center gap-1.5 ${
                  filter === key
                    ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] font-medium border border-[var(--border-subtle)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                }`}
              >
                <span>{label}</span>
                <span className="font-num text-[10px] opacity-75">{filterCounts[key]}</span>
              </button>
            ))}
          </div>

          {/* Search & Add + Refresh Quotes */}
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <div className="relative flex-1 sm:w-64">
              <div className="flex items-center gap-2 px-3 h-9 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] focus-within:border-[var(--accent-brand)]">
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
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-[var(--radius-pill)] border border-[var(--border-frame)] bg-[var(--accent-brand)] text-[var(--accent-brand-ink)] text-[10px] font-bold shrink-0"
                  >
                    <Plus className="w-3 h-3" />
                    <span>添加</span>
                  </button>
                )}
              </div>

              {dropdownOpen && query.trim().length > 0 && (
                <div className="absolute left-0 right-0 mt-1.5 rounded-[var(--radius-card)] border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] p-1.5 z-30 max-h-64 overflow-y-auto">
                  {(suggestions ?? []).map((s) => {
                    const exists = symbols.includes(s.symbol);
                    return (
                      <button
                        key={s.symbol}
                        type="button"
                        onClick={() => handleAddSymbol(s.symbol)}
                        className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-[var(--radius-control)] text-xs hover:bg-[var(--bg-hover)] transition-colors text-left"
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
                    className="w-full flex items-center gap-1.5 px-2.5 py-2 rounded-[var(--radius-control)] text-xs text-[var(--accent-brand)] hover:bg-[var(--bg-hover)] transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>直接拉取并添加 “{query.trim().toUpperCase()}”</span>
                  </button>
                </div>
              )}
            </div>

            {syncStatus === "error" && (
              <button
                type="button"
                onClick={() => retrySync()}
                title="自选变更尚未写入云端数据库，点击重试"
                className="inline-flex items-center gap-1 h-9 px-2 rounded-[var(--radius-control)] border border-amber-500/40 bg-amber-500/10 text-[11px] text-amber-600 dark:text-amber-300 hover:bg-amber-500/15 shrink-0 transition-colors cursor-pointer"
              >
                <CloudOff className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">同步重试</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => refreshEvents.mutate()}
              disabled={refreshEvents.isPending}
              title="强制刷新盘前/盘后/夜盘最新报价"
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-hover)] text-xs text-[var(--text-secondary)] shrink-0 disabled:opacity-60 transition-colors"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${refreshEvents.isPending ? "animate-spin" : ""}`}
              />
              <span className="hidden sm:inline">刷新报价</span>
            </button>
          </div>
        </div>

        {/* Mobile-only sort dropdown */}
        <div className="flex lg:hidden items-center justify-end">

          {/* Mobile-only compact custom sort dropdown */}
          <div className="lg:hidden relative">
            <button
              type="button"
              onClick={() => setSortMenuOpen((o) => !o)}
              className="h-7 px-2.5 rounded-[var(--radius-pill)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
              aria-label="排序方式"
            >
              <ArrowUpDown className="w-3.5 h-3.5 text-[var(--text-muted)]" />
              <span>
                {(
                  {
                    ext_change_pct: "按涨跌",
                    change_pct: isExt ? "按收盘" : "按涨跌",
                    ret_1m_pct: "按 30 日走势",
                    drawdown_52w_pct: "按回撤幅度",
                    vol_ratio: "按量能比",
                    market_cap: "按市值",
                  } as Record<string, string>
                )[sortField] ?? "排序"}
              </span>
            </button>
            {sortMenuOpen && (
              <div className="absolute right-0 top-full mt-1 z-30 w-36 rounded-[var(--radius-card)] border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] p-1 space-y-0.5">
                {(
                  [
                    ...(isExt
                      ? ([
                          ["ext_change_pct", "按涨跌"],
                          ["change_pct", "按收盘"],
                        ] as const)
                      : ([["change_pct", "按涨跌"]] as const)),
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
                    className={`w-full text-left px-2.5 py-1.5 rounded-[var(--radius-control)] text-[11px] transition-colors cursor-pointer ${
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
                className="h-14 rounded-[var(--radius-control)] bg-[var(--bg-elevated)]"
              />
            ))}
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="py-12 text-center text-xs text-[var(--text-muted)]">
            当前筛选条件下暂无自选标的，可切换筛选或在上方添加代码。
          </div>
        ) : (
          <>
            {/* Desktop High-Density Table */}
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)] text-left">
                    <th className="pb-2.5 font-medium">标的 / 价格结构</th>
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
                          <span>涨跌</span>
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
                        title="按距 52W 最高价回撤排序 · 滑轨左端=52W 最低、右端=52W 最高、圆点=现价位置，圆点上方=回撤"
                        className="group inline-flex items-center justify-center gap-1 hover:text-[var(--text-primary)] transition-colors"
                      >
                        <span>52W 区间 / 回撤</span>
                        {renderSortIcon("drawdown_52w_pct")}
                      </button>
                    </th>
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
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {filteredItems.map((item) => {
                    const p = plans?.[item.symbol];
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
                        {/* WatchStar + Ticker + Price Action Badge + Plan Snippet */}
                        <td className="py-3 pr-2">
                          <div className="flex items-center gap-1.5">
                            <WatchStar symbol={item.symbol} />
                            <span className="font-num font-semibold text-sm text-[var(--text-primary)]">
                              {item.symbol}
                            </span>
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
                                买点 {formatPrice(p.targetBuy)}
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

                        {/* 52W Range + Drawdown（与点位与选股 / 移动卡片共用 Range52Cell） */}
                        <td className="py-3 px-3">
                          <div className="w-32 mx-auto">
                            <Range52Cell item={item} />
                          </div>
                        </td>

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

                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile / Tablet: shared quote card (same grammar as Tools screener) */}
            <div className="lg:hidden divide-y divide-[var(--border-subtle)]">
              {filteredItems.map((item) => (
                <MobileStockCard
                  key={item.symbol}
                  item={item}
                  session={session}
                  onOpen={() => openStock(item.symbol)}
                  leading={<WatchStar symbol={item.symbol} />}
                />
              ))}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
