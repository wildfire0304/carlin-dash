import {
  type CalendarEarningsEvent,
  useCalendarEarnings,
  useSyncCalendarEarnings,
} from "@/features/calendar/api";
import { InfiniteScrollSentinel } from "@/shared/components/InfiniteScrollSentinel";
import { formatSignedPct, formatTimestampInTz } from "@/shared/lib/format";
import { usePreferencesStore } from "@/shared/stores/preferences";
import { useWatchlistStore } from "@/shared/stores/watchlist";
import {
  Calendar as CalendarIcon,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  RefreshCw,
  Sparkles,
  Star,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";

type CalendarTab = "month" | "archive";
type ScopeFilter = "all" | "universe";
type ArchiveFilter = "all" | "watchlist" | "beat_drop" | "miss_rally";

function getCurrentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(y, (m || 1) - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function buildMonthGrid(ym: string): { dateStr: string; day: number; inMonth: boolean }[] {
  const [y, m] = ym.split("-").map(Number);
  const first = new Date(y, (m || 1) - 1, 1);
  const daysInMonth = new Date(y, m || 1, 0).getDate();
  // Monday = 0 ... Sunday = 6
  const startOffset = (first.getDay() + 6) % 7;

  const cells: { dateStr: string; day: number; inMonth: boolean }[] = [];
  for (let i = 0; i < startOffset; i += 1) {
    cells.push({ dateStr: `pad-start-${i}`, day: 0, inMonth: false });
  }
  for (let day = 1; day <= daysInMonth; day += 1) {
    const dateStr = `${ym}-${String(day).padStart(2, "0")}`;
    cells.push({ dateStr, day, inMonth: true });
  }
  while (cells.length % 7 !== 0) {
    cells.push({ dateStr: `pad-end-${cells.length}`, day: 0, inMonth: false });
  }
  return cells;
}

export function CalendarPage() {
  const [month, setMonth] = useState(getCurrentMonth);
  const [activeTab, setActiveTab] = useState<CalendarTab>("month");
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>("all");
  const [archiveFilter, setArchiveFilter] = useState<ArchiveFilter>("all");
  const [visibleArchive, setVisibleArchive] = useState(20);
  const [copiedIcs, setCopiedIcs] = useState(false);

  const timezone = usePreferencesStore((s) => s.timezone);
  const watchlistSymbols = useWatchlistStore((s) => s.symbols);
  const watchlistSet = useMemo(
    () => new Set(watchlistSymbols.map((s) => s.toUpperCase())),
    [watchlistSymbols],
  );

  const calQuery = useCalendarEarnings(month);
  const syncMutation = useSyncCalendarEarnings();

  const eventsByDate = useMemo(() => {
    const map = new Map<string, CalendarEarningsEvent[]>();
    for (const ev of calQuery.data?.events ?? []) {
      if (scopeFilter === "universe" && !ev.in_universe && !watchlistSet.has(ev.symbol)) {
        continue;
      }
      const list = map.get(ev.report_date) ?? [];
      list.push(ev);
      map.set(ev.report_date, list);
    }
    // Pin watchlist symbols first inside each day cell
    for (const [key, list] of map.entries()) {
      list.sort((a, b) => {
        const aw = watchlistSet.has(a.symbol) ? 1 : 0;
        const bw = watchlistSet.has(b.symbol) ? 1 : 0;
        if (aw !== bw) return bw - aw;
        return (b.market_cap ?? 0) - (a.market_cap ?? 0);
      });
      map.set(key, list);
    }
    return map;
  }, [calQuery.data?.events, scopeFilter, watchlistSet]);

  const upcoming7dSorted = useMemo(() => {
    const list = (calQuery.data?.upcoming_7d ?? []).filter((ev) => {
      if (scopeFilter === "universe" && !ev.in_universe && !watchlistSet.has(ev.symbol)) {
        return false;
      }
      return true;
    });
    list.sort((a, b) => {
      const aw = watchlistSet.has(a.symbol) ? 1 : 0;
      const bw = watchlistSet.has(b.symbol) ? 1 : 0;
      if (aw !== bw) return bw - aw;
      if (a.days_until !== b.days_until) return a.days_until - b.days_until;
      return (b.market_cap ?? 0) - (a.market_cap ?? 0);
    });
    return list;
  }, [calQuery.data?.upcoming_7d, scopeFilter, watchlistSet]);

  const archiveItems = calQuery.data?.archive ?? [];
  const filteredArchive = useMemo(() => {
    return archiveItems.filter((item) => {
      if (archiveFilter === "watchlist") return watchlistSet.has(item.symbol);
      if (archiveFilter === "beat_drop") return item.divergence === "beat_drop";
      if (archiveFilter === "miss_rally") return item.divergence === "miss_rally";
      return true;
    });
  }, [archiveItems, archiveFilter, watchlistSet]);

  const visibleArchiveItems = useMemo(
    () => filteredArchive.slice(0, visibleArchive),
    [filteredArchive, visibleArchive],
  );

  const monthGrid = useMemo(() => buildMonthGrid(month), [month]);
  const todayStr = new Date().toISOString().slice(0, 10);

  const icsUrl = useMemo(() => {
    const base = `${window.location.origin}/api/v1/calendar/feed.ics`;
    if (watchlistSymbols.length > 0) {
      return `${base}?symbols=${encodeURIComponent(watchlistSymbols.join(","))}`;
    }
    return base;
  }, [watchlistSymbols]);

  const handleCopyIcs = async () => {
    try {
      await navigator.clipboard.writeText(icsUrl);
      setCopiedIcs(true);
      setTimeout(() => setCopiedIcs(false), 2000);
    } catch {
      window.open(icsUrl, "_blank");
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <CalendarIcon className="h-5 w-5 text-sky-500" />
            <h1 className="text-2xl font-bold tracking-tight">日历与归档</h1>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            财报月历（自选股置顶标亮）· 未来 7 天焦点榜 · 历史财报后涨跌与背离归档 · .ics 日历订阅
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {calQuery.data?.last_synced_at && (
            <span className="text-xs text-muted-foreground">
              同步于 {formatTimestampInTz(calQuery.data.last_synced_at, timezone)}
            </span>
          )}
          <button
            type="button"
            onClick={handleCopyIcs}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground shadow-sm transition hover:bg-muted"
            title={icsUrl}
          >
            {copiedIcs ? (
              <Check className="h-3.5 w-3.5 text-emerald-500" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
            {copiedIcs ? "已复制 .ics 订阅链接" : "复制自选 .ics 订阅"}
          </button>
          <a
            href="/api/v1/calendar/feed.ics"
            download="carlin-earnings.ics"
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground shadow-sm transition hover:bg-muted"
          >
            <Download className="h-3.5 w-3.5" />
            导出全池 .ics
          </a>
          <button
            type="button"
            onClick={() => syncMutation.mutate()}
            disabled={syncMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground shadow-sm transition hover:bg-muted disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncMutation.isPending ? "animate-spin" : ""}`} />
            {syncMutation.isPending ? "同步中..." : "同步排期与归档"}
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="inline-flex rounded-xl border border-border bg-muted/40 p-1">
        <button
          type="button"
          onClick={() => setActiveTab("month")}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-1.5 text-sm font-medium transition ${
            activeTab === "month"
              ? "bg-card text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <CalendarIcon className="h-4 w-4" />
          财报月历与 7 日焦点
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs tabular-nums">
            {calQuery.data?.events.length ?? 0}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("archive")}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-1.5 text-sm font-medium transition ${
            activeTab === "archive"
              ? "bg-card text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <Sparkles className="h-4 w-4" />
          财报背离历史归档
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs tabular-nums">
            {archiveItems.length}
          </span>
        </button>
      </div>

      {activeTab === "month" ? (
        <div className="space-y-6">
          {/* 未来 7 天焦点榜 */}
          <section className="rounded-xl border border-border bg-card p-5 shadow-sm">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold">未来 7 天财报焦点</h2>
                <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-500">
                  {upcoming7dSorted.length} 家
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => setScopeFilter("all")}
                  className={`rounded-md px-2.5 py-1 font-medium transition ${
                    scopeFilter === "all"
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground hover:text-foreground"
                  }`}
                >
                  含全市场大盘
                </button>
                <button
                  type="button"
                  onClick={() => setScopeFilter("universe")}
                  className={`rounded-md px-2.5 py-1 font-medium transition ${
                    scopeFilter === "universe"
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground hover:text-foreground"
                  }`}
                >
                  仅池内与自选
                </button>
              </div>
            </div>

            {upcoming7dSorted.length === 0 ? (
              <div className="py-4 text-xs text-muted-foreground">
                未来 7 天内暂无已排期标的（可点击右上角「同步排期与归档」拉取最新日程）。
              </div>
            ) : (
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                {upcoming7dSorted.slice(0, 12).map((ev) => {
                  const isWatch = watchlistSet.has(ev.symbol);
                  return (
                    <Link
                      key={`${ev.symbol}-${ev.report_date}`}
                      to={`/stock/${ev.symbol}`}
                      className={`rounded-lg border p-3 transition hover:border-primary ${
                        isWatch
                          ? "border-amber-500/40 bg-amber-500/[0.06]"
                          : "border-border bg-muted/20"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 font-mono text-sm font-semibold">
                          {isWatch && (
                            <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                          )}
                          <span>{ev.symbol}</span>
                        </div>
                        <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]">
                          {ev.days_until === 0 ? "今日" : `${ev.days_until} 天后`}
                        </span>
                      </div>
                      <div className="mt-1 truncate text-xs text-muted-foreground">
                        {ev.name} · {ev.sector_cn}
                      </div>
                      <div className="mt-2 flex items-center justify-between text-[11px] font-mono text-muted-foreground">
                        <span>
                          {ev.report_date}
                          {ev.report_time === "pre"
                            ? " · 盘前"
                            : ev.report_time === "post"
                              ? " · 盘后"
                              : ""}
                        </span>
                        {ev.eps_forecast ? (
                          <span>预期 {ev.eps_forecast}</span>
                        ) : ev.change_pct !== null && ev.change_pct !== undefined ? (
                          <span
                            className={ev.change_pct >= 0 ? "text-emerald-500" : "text-rose-500"}
                          >
                            {formatSignedPct(ev.change_pct)}
                          </span>
                        ) : null}
                      </div>
                    </Link>
                  );
                })}
              </div>
            )}
          </section>

          {/* 月历网格 */}
          <section className="rounded-xl border border-border bg-card p-5 shadow-sm">
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setMonth((m) => shiftMonth(m, -1))}
                  className="rounded-lg border border-border p-1.5 hover:bg-muted"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="min-w-[92px] text-center font-mono text-sm font-semibold">
                  {month}
                </span>
                <button
                  type="button"
                  onClick={() => setMonth((m) => shiftMonth(m, 1))}
                  className="rounded-lg border border-border p-1.5 hover:bg-muted"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setMonth(getCurrentMonth())}
                  className="ml-2 rounded-lg border border-border px-2.5 py-1 text-xs hover:bg-muted"
                >
                  本月
                </button>
              </div>
              <div className="flex items-center gap-3 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1">
                  <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
                  我的自选
                </span>
              </div>
            </div>

            <div className="grid grid-cols-7 gap-1.5 text-center text-xs font-medium text-muted-foreground pb-2">
              {["周一", "周二", "周三", "周四", "周五", "周六", "周日"].map((d) => (
                <div key={d}>{d}</div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-1.5">
              {monthGrid.map((cell) => {
                if (!cell.inMonth) {
                  return (
                    <div
                      key={cell.dateStr}
                      className="min-h-[92px] rounded-lg border border-border/30 bg-muted/10"
                    />
                  );
                }
                const dayEvents = eventsByDate.get(cell.dateStr) ?? [];
                const isToday = cell.dateStr === todayStr;
                return (
                  <div
                    key={cell.dateStr}
                    className={`min-h-[96px] rounded-lg border p-1.5 text-xs ${
                      isToday
                        ? "border-primary bg-primary/[0.04]"
                        : "border-border bg-background/60"
                    }`}
                  >
                    <div className="mb-1 flex items-center justify-between">
                      <span
                        className={`font-mono text-[11px] font-semibold ${
                          isToday ? "text-primary" : "text-muted-foreground"
                        }`}
                      >
                        {cell.day}
                      </span>
                      {dayEvents.length > 0 && (
                        <span className="text-[10px] text-muted-foreground">
                          {dayEvents.length}
                        </span>
                      )}
                    </div>
                    <div className="space-y-1">
                      {dayEvents.slice(0, 4).map((ev) => {
                        const isWatch = watchlistSet.has(ev.symbol);
                        return (
                          <Link
                            key={ev.symbol}
                            to={`/stock/${ev.symbol}`}
                            className={`flex items-center justify-between rounded px-1.5 py-0.5 font-mono text-[11px] transition hover:opacity-80 ${
                              isWatch
                                ? "bg-amber-500/20 font-semibold text-amber-600 dark:text-amber-300"
                                : "bg-muted text-foreground"
                            }`}
                            title={`${ev.name} (${ev.sector_cn})`}
                          >
                            <span className="truncate">{ev.symbol}</span>
                            {isWatch && (
                              <Star className="h-2.5 w-2.5 shrink-0 fill-amber-400 text-amber-400" />
                            )}
                          </Link>
                        );
                      })}
                      {dayEvents.length > 4 && (
                        <div className="px-1 text-[10px] text-muted-foreground">
                          +{dayEvents.length - 4} 更多
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Archive Filters */}
          <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-border bg-card p-3 shadow-sm">
            {(
              [
                ["all", "全部归档"],
                ["watchlist", "仅自选"],
                ["beat_drop", "超预期反跌 (利好出尽)"],
                ["miss_rally", "不及预期反涨 (利空出尽)"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setArchiveFilter(k);
                  setVisibleArchive(20);
                }}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  archiveFilter === k
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="rounded-xl border border-border bg-card shadow-sm overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border text-muted-foreground">
                  <th className="px-4 py-3 text-left font-medium">财报日期</th>
                  <th className="px-4 py-3 text-left font-medium">标的</th>
                  <th className="px-4 py-3 text-right font-medium">预期 EPS</th>
                  <th className="px-4 py-3 text-right font-medium">实际 EPS</th>
                  <th className="px-4 py-3 text-right font-medium">超预期</th>
                  <th className="px-4 py-3 text-right font-medium">次日涨跌</th>
                  <th className="px-4 py-3 text-right font-medium">背离判定</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {visibleArchiveItems.map((row) => {
                  const isWatch = watchlistSet.has(row.symbol);
                  const divMeta =
                    row.divergence === "beat_drop"
                      ? { label: "超预期反跌", cls: "bg-rose-500/15 text-rose-500" }
                      : row.divergence === "miss_rally"
                        ? { label: "不及预期反涨", cls: "bg-emerald-500/15 text-emerald-500" }
                        : row.divergence === "aligned"
                          ? { label: "基本同向", cls: "bg-muted text-muted-foreground" }
                          : { label: "—", cls: "bg-muted text-muted-foreground" };
                  return (
                    <tr key={`${row.symbol}-${row.report_date}`} className="hover:bg-muted/40">
                      <td className="px-4 py-2.5 font-mono">{row.report_date}</td>
                      <td className="px-4 py-2.5">
                        <Link
                          to={`/stock/${row.symbol}`}
                          className="inline-flex items-center gap-1.5 font-mono font-semibold hover:text-primary"
                        >
                          {isWatch && <Star className="h-3 w-3 fill-amber-400 text-amber-400" />}
                          <span>{row.symbol}</span>
                        </Link>
                        <div className="text-[11px] text-muted-foreground">
                          {row.name} · {row.sector_cn}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono">
                        {row.eps_estimate !== null && row.eps_estimate !== undefined
                          ? `$${row.eps_estimate.toFixed(2)}`
                          : "—"}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono font-medium">
                        {row.eps_actual !== null && row.eps_actual !== undefined
                          ? `$${row.eps_actual.toFixed(2)}`
                          : "—"}
                      </td>
                      <td
                        className={`px-4 py-2.5 text-right font-mono ${
                          row.surprise_pct !== null && row.surprise_pct !== undefined
                            ? row.surprise_pct >= 0
                              ? "text-emerald-500"
                              : "text-rose-500"
                            : "text-muted-foreground"
                        }`}
                      >
                        {row.surprise_pct !== null && row.surprise_pct !== undefined
                          ? formatSignedPct(row.surprise_pct)
                          : "—"}
                      </td>
                      <td
                        className={`px-4 py-2.5 text-right font-mono font-medium ${
                          row.post_change_pct !== null && row.post_change_pct !== undefined
                            ? row.post_change_pct >= 0
                              ? "text-emerald-500"
                              : "text-rose-500"
                            : "text-muted-foreground"
                        }`}
                      >
                        {row.post_change_pct !== null && row.post_change_pct !== undefined
                          ? formatSignedPct(row.post_change_pct)
                          : "—"}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <span
                          className={`inline-block rounded px-2 py-0.5 text-[11px] font-medium ${divMeta.cls}`}
                        >
                          {divMeta.label}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {visibleArchiveItems.length === 0 && (
              <div className="py-10 text-center text-xs text-muted-foreground">
                当前筛选条件下暂无历史财报归档记录。
              </div>
            )}
          </div>

          <InfiniteScrollSentinel
            visibleCount={visibleArchiveItems.length}
            totalCount={filteredArchive.length}
            step={20}
            onLoadMore={() => setVisibleArchive((n) => n + 20)}
          />
        </div>
      )}

      {/* FRED 宏观指标完整参考 */}
      {(calQuery.data?.macro.length ?? 0) > 0 && (
        <section className="rounded-xl border border-border bg-card p-5 shadow-sm">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold">美国核心宏观指标参考（FRED）</h2>
            <span className="text-xs text-muted-foreground">最新公布期次与变动</span>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {calQuery.data?.macro.map((m) => (
              <div key={m.series_id} className="rounded-lg border border-border bg-muted/20 p-3">
                <div className="truncate text-[11px] text-muted-foreground">{m.label_cn}</div>
                <div className="mt-1 font-mono text-base font-semibold">{m.display_value}</div>
                <div className="mt-1 flex justify-between font-mono text-[10px] text-muted-foreground">
                  <span>{m.obs_date}</span>
                  <span>{m.delta_display}</span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
