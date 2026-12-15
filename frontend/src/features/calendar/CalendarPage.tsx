import {
  AgendaCalendarView,
  DayDetailModal,
  MonthCalendarView,
  WeekCalendarView,
} from "@/features/calendar/CalendarViews";
import { EventDetailModal } from "@/features/calendar/EventDetailModal";
import { useCalendarEarnings, useSyncCalendarEarnings } from "@/features/calendar/api";
import {
  type CalendarViewMode,
  type DaySummary,
  type EventKind,
  type UnifiedCalendarItem,
  buildUnifiedItems,
} from "@/features/calendar/types";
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
  Star,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";

type ArchiveFilter = "all" | "watchlist" | "beat_drop" | "miss_rally";

function getCurrentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function getMondayOfWeek(d: Date): Date {
  const copy = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const day = copy.getDay();
  const diff = (day + 6) % 7;
  copy.setDate(copy.getDate() - diff);
  return copy;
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
  const startOffset = (first.getDay() + 6) % 7;

  const cells: { dateStr: string; day: number; inMonth: boolean }[] = [];
  for (let i = 0; i < startOffset; i += 1) {
    cells.push({ dateStr: `pad-start-${i}`, day: 0, inMonth: false });
  }
  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push({ dateStr: `${ym}-${String(day).padStart(2, "0")}`, day, inMonth: true });
  }
  while (cells.length % 7 !== 0) {
    cells.push({ dateStr: `pad-end-${cells.length}`, day: 0, inMonth: false });
  }
  return cells;
}

function formatWeekDays(monday: Date): { dateStr: string; label: string }[] {
  const names = ["周一", "周二", "三", "四", "五", "周末"];
  const labels = ["周一", "周二", "周三", "周四", "周五", "周六"];
  void names;
  return Array.from({ length: 6 }, (_, i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    return { dateStr: iso, label: `${labels[i]} ${d.getMonth() + 1}/${d.getDate()}` };
  });
}

