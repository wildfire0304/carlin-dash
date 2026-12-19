import { type DaySummary, SESSION_META, type UnifiedCalendarItem } from "@/features/calendar/types";
import { formatSignedPct } from "@/shared/lib/format";
import { Badge, SurfaceCard } from "@/shared/ui";
import { Radio, Star, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";

function ImpactBars({ impact }: { impact: "high" | "medium" | "low" }) {
  const title = impact === "high" ? "高影响" : impact === "medium" ? "中等影响" : "低影响";
  return (
    <span className="inline-flex items-end gap-[1.5px]" title={title}>
      <span className="h-1.5 w-[2px] rounded-full bg-current opacity-85" />
      <span
        className={`h-2 w-[2px] rounded-full bg-current ${
          impact === "low" ? "opacity-25" : "opacity-85"
        }`}
      />
      <span
        className={`h-2.5 w-[2px] rounded-full bg-current ${
          impact === "high" ? "opacity-90" : "opacity-25"
        }`}
      />
    </span>
  );
}

export function EventCardCompact({
  item,
  onSelectEvent,
  compact = false,
}: {
  item: UnifiedCalendarItem;
  onSelectEvent: (item: UnifiedCalendarItem) => void;
  compact?: boolean;
}) {
  const cardCls =
    item.kind === "earnings"
      ? item.isWatchlist
        ? "bg-[var(--accent-warn-soft)] border border-[var(--accent-warn-border)] text-[var(--accent-warn)]"
        : "bg-[var(--accent-brand-soft)] border border-[var(--accent-brand-border)] text-[var(--accent-brand)]"
      : item.kind === "macro"
        ? "border border-dashed border-purple-500/35 bg-purple-500/[0.08] text-purple-700 dark:text-purple-300"
        : "border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)]";

  return (
    <button
      type="button"
      onClick={() => onSelectEvent(item)}
      title={item.subtitle}
      className={`block w-full rounded text-left leading-tight transition-opacity hover:opacity-85 cursor-pointer ${
        compact ? "px-1 py-0.5 text-[10px]" : "px-1.5 py-1 text-[11px]"
      } ${cardCls}`}
    >
      <div className="flex items-center justify-between gap-1">
        <span className="inline-flex items-center gap-1 truncate font-medium">
          {item.isWatchlist && (
            <Star className="h-2.5 w-2.5 shrink-0 fill-[var(--accent-warn)] text-[var(--accent-warn)]" />
          )}
          <span className="truncate">{item.title}</span>
        </span>
        <span
          className={`inline-flex shrink-0 items-center gap-1 opacity-80 ${compact ? "text-[9px]" : "text-[10px]"}`}
        >
          <span>{item.timeLabel}</span>
          <ImpactBars impact={item.impact} />
        </span>
      </div>
      {!compact && item.kind === "macro" && (item.actual || item.consensus) && (
        <div className="mt-0.5 truncate font-num text-[10px] opacity-80">
          {item.actual ? `实 ${item.actual}` : ""}
          {item.actual && item.consensus ? " / " : ""}
          {item.consensus ? `预 ${item.consensus}` : ""}
        </div>
      )}
      {!compact && item.kind === "earnings" && item.beatMiss && (
        <div className="mt-0.5 flex items-center justify-between font-num text-[10px]">
          <span>
            {item.beatMiss === "beat" ? "Beat" : item.beatMiss === "miss" ? "Miss" : "已报"}
          </span>
          {item.postChangePct !== null && item.postChangePct !== undefined && (
            <span>{formatSignedPct(item.postChangePct)}</span>
          )}
        </div>
      )}
    </button>
  );
}

export function MonthCalendarView({
  monthGrid,
  todayStr,
  dayMap,
  showSignals,
  onSelectDay,
  onSelectEvent,
}: {
  monthGrid: { dateStr: string; day: number; inMonth: boolean }[];
  todayStr: string;
  dayMap: Map<string, DaySummary>;
  showSignals: boolean;
  onSelectDay: (dateStr: string) => void;
  onSelectEvent: (item: UnifiedCalendarItem) => void;
}) {
  return (
    <SurfaceCard padding="none" className="overflow-x-auto">
      <div className="min-w-[700px] p-3">
        <div className="grid grid-cols-7 gap-1 pb-1.5 text-center text-[11px] font-medium text-[var(--text-muted)]">
          {["周一", "周二", "周三", "周四", "周五", "周六", "周日"].map((d) => (
            <div key={d}>{d}</div>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-1">
          {monthGrid.map((cell) => {
            if (!cell.inMonth) {
              return (
                <div
                  key={cell.dateStr}
                  className="min-h-[84px] rounded-[var(--radius-control)] border border-[var(--border-subtle)]/50 bg-[var(--bg-canvas)]"
                />
              );
            }

            const summary = dayMap.get(cell.dateStr);
            const items = summary?.items ?? [];
            const notices = summary?.notices ?? [];
            const signals = summary?.signals;
            const isToday = cell.dateStr === todayStr;
            const isHoliday = notices.some((n) => n.kind === "holiday");

            return (
              <div
                key={cell.dateStr}
                className={`flex min-h-[86px] min-w-0 overflow-hidden flex-col justify-between rounded-[var(--radius-control)] border p-1 text-[11px] ${
                  isToday
                    ? "border-[var(--accent-brand)] bg-[var(--accent-brand-soft)]/40"
                    : isHoliday
                      ? "border-[var(--status-danger)]/30 bg-[var(--status-danger-bg)]/40"
                      : "border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
                }`}
              >
                <div>
                  <div className="mb-0.5 flex items-center justify-between gap-1">
                    <button
                      type="button"
                      onClick={() => onSelectDay(cell.dateStr)}
                      className={`inline-flex h-4 min-w-[18px] items-center justify-center rounded px-1 font-num text-[10px] font-semibold hover:bg-[var(--bg-hover)] cursor-pointer ${
                        isToday
                          ? "bg-[var(--accent-brand)] text-[var(--accent-brand-ink)] font-bold"
                          : "text-[var(--text-muted)]"
                      }`}
                    >
                      {cell.day}
                    </button>
                    {items.length > 0 && (
                      <span className="font-num text-[9px] text-[var(--text-muted)]">
                        {items.length}
                      </span>
                    )}
                  </div>

                  {notices.map((n) => (
                    <div
                      key={n.label}
                      className={`mb-0.5 truncate rounded px-1 text-[9px] font-medium leading-4 ${
                        n.kind === "holiday"
                          ? "bg-[var(--status-danger-bg)] text-[var(--status-danger)]"
                          : n.kind === "early_close"
                            ? "bg-[var(--accent-warn-soft)] text-[var(--accent-warn)]"
                            : "bg-[var(--accent-secondary-soft)] text-[var(--accent-secondary)]"
                      }`}
                      title={n.label}
                    >
                      {n.label}
                    </div>
                  ))}

                  <div className="space-y-0.5">
                    {items.slice(0, 2).map((item) => (
                      <EventCardCompact
                        key={item.id}
                        item={item}
                        onSelectEvent={onSelectEvent}
                        compact
                      />
                    ))}
                  </div>
                </div>

                <div className="mt-0.5 space-y-0.5">
                  {items.length > 2 && (
                    <button
                      type="button"
                      onClick={() => onSelectDay(cell.dateStr)}
                      className="w-full rounded px-1 text-left text-[9px] font-medium leading-4 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      +{items.length - 2} 更多
                    </button>
                  )}
                  {showSignals && signals && signals.count > 0 && (
                    <button
                      type="button"
                      onClick={() => onSelectDay(cell.dateStr)}
                      className="flex w-full items-center gap-1 truncate rounded border border-dashed border-[var(--accent-warn-border)] bg-[var(--accent-warn-soft)] px-1 text-[9px] leading-4 text-[var(--accent-warn)] hover:opacity-85 cursor-pointer"
                    >
                      <Radio className="h-2.5 w-2.5 shrink-0" />
                      <span className="truncate">
                        {signals.count} 信号 · {signals.top_symbols.slice(0, 2).join(" · ")}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </SurfaceCard>
  );
}

export function WeekCalendarView({
  weekDays,
  dayMap,
  showSignals,
  onSelectDay,
  onSelectEvent,
}: {
  weekDays: { dateStr: string; label: string }[];
  dayMap: Map<string, DaySummary>;
  showSignals: boolean;
  onSelectDay: (dateStr: string) => void;
  onSelectEvent: (item: UnifiedCalendarItem) => void;
}) {
  return (
    <SurfaceCard className="overflow-x-auto">
      <div className="min-w-[820px] space-y-4">
        <div className="grid grid-cols-6 gap-2 border-b border-[var(--border-subtle)] pb-2 text-xs font-semibold">
          {weekDays.map((d) => {
            const summary = dayMap.get(d.dateStr);
            return (
              <button
                key={d.dateStr}
                type="button"
                onClick={() => onSelectDay(d.dateStr)}
                className="flex items-center justify-between rounded-[var(--radius-control)] px-2 py-1 text-left hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <span>{d.label}</span>
                <span className="font-num text-[11px] text-[var(--text-muted)]">
                  {summary?.items.length ?? 0}
                </span>
              </button>
            );
          })}
        </div>

        {SESSION_META.map((sess) => (
          <div key={sess.key} className="space-y-1.5">
            <div className="flex items-center gap-2 text-xs">
              <span className="font-semibold text-[var(--text-primary)]">{sess.label}</span>
              <span className="text-[11px] text-[var(--text-muted)]">{sess.hint}</span>
            </div>
            <div className="grid grid-cols-6 gap-2">
              {weekDays.map((d) => {
                const items = (dayMap.get(d.dateStr)?.items ?? []).filter(
                  (i) => i.session === sess.key,
                );
                return (
                  <div
                    key={`${sess.key}-${d.dateStr}`}
                    className="min-h-[64px] space-y-1 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-1.5"
                  >
                    {items.map((item) => (
                      <EventCardCompact key={item.id} item={item} onSelectEvent={onSelectEvent} />
                    ))}
                  </div>
                );
              })}
            </div>
          </div>
        ))}

        {showSignals && (
          <div className="grid grid-cols-6 gap-2 border-t border-[var(--border-subtle)] pt-2">
            {weekDays.map((d) => {
              const sig = dayMap.get(d.dateStr)?.signals;
              return (
                <div key={`sig-${d.dateStr}`}>
                  {sig && sig.count > 0 && (
                    <button
                      type="button"
                      onClick={() => onSelectDay(d.dateStr)}
                      className="flex w-full items-center gap-1 truncate rounded border border-dashed border-[var(--accent-warn-border)] bg-[var(--accent-warn-soft)] px-2 py-1 text-[11px] text-[var(--accent-warn)] cursor-pointer"
                    >
                      <Radio className="h-3 w-3 shrink-0" />
                      <span className="truncate">
                        {sig.count} 信号 · {sig.top_symbols.join(" · ")}
                      </span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </SurfaceCard>
  );
}

export function AgendaCalendarView({
  month,
  monthGrid,
  todayStr,
  dayMap,
  showSignals,
  focusTodaySignal = 0,
  stickyOffset = 160,
  onSelectDay,
  onSelectEvent,
}: {
  month: string;
  monthGrid: { dateStr: string; day: number; inMonth: boolean }[];
  todayStr: string;
  dayMap: Map<string, DaySummary>;
  showSignals: boolean;
  focusTodaySignal?: number;
  stickyOffset?: number;
  onSelectDay: (dateStr: string) => void;
  onSelectEvent: (item: UnifiedCalendarItem) => void;
}) {
  const activeDates = Array.from(dayMap.entries())
    .filter(([, s]) => s.items.length > 0 || s.notices.length > 0 || (showSignals && s.signals))
    .sort(([a], [b]) => a.localeCompare(b));
  const activeDatesKey = activeDates.map(([d]) => d).join(",");

  // Auto-anchor the agenda to today (or the next active day if today is empty)
  // whenever the current month's agenda opens, and when "今天" is pressed.
  const prevMonthRef = useRef<string | null>(null);
  const didInitialScrollRef = useRef(false);
  const prevFocusRef = useRef(focusTodaySignal);
  useEffect(() => {
    const monthChanged = prevMonthRef.current !== null && prevMonthRef.current !== month;
    prevMonthRef.current = month;
    const focusChanged = prevFocusRef.current !== focusTodaySignal;
    prevFocusRef.current = focusTodaySignal;
    const todayMonth = todayStr.slice(0, 7);
    if (month !== todayMonth) {
      if (monthChanged) window.scrollTo({ top: 0, behavior: "auto" });
      return;
    }
    const dates = activeDatesKey ? activeDatesKey.split(",") : [];
    const target = dates.includes(todayStr) ? todayStr : dates.find((d) => d > todayStr);
    if (!target) return;
    const el = document.getElementById(`agenda-${target}`);
    if (!el) return;
    // Only the "今天" jump animates; layout/filter adjustments re-align instantly.
    const behavior: ScrollBehavior =
      didInitialScrollRef.current && focusChanged ? "smooth" : "auto";
    didInitialScrollRef.current = true;
    let cancelled = false;
    let ro: ResizeObserver | undefined;
    let settleTimer: number | undefined;
    let userMoved = false;
    const onUserScroll = () => {
      userMoved = true;
    };
    const align = (b: ScrollBehavior) => {
      const top = el.getBoundingClientRect().top + window.scrollY - stickyOffset;
      window.scrollTo({ top: Math.max(0, top), behavior: b });
    };
    const raf = requestAnimationFrame(() => {
      align(behavior);
      if (behavior !== "auto") return;
      // Web fonts / wrapping filter pills can settle after the first frame and
      // push the section down; keep today anchored unless the user scrolled.
      window.addEventListener("wheel", onUserScroll, { passive: true });
      window.addEventListener("touchstart", onUserScroll, { passive: true });
      window.addEventListener("keydown", onUserScroll);
      const recheck = () => {
        if (cancelled || userMoved) return;
        align("auto");
      };
      ro = new ResizeObserver(recheck);
      ro.observe(document.body);
      settleTimer = window.setTimeout(() => {
        ro?.disconnect();
        window.removeEventListener("wheel", onUserScroll);
        window.removeEventListener("touchstart", onUserScroll);
        window.removeEventListener("keydown", onUserScroll);
      }, 1500);
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      ro?.disconnect();
      if (settleTimer !== undefined) window.clearTimeout(settleTimer);
      window.removeEventListener("wheel", onUserScroll);
      window.removeEventListener("touchstart", onUserScroll);
      window.removeEventListener("keydown", onUserScroll);
    };
  }, [month, todayStr, focusTodaySignal, activeDatesKey, stickyOffset]);

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_260px]">
      <div className="space-y-3">
        {activeDates.length === 0 ? (
          <SurfaceCard className="py-8 text-center text-xs text-[var(--text-muted)]">
            当前筛选条件下本月暂无事件。
          </SurfaceCard>
        ) : (
          activeDates.map(([dStr, summary]) => (
            <section
              key={dStr}
              id={`agenda-${dStr}`}
              style={{ scrollMarginTop: stickyOffset }}
              className={`rounded-[var(--radius-card)] border bg-[var(--bg-surface)] p-4 ${
                dStr === todayStr ? "border-[var(--accent-brand)]" : "border-[var(--border-subtle)]"
              }`}
            >
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="font-num text-sm font-semibold">{dStr}</span>
                  {dStr === todayStr && <Badge tone="brand">今天</Badge>}
                  {summary.notices.map((n) => (
                    <Badge key={n.label} tone={n.kind === "holiday" ? "danger" : "warn"}>
                      {n.label}
                    </Badge>
                  ))}
                </div>
                {showSignals && summary.signals && (
                  <span className="text-xs text-[var(--accent-warn)]">
                    {summary.signals.count} 筹码异动 ({summary.signals.top_symbols.join(", ")})
                  </span>
                )}
              </div>

              <div className="space-y-1.5">
                {summary.items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectEvent(item)}
                    className="flex w-full flex-col items-stretch gap-1.5 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-left text-xs transition-colors hover:border-[var(--accent-brand-border)] cursor-pointer sm:flex-row sm:items-center sm:justify-between sm:gap-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-num text-[11px] text-[var(--text-muted)]">
                          {item.timeLabel}
                        </span>
                        <span className="font-semibold">{item.title}</span>
                      </div>
                      {item.subtitle && (
                        <div className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">
                          {item.subtitle}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 font-num text-[11px] sm:shrink-0">
                      {item.kind === "macro" &&
                        (item.actual || item.consensus || item.previous) && (
                          <span className="text-[var(--text-muted)]">
                            {item.actual ? `实际 ${item.actual}` : ""}
                            {item.consensus ? ` · 预期 ${item.consensus}` : ""}
                            {item.previous ? ` · 前值 ${item.previous}` : ""}
                          </span>
                        )}
                      {item.kind === "earnings" && item.epsForecast && (
                        <span className="text-[var(--text-muted)]">预期 {item.epsForecast}</span>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            </section>
          ))
        )}
      </div>

      <div className="h-fit lg:sticky" style={{ top: stickyOffset }}>
        <SurfaceCard className="h-fit">
          <div className="mb-2 text-xs font-semibold">{month} 快速跳转</div>
          <div className="grid grid-cols-7 gap-1 text-center text-[10px] text-[var(--text-muted)]">
            {["一", "二", "三", "四", "五", "六", "日"].map((d) => (
              <div key={d}>{d}</div>
            ))}
          </div>
          <div className="mt-1 grid grid-cols-7 gap-1">
            {monthGrid.map((cell) => {
              if (!cell.inMonth) return <div key={cell.dateStr} className="h-7" />;
              const count = dayMap.get(cell.dateStr)?.items.length ?? 0;
              return (
                <button
                  key={cell.dateStr}
                  type="button"
                  onClick={() => {
                    const el = document.getElementById(`agenda-${cell.dateStr}`);
                    if (el) {
                      const top = el.getBoundingClientRect().top + window.scrollY - stickyOffset;
                      window.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
                    } else onSelectDay(cell.dateStr);
                  }}
                  className={`flex h-7 flex-col items-center justify-center rounded font-num text-[11px] transition-colors cursor-pointer ${
                    cell.dateStr === todayStr
                      ? "bg-[var(--accent-brand)] text-[var(--accent-brand-ink)] font-bold"
                      : count > 0
                        ? "bg-[var(--bg-elevated)] font-semibold hover:bg-[var(--bg-hover)]"
                        : "text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  <span>{cell.day}</span>
                </button>
              );
            })}
          </div>
        </SurfaceCard>
      </div>
    </div>
  );
}

export function DayDetailModal({
  dateStr,
  summary,
  onClose,
  onSelectEvent,
}: {
  dateStr: string;
  summary: DaySummary | undefined;
  onClose: () => void;
  onSelectEvent: (item: UnifiedCalendarItem) => void;
}) {
  const items = summary?.items ?? [];
  const signals = summary?.signals;
  const notices = summary?.notices ?? [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50-[1px] p-4"
      onClick={onClose}
      onKeyDown={(e) => e.key === "Escape" && onClose()}
    >
      <div
        className="max-h-[82vh] w-full max-w-2xl overflow-y-auto rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 shadow-[var(--shadow-card)]"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={() => {}}
      >
        <div className="mb-4 flex items-center justify-between border-b border-[var(--border-subtle)] pb-3">
          <div>
            <h3 className="font-num text-base font-bold">{dateStr} 当日日程</h3>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {notices.map((n) => (
                <Badge key={n.label} tone={n.kind === "holiday" ? "danger" : "warn"}>
                  {n.label}
                </Badge>
              ))}
              {signals && signals.count > 0 && (
                <Badge tone="brand">
                  {signals.count} 筹码异动 ({signals.top_symbols.join(" · ")})
                </Badge>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-[var(--radius-control)] p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {signals && signals.count > 0 && (
          <div className="mb-4 rounded-[var(--radius-card)] border border-amber-500/30 bg-amber-500/[0.06] p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300">
                <Radio className="h-3.5 w-3.5" />
                <span>当日内部人 / 政客信号（{signals.count} 笔）</span>
              </div>
              <Link
                to="/chips"
                onClick={onClose}
                className="text-[11px] font-medium text-[var(--accent-brand)] hover:underline"
              >
                前往筹码与内部人 →
              </Link>
            </div>
            {signals.highlights.length > 0 && (
              <div className="text-[11px] text-[var(--text-muted)]">
                {signals.highlights.join(" · ")}
              </div>
            )}
            <div className="flex flex-wrap gap-1.5">
              {signals.top_symbols.map((sym) => (
                <Link
                  key={sym}
                  to={`/stock/${encodeURIComponent(sym)}?tab=chips`}
                  onClick={onClose}
                  className="inline-flex items-center gap-1 rounded-[var(--radius-pill)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 font-num text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent-brand)] hover:text-[var(--accent-brand)]"
                >
                  <span>${sym}</span>
                  <span className="text-[10px] font-normal text-[var(--text-muted)]">筹码 →</span>
                </Link>
              ))}
            </div>
          </div>
        )}

        {items.length === 0 && (!signals || signals.count === 0) ? (
          <div className="py-8 text-center text-xs text-[var(--text-muted)]">
            当日暂无筛选范围内的事件。
          </div>
        ) : items.length === 0 ? null : (
          <div className="space-y-4">
            {SESSION_META.map((sess) => {
              const group = items.filter((i) => i.session === sess.key);
              if (group.length === 0) return null;
              return (
                <div key={sess.key} className="space-y-2">
                  <div className="text-xs font-semibold text-[var(--text-muted)]">{sess.label}</div>
                  <div className="space-y-1.5">
                    {group.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => onSelectEvent(item)}
                        className="flex w-full items-center justify-between gap-3 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-left text-xs transition-colors hover:border-[var(--accent-brand-border)] cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 font-medium">
                            <span className="font-semibold">{item.title}</span>
                            <span className="font-num text-[11px] text-[var(--text-muted)]">
                              {item.timeLabel}
                            </span>
                          </div>
                          {item.subtitle && (
                            <div className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">
                              {item.subtitle}
                            </div>
                          )}
                        </div>
                        <div className="shrink-0 font-num text-[11px] text-[var(--text-muted)]">
                          {item.epsForecast ? `预期 ${item.epsForecast}` : ""}
                          {item.actual ? `实际 ${item.actual}` : ""}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
