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
import { useUrlParam } from "@/shared/lib/urlState";
import { usePreferencesStore } from "@/shared/stores/preferences";
import { useWatchlistStore } from "@/shared/stores/watchlist";
import { Badge, Button, FilterPill, SegmentedTabs, Skeleton, SurfaceCard } from "@/shared/ui";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  RefreshCw,
  Star,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";

type ScopeMode = "all" | "universe" | "watchlist";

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
  const labels = ["周一", "周二", "周三", "周四", "周五", "周六"];
  return Array.from({ length: 6 }, (_, i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    return { dateStr: iso, label: `${labels[i]} ${d.getMonth() + 1}/${d.getDate()}` };
  });
}

export function CalendarPage() {
  const defaultMonth = useMemo(() => getCurrentMonth(), []);
  const [month, setMonth] = useUrlParam<string>("month", defaultMonth);
  const [weekStart, setWeekStart] = useState(() => getMondayOfWeek(new Date()));
  const defaultCalendarView: CalendarViewMode =
    typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches
      ? "agenda"
      : "month";
  const [viewMode, setViewMode] = useUrlParam<CalendarViewMode>("view", defaultCalendarView, [
    "month",
    "week",
    "agenda",
    "archive",
  ]);
  const [scope, setScope] = useUrlParam<ScopeMode>("scope", "all", [
    "all",
    "universe",
    "watchlist",
  ]);
  const onlyWatchlist = scope === "watchlist";
  const onlyUniverse = scope === "universe";
  const [showSignals, setShowSignals] = useState(true);
  const [enabledKinds, setEnabledKinds] = useState<Record<EventKind, boolean>>({
    earnings: true,
    macro: true,
    sec_8k: true,
  });
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<UnifiedCalendarItem | null>(null);

  useEffect(() => {
    if (!selectedDay && !selectedEvent) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSelectedDay(null);
        setSelectedEvent(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedDay, selectedEvent]);
  const [archiveFilter, setArchiveFilter] = useUrlParam<
    "all" | "watchlist" | "beat_drop" | "miss_rally"
  >("arch", "all", ["all", "watchlist", "beat_drop", "miss_rally"]);
  const [visibleArchive, setVisibleArchive] = useState(20);
  const [icsMenuOpen, setIcsMenuOpen] = useState(false);
  const [copiedIcsKey, setCopiedIcsKey] = useState<string | null>(null);
  const icsMenuRef = useRef<HTMLDivElement>(null);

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

  const scopedItems = useMemo(
    () =>
      buildUnifiedItems(
        calQuery.data?.events ?? [],
        calQuery.data?.macro_events ?? [],
        calQuery.data?.company_events ?? [],
        watchlistSet,
        { earnings: true, macro: true, sec_8k: true },
        onlyWatchlist,
        onlyUniverse,
      ),
    [
      calQuery.data?.events,
      calQuery.data?.macro_events,
      calQuery.data?.company_events,
      watchlistSet,
      onlyWatchlist,
      onlyUniverse,
    ],
  );

  const unifiedItems = useMemo(
    () => scopedItems.filter((it) => enabledKinds[it.kind]),
    [scopedItems, enabledKinds],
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
      if (onlyWatchlist) {
        const matched = sig.top_symbols.filter((s) => watchlistSet.has(s.toUpperCase()));
        if (matched.length === 0) continue;
        ensure(sig.report_date).signals = { ...sig, top_symbols: matched };
      } else {
        ensure(sig.report_date).signals = sig;
      }
    }
    for (const notice of calQuery.data?.market_notices ?? []) {
      ensure(notice.report_date).notices.push(notice);
    }
    return map;
  }, [
    unifiedItems,
    calQuery.data?.daily_signals,
    calQuery.data?.market_notices,
    onlyWatchlist,
    watchlistSet,
  ]);

  const monthGrid = useMemo(() => buildMonthGrid(month), [month]);
  const weekDays = useMemo(() => formatWeekDays(weekStart), [weekStart]);
  const todayStr = useMemo(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  }, []);
  const [todayPulse, setTodayPulse] = useState(0);

  // Sticky toolbar offset = app header height + sticky toolbar block height + gap,
  // shared with the agenda view so today's section anchors right below the sticky bar.
  const stickyRef = useRef<HTMLDivElement>(null);
  const [stickyOffset, setStickyOffset] = useState(160);
  useEffect(() => {
    const el = stickyRef.current;
    if (!el) return;
    const update = () => {
      const header = document.querySelector("header");
      const headerH = header instanceof HTMLElement ? header.offsetHeight : 56;
      // The toolbar block is only sticky on lg+; ask the computed style instead of
      // duplicating the Tailwind breakpoint in JS (mobile emulation can disagree).
      const isSticky = window.getComputedStyle(el).position === "sticky";
      const stickyH = isSticky ? el.offsetHeight : 0;
      const next = Math.round(headerH + stickyH + 12);
      setStickyOffset((prev) => (prev === next ? prev : next));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    const header = document.querySelector("header");
    if (header) ro.observe(header);
    window.addEventListener("resize", update);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", update);
    };
  }, []);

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

  // Export follows the current UI filters; the subscribe link uses fixed defaults:
  // tracked universe (追踪池) earnings + macro only — no 8-K, no insider signals.
  const icsUrl = useMemo(() => {
    const params = new URLSearchParams();
    if (onlyWatchlist && watchlistSymbols.length > 0) {
      params.set("symbols", watchlistSymbols.join(","));
    } else if (onlyUniverse) {
      params.set("scope", "universe");
    }
    params.set("include_earnings", String(enabledKinds.earnings));
    params.set("include_macro", String(enabledKinds.macro));
    params.set("include_8k", String(enabledKinds.sec_8k));
    return `${window.location.origin}/api/v1/calendar/feed.ics?${params.toString()}`;
  }, [onlyWatchlist, onlyUniverse, watchlistSymbols, enabledKinds]);

  // iOS Calendar colors by calendar (not per event), so earnings and macro are offered
  // as two dedicated feeds: subscribing to each yields two calendars with distinct colors.
  const subscriptionOptions = useMemo(() => {
    const build = (earnings: boolean, macro: boolean) => {
      const params = new URLSearchParams();
      params.set("scope", "universe");
      params.set("include_earnings", String(earnings));
      params.set("include_macro", String(macro));
      params.set("include_8k", "false");
      return `${window.location.origin}/api/v1/calendar/feed.ics?${params.toString()}`;
    };
    return [
      {
        key: "earnings",
        label: "财报日历",
        desc: "追踪池财报 · 蓝色",
        color: "#2563EB",
        https: build(true, false),
      },
      {
        key: "macro",
        label: "宏观数据",
        desc: "美国宏观指标与事件 · 橙色",
        color: "#F59E0B",
        https: build(false, true),
      },
      {
        key: "all",
        label: "合并为一个日历",
        desc: "财报 + 宏观 · 单色",
        color: "#3B82F6",
        https: build(true, true),
      },
    ];
  }, []);

  useEffect(() => {
    if (!icsMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!icsMenuRef.current?.contains(e.target as Node)) {
        setIcsMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIcsMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [icsMenuOpen]);

  const handleSubscribeIcs = (key: string, httpsUrl: string) => {
    void navigator.clipboard?.writeText(httpsUrl).catch(() => undefined);
    setCopiedIcsKey(key);
    setTimeout(() => setCopiedIcsKey((cur) => (cur === key ? null : cur)), 2000);
    setIcsMenuOpen(false);
  };

  const toggleKind = (kind: EventKind) => {
    setEnabledKinds((prev) => ({ ...prev, [kind]: !prev[kind] }));
  };

  const counts = useMemo(() => {
    let earningsCount = 0;
    let macroCount = 0;
    let secCount = 0;
    for (const item of scopedItems) {
      if (item.kind === "earnings") earningsCount += 1;
      else if (item.kind === "macro") macroCount += 1;
      else if (item.kind === "sec_8k") secCount += 1;
    }
    const sigCount = (calQuery.data?.daily_signals ?? []).reduce((acc, s) => {
      if (onlyWatchlist && !s.top_symbols.some((sym) => watchlistSet.has(sym.toUpperCase()))) {
        return acc;
      }
      return acc + s.count;
    }, 0);
    return {
      total: earningsCount + macroCount + secCount,
      earnings: earningsCount,
      macro: macroCount,
      sec_8k: secCount,
      signals: sigCount,
    };
  }, [scopedItems, calQuery.data?.daily_signals, onlyWatchlist, watchlistSet]);

  return (
    <div className="space-y-4">
      {/* Sticky controls: top toolbar + unified filter bar */}
      <div
        ref={stickyRef}
        data-cal-sticky
        className="space-y-3 lg:sticky lg:top-14 z-10 lg:-mx-6 lg:-mt-6 lg:px-6 lg:pt-6 lg:pb-2.5 lg:bg-[var(--bg-canvas)] lg: lg:border-b lg:border-[var(--border-subtle)]/70"
      >
        {/* Compact Top Toolbar (no duplicate h1) */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1">
              <Button
                size="sm"
                variant="secondary"
                aria-label="上一周期"
                className="px-1.5"
                onClick={() => {
                  if (viewMode === "week") {
                    const d = new Date(weekStart);
                    d.setDate(d.getDate() - 7);
                    setWeekStart(d);
                  } else {
                    setMonth((m) => shiftMonth(m, -1));
                  }
                }}
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </Button>
              <span className="min-w-[108px] text-center font-num text-sm font-semibold whitespace-nowrap">
                {viewMode === "week"
                  ? `${weekDays[0]?.dateStr.slice(5) ?? ""} ~ ${weekDays[5]?.dateStr.slice(5) ?? ""}`
                  : month}
              </span>
              <Button
                size="sm"
                variant="secondary"
                aria-label="下一周期"
                className="px-1.5"
                onClick={() => {
                  if (viewMode === "week") {
                    const d = new Date(weekStart);
                    d.setDate(d.getDate() + 7);
                    setWeekStart(d);
                  } else {
                    setMonth((m) => shiftMonth(m, 1));
                  }
                }}
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setMonth(getCurrentMonth());
                  setWeekStart(getMondayOfWeek(new Date()));
                  setTodayPulse((n) => n + 1);
                }}
              >
                今天
              </Button>
            </div>

            <span className="hidden font-num text-[11px] text-[var(--text-muted)] 2xl:inline whitespace-nowrap">
              共 {counts.total} 事件 · {counts.signals} 信号
              {calQuery.data?.last_synced_at &&
                ` · 同步于 ${formatTimestampInTz(calQuery.data.last_synced_at, timezone)}`}
            </span>
          </div>

          <div className="flex flex-wrap lg:flex-nowrap items-center gap-2 shrink-0">
            <div className="-mx-1 max-w-full overflow-x-auto px-1 no-scrollbar sm:mx-0 sm:px-0 sm:overflow-visible">
              <SegmentedTabs
                size="sm"
                value={viewMode}
                onChange={setViewMode}
                items={[
                  { key: "month", label: "月视图" },
                  { key: "week", label: "周视图" },
                  { key: "agenda", label: "议程" },
                  { key: "archive", label: "背离归档" },
                ]}
              />
            </div>

            <div className="relative" ref={icsMenuRef}>
              <button
                type="button"
                onClick={() => setIcsMenuOpen((v) => !v)}
                aria-expanded={icsMenuOpen}
                aria-haspopup="menu"
                title="订阅 .ics 到系统日历：iOS 建议分别订阅「财报」与「宏观」，即得蓝 / 橙两个日历"
                className="inline-flex h-7 items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] transition-colors"
              >
                {copiedIcsKey ? (
                  <Check className="h-3.5 w-3.5 text-[var(--status-ok)]" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span>{copiedIcsKey ? "已复制订阅链接" : "订阅 .ics"}</span>
                <ChevronDown
                  className={`h-3 w-3 text-[var(--text-muted)] transition-transform ${
                    icsMenuOpen ? "rotate-180" : ""
                  }`}
                />
              </button>
              {icsMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 top-full z-30 mt-1.5 w-64 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5 shadow-[var(--shadow-card)] space-y-0.5"
                >
                  {subscriptionOptions.map((opt) => (
                    <a
                      key={opt.key}
                      role="menuitem"
                      href={opt.https.replace(/^https?:\/\//, "webcal://")}
                      onClick={() => handleSubscribeIcs(opt.key, opt.https)}
                      className="flex items-start gap-2 rounded-[var(--radius-control)] px-2 py-2 hover:bg-[var(--bg-hover)] transition-colors"
                    >
                      <span
                        aria-hidden="true"
                        className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: opt.color }}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block text-xs font-medium text-[var(--text-primary)]">
                          {opt.label}
                        </span>
                        <span className="block text-[10px] text-[var(--text-muted)]">
                          {opt.desc}
                        </span>
                      </span>
                      {copiedIcsKey === opt.key && (
                        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--status-ok)]" />
                      )}
                    </a>
                  ))}
                  <p className="border-t border-[var(--border-subtle)] px-2 pt-1.5 pb-1 text-[10px] leading-relaxed text-[var(--text-muted)]">
                    iOS 日历按「日历」着色：分别订阅「财报日历」与「宏观数据」，即可得到蓝 /
                    橙两个独立日历（颜色也可在系统日历设置里再改）；点击选项会同时复制订阅链接。
                  </p>
                </div>
              )}
            </div>

            <a
              href={icsUrl}
              download="carlin-calendar.ics"
              className="inline-flex h-7 items-center justify-center rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
              title="按当前筛选条件导出 .ics"
            >
              <Download className="h-3.5 w-3.5" />
            </a>

            <Button
              size="sm"
              variant="secondary"
              onClick={() => syncMutation.mutate()}
              disabled={syncMutation.isPending}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${syncMutation.isPending ? "animate-spin" : ""}`}
              />
              {syncMutation.isPending ? "同步中..." : "同步"}
            </Button>
          </div>
        </div>

        {/* Unified Filter Bar */}
        {viewMode !== "archive" && (
          <SurfaceCard padding="sm" className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <SegmentedTabs
                size="sm"
                value={scope}
                onChange={setScope}
                items={[
                  { key: "all", label: "全部标的" },
                  { key: "universe", label: "追踪池" },
                  { key: "watchlist", label: "仅自选", count: watchlistSymbols.length },
                ]}
              />

              {(
                [
                  ["earnings", "财报", counts.earnings],
                  ["macro", "宏观", counts.macro],
                  ["sec_8k", "8-K 公告", counts.sec_8k],
                ] as const
              ).map(([kind, label, cnt]) => (
                <FilterPill
                  key={kind}
                  mode="multi"
                  label={label}
                  count={cnt}
                  active={enabledKinds[kind]}
                  onClick={() => toggleKind(kind)}
                />
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              <FilterPill
                mode="multi"
                label="内部人信号"
                count={counts.signals}
                active={showSignals}
                onClick={() => setShowSignals((v) => !v)}
              />
            </div>
          </SurfaceCard>
        )}
      </div>

      {/* Active View */}
      {calQuery.isLoading && !calQuery.data ? (
        <SurfaceCard padding="md" className="space-y-3" aria-busy="true">
          <div className="grid grid-cols-7 gap-2">
            {Array.from({ length: 7 }).map((_, i) => (
              <Skeleton key={`cal-h-${i.toString()}`} className="h-4 w-full" />
            ))}
          </div>
          <div className="grid grid-cols-7 gap-2">
            {Array.from({ length: 28 }).map((_, i) => (
              <Skeleton
                key={`cal-c-${i.toString()}`}
                className="h-24 w-full rounded-[var(--radius-control)]"
              />
            ))}
          </div>
        </SurfaceCard>
      ) : (
        <>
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
              focusTodaySignal={todayPulse}
              stickyOffset={stickyOffset}
              onSelectDay={setSelectedDay}
              onSelectEvent={setSelectedEvent}
            />
          )}

          {viewMode === "archive" && (
            <div className="space-y-4">
              <SurfaceCard padding="sm" className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    ["all", "全部归档"],
                    ["watchlist", "仅自选"],
                    ["beat_drop", "超预期反跌 (利好出尽)"],
                    ["miss_rally", "不及预期反涨 (利空出尽)"],
                  ] as const
                ).map(([k, label]) => (
                  <FilterPill
                    key={k}
                    label={label}
                    active={archiveFilter === k}
                    onClick={() => {
                      setArchiveFilter(k);
                      setVisibleArchive(20);
                    }}
                  />
                ))}
              </SurfaceCard>

              <SurfaceCard padding="none" className="overflow-x-auto">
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
                      return (
                        <tr
                          key={`${row.symbol}-${row.report_date}`}
                          className="hover:bg-[var(--bg-hover)]"
                        >
                          <td className="px-4 py-2.5 font-num">{row.report_date}</td>
                          <td className="px-4 py-2.5">
                            <Link
                              to={`/stock/${row.symbol}?tab=financials`}
                              className="inline-flex items-center gap-1.5 font-num font-semibold hover:text-[var(--accent-brand)]"
                            >
                              {isWatch && (
                                <Star className="h-3 w-3 fill-[var(--accent-warn)] text-[var(--accent-warn)]" />
                              )}
                              <span>{row.symbol}</span>
                            </Link>
                            <div className="text-[11px] text-[var(--text-muted)]">
                              {row.name} · {row.sector_cn}
                            </div>
                          </td>
                          <td className="px-4 py-2.5 text-right font-num">
                            {row.eps_estimate !== null && row.eps_estimate !== undefined
                              ? `${row.eps_estimate.toFixed(2)}`
                              : "—"}
                          </td>
                          <td className="px-4 py-2.5 text-right font-num font-medium">
                            {row.eps_actual !== null && row.eps_actual !== undefined
                              ? `${row.eps_actual.toFixed(2)}`
                              : "—"}
                          </td>
                          <td
                            className={`px-4 py-2.5 text-right font-num ${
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
                            className={`px-4 py-2.5 text-right font-num font-medium ${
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
                            {row.divergence === "beat_drop" ? (
                              <Badge tone="down">超预期反跌</Badge>
                            ) : row.divergence === "miss_rally" ? (
                              <Badge tone="up">不及预期反涨</Badge>
                            ) : (
                              <Badge tone="neutral">
                                {row.divergence === "aligned" ? "基本同向" : "—"}
                              </Badge>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </SurfaceCard>

              <InfiniteScrollSentinel
                visibleCount={visibleArchiveItems.length}
                totalCount={filteredArchive.length}
                step={20}
                onLoadMore={() => setVisibleArchive((n) => +n + 20)}
              />
            </div>
          )}
        </>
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