export function CalendarPage() {
  const [month, setMonth] = useState(getCurrentMonth);
  const [weekStart, setWeekStart] = useState(() => getMondayOfWeek(new Date()));
  const [viewMode, setViewMode] = useState<CalendarViewMode>("month");
  const [onlyWatchlist, setOnlyWatchlist] = useState(false);
  const [onlyUniverse, setOnlyUniverse] = useState(false);
  const [showSignals, setShowSignals] = useState(true);
  const [enabledKinds, setEnabledKinds] = useState<Record<EventKind, boolean>>({
    earnings: true,
    macro: true,
    sec_8k: true,
  });
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<UnifiedCalendarItem | null>(null);
  const [archiveFilter, setArchiveFilter] = useState<ArchiveFilter>("all");
  const [visibleArchive, setVisibleArchive] = useState(20);
  const [copiedIcs, setCopiedIcs] = useState(false);

  const timezone = usePreferencesStore((s) => s.timezone);
  const watchlistSymbols = useWatchlistStore((s) => s.symbols);
  const watchlistSet = useMemo(
    () => new Set(watchlistSymbols.map((s) => s.toUpperCase())),
    [watchlistSymbols],
  );

  const queryMonth =
    viewMode === "week"
      ? `${weekStart.getFullYear()}-${String(weekStart.getMonth() + 1).padStart(2, "0")}`
      : month;

  const calQuery = useCalendarEarnings(queryMonth);
  const syncMutation = useSyncCalendarEarnings();

  const unifiedItems = useMemo(
    () =>
      buildUnifiedItems(
        calQuery.data?.events ?? [],
        calQuery.data?.macro_events ?? [],
        calQuery.data?.company_events ?? [],
        watchlistSet,
        enabledKinds,
        onlyWatchlist,
        onlyUniverse,
      ),
    [
      calQuery.data?.events,
      calQuery.data?.macro_events,
      calQuery.data?.company_events,
      watchlistSet,
      enabledKinds,
      onlyWatchlist,
      onlyUniverse,
    ],
  );

  const dayMap = useMemo(() => {
    const map = new Map<string, DaySummary>();
    const ensure = (d: string): DaySummary => {
      let s = map.get(d);
      if (!s) {
        s = { items: [], notices: [] };
        map.set(d, s);
      }
      return s;
    };
    for (const item of unifiedItems) {
      ensure(item.reportDate).items.push(item);
    }
    for (const sig of calQuery.data?.daily_signals ?? []) {
      ensure(sig.report_date).signals = sig;
    }
    for (const notice of calQuery.data?.market_notices ?? []) {
      ensure(notice.report_date).notices.push(notice);
    }
    return map;
  }, [unifiedItems, calQuery.data?.daily_signals, calQuery.data?.market_notices]);

  const monthGrid = useMemo(() => buildMonthGrid(month), [month]);
  const weekDays = useMemo(() => formatWeekDays(weekStart), [weekStart]);
  const todayStr = new Date().toISOString().slice(0, 10);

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

  const toggleKind = (kind: EventKind) => {
    setEnabledKinds((prev) => ({ ...prev, [kind]: !prev[kind] }));
  };

  const counts = useMemo(() => {
    const earningsCount = calQuery.data?.events.length ?? 0;
    const macroCount = calQuery.data?.macro_events.length ?? 0;
    const secCount = calQuery.data?.company_events.length ?? 0;
    const sigCount = (calQuery.data?.daily_signals ?? []).reduce((acc, s) => acc + s.count, 0);
    return {
      total: earningsCount + macroCount + secCount,
      earnings: earningsCount,
      macro: macroCount,
      sec_8k: secCount,
      signals: sigCount,
    };
  }, [calQuery.data]);

  return (
    <div className="space-y-5">
      {/* Top Bar: Month/Week Navigation + View Switcher + Subscribe */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <CalendarIcon className="h-5 w-5 text-sky-500" />
              <h1 className="font-mono text-2xl font-bold tracking-tight">
                {viewMode === "week"
                  ? `${weekDays[0]?.dateStr ?? ""} ~ ${weekDays[5]?.dateStr ?? ""}`
                  : month}
              </h1>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  if (viewMode === "week") {
                    const d = new Date(weekStart);
                    d.setDate(d.getDate() - 7);
                    setWeekStart(d);
                  } else {
                    setMonth((m) => shiftMonth(m, -1));
                  }
                }}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5 hover:bg-[var(--bg-hover)]"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (viewMode === "week") {
                    const d = new Date(weekStart);
                    d.setDate(d.getDate() + 7);
                    setWeekStart(d);
                  } else {
                    setMonth((m) => shiftMonth(m, 1));
                  }
                }}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5 hover:bg-[var(--bg-hover)]"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setMonth(getCurrentMonth());
                  setWeekStart(getMondayOfWeek(new Date()));
                }}
                className="ml-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium hover:bg-[var(--bg-hover)]"
              >
                今天
              </button>
            </div>
          </div>

          <p className="mt-1 text-xs text-[var(--text-muted)]">
            共 {counts.total} 事件 · {counts.earnings} 财报 · {counts.macro} 宏观 · {counts.sec_8k}{" "}
            8-K · {counts.signals} 筹码异动
            {calQuery.data?.last_synced_at &&
              ` · 同步于 ${formatTimestampInTz(calQuery.data.last_synced_at, timezone)}`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 p-1 text-xs">
            {(
              [
                ["month", "月视图"],
                ["week", "周视图"],
                ["agenda", "议程"],
                ["archive", "背离归档"],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                onClick={() => setViewMode(mode)}
                className={`rounded-lg px-3 py-1.5 font-medium transition ${
                  viewMode === mode
                    ? "bg-[var(--bg-surface)] text-[var(--text-sky-500)] shadow-sm"
                    : "text-[var(--text-muted)] hover:text-[var(--text-sky-500)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleCopyIcs}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--bg-hover)]"
            title={icsUrl}
          >
            {copiedIcs ? (
              <Check className="h-3.5 w-3.5 text-emerald-500" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
            {copiedIcs ? "已复制 .ics" : "订阅自选 .ics"}
          </button>

          <a
            href="/api/v1/calendar/feed.ics"
            download="carlin-earnings.ics"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium hover:bg-[var(--bg-hover)]"
            title="导出全池 .ics"
          >
            <Download className="h-3.5 w-3.5" />
          </a>

          <button
            type="button"
            onClick={() => syncMutation.mutate()}
            disabled={syncMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--bg-hover)] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncMutation.isPending ? "animate-spin" : ""}`} />
            {syncMutation.isPending ? "同步中..." : "同步"}
          </button>
        </div>
      </div>

      {/* Filter Bar (HuliCalendar style) */}
      {viewMode !== "archive" && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 shadow-sm text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 p-0.5">
              <button
                type="button"
                onClick={() => setOnlyWatchlist(false)}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  !onlyWatchlist
                    ? "bg-[var(--bg-surface)] text-[var(--text-sky-500)] shadow-sm"
                    : "text-[var(--text-muted)]"
                }`}
              >
                全部标的
              </button>
              <button
                type="button"
                onClick={() => setOnlyWatchlist(true)}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  onlyWatchlist
                    ? "bg-[var(--bg-surface)] text-[var(--text-sky-500)] shadow-sm"
                    : "text-[var(--text-muted)]"
                }`}
              >
                仅自选 ({watchlistSymbols.length})
              </button>
            </div>

            {(
              [
                ["earnings", "财报", counts.earnings],
                ["macro", "宏观", counts.macro],
                ["sec_8k", "8-K 公告", counts.sec_8k],
              ] as const
            ).map(([kind, label, cnt]) => {
              const active = enabledKinds[kind];
              return (
                <button
                  key={kind}
                  type="button"
                  onClick={() => toggleKind(kind)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-medium transition ${
                    active
                      ? "border-sky-500/40 bg-sky-500/10 text-sky-500"
                      : "border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 text-[var(--text-muted)]"
                  }`}
                >
                  <span>{active ? "✓" : "○"}</span>
                  <span>{label}</span>
                  <span className="font-mono opacity-75">{cnt}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setOnlyUniverse((v) => !v)}
              className={`rounded-lg border px-2.5 py-1 font-medium transition ${
                onlyUniverse
                  ? "border-sky-500/40 bg-sky-500/10 text-sky-500"
                  : "border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 text-[var(--text-muted)]"
              }`}
            >
              {onlyUniverse ? "仅池内 582 股" : "含全市场大盘 ≥$1B"}
            </button>
            <button
              type="button"
              onClick={() => setShowSignals((v) => !v)}
              className={`rounded-lg border px-2.5 py-1 font-medium transition ${
                showSignals
                  ? "border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400"
                  : "border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 text-[var(--text-muted)]"
              }`}
            >
              Signals {showSignals ? "开" : "关"}
            </button>
          </div>
        </div>
      )}

      {/* Active View */}
      {viewMode === "month" && (
        <MonthCalendarView
          monthGrid={monthGrid}
          todayStr={todayStr}
          dayMap={dayMap}
          showSignals={showSignals}
          onSelectDay={setSelectedDay}
          onSelectEvent={setSelectedEvent}
        />
      )}

      {viewMode === "week" && (
        <WeekCalendarView
          weekDays={weekDays}
          dayMap={dayMap}
          showSignals={showSignals}
          onSelectDay={setSelectedDay}
          onSelectEvent={setSelectedEvent}
        />
      )}

      {viewMode === "agenda" && (
        <AgendaCalendarView
          month={month}
          monthGrid={monthGrid}
          todayStr={todayStr}
          dayMap={dayMap}
          showSignals={showSignals}
          onSelectDay={setSelectedDay}
          onSelectEvent={setSelectedEvent}
        />
      )}

      {viewMode === "archive" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 shadow-sm">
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
                    ? "bg-sky-500 text-white shadow-sm"
                    : "bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-sky-500)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="overflow-x-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-sm">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                  <th className="px-4 py-3 text-left font-medium">财报日期</th>
                  <th className="px-4 py-3 text-left font-medium">标的</th>
                  <th className="px-4 py-3 text-right font-medium">预期 EPS</th>
                  <th className="px-4 py-3 text-right font-medium">实际 EPS</th>
                  <th className="px-4 py-3 text-right font-medium">超预期</th>
                  <th className="px-4 py-3 text-right font-medium">次日涨跌</th>
                  <th className="px-4 py-3 text-right font-medium">背离判定</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {visibleArchiveItems.map((row) => {
                  const isWatch = watchlistSet.has(row.symbol);
                  const divMeta =
                    row.divergence === "beat_drop"
                      ? { label: "超预期反跌", cls: "bg-[var(--down-bg)] text-[var(--down)]" }
                      : row.divergence === "miss_rally"
                        ? { label: "不及预期反涨", cls: "bg-[var(--up-bg)] text-[var(--up)]" }
                        : row.divergence === "aligned"
                          ? {
                              label: "基本同向",
                              cls: "bg-[var(--bg-elevated)] text-[var(--text-muted)]",
                            }
                          : { label: "—", cls: "bg-[var(--bg-elevated)] text-[var(--text-muted)]" };
                  return (
                    <tr
                      key={`${row.symbol}-${row.report_date}`}
                      className="hover:bg-[var(--bg-elevated)]/70"
                    >
                      <td className="px-4 py-2.5 font-mono">{row.report_date}</td>
                      <td className="px-4 py-2.5">
                        <Link
                          to={`/stock/${row.symbol}`}
                          className="inline-flex items-center gap-1.5 font-mono font-semibold hover:text-sky-500"
                        >
                          {isWatch && <Star className="h-3 w-3 fill-amber-400 text-amber-400" />}
                          <span>{row.symbol}</span>
                        </Link>
                        <div className="text-[11px] text-[var(--text-muted)]">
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
                              ? "text-[var(--up)]"
                              : "text-[var(--down)]"
                            : "text-[var(--text-muted)]"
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
                              ? "text-[var(--up)]"
                              : "text-[var(--down)]"
                            : "text-[var(--text-muted)]"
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
          </div>

          <InfiniteScrollSentinel
            visibleCount={visibleArchiveItems.length}
            totalCount={filteredArchive.length}
            step={20}
            onLoadMore={() => setVisibleArchive((n) => n + 20)}
          />
        </div>
      )}

      {selectedDay && (
        <DayDetailModal
          dateStr={selectedDay}
          summary={dayMap.get(selectedDay)}
          onClose={() => setSelectedDay(null)}
          onSelectEvent={(ev) => {
            setSelectedDay(null);
            setSelectedEvent(ev);
          }}
        />
      )}

      {selectedEvent && (
        <EventDetailModal
          item={selectedEvent}
          archive={archiveItems}
          onClose={() => setSelectedEvent(null)}
        />
      )}
    </div>
  );
}
