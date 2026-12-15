import { type DaySummary, SESSION_META, type UnifiedCalendarItem } from "@/features/calendar/types";
import { formatSignedPct } from "@/shared/lib/format";
import { ExternalLink, Radio, Star, X } from "lucide-react";
import { Link } from "react-router-dom";

function ImpactBars({ impact }: { impact: "high" | "medium" }) {
  return (
    <span
      className="inline-flex items-end gap-[1.5px]"
      title={impact === "high" ? "高影响" : "中等影响"}
    >
      <span className="h-1.5 w-[2px] rounded-full bg-current opacity-80" />
      <span className="h-2 w-[2px] rounded-full bg-current opacity-80" />
      <span
        className={`h-2.5 w-[2px] rounded-full bg-current ${
          impact === "high" ? "opacity-90" : "opacity-25"
        }`}
      />
    </span>
  );
}

export function EventCardCompact({ item }: { item: UnifiedCalendarItem }) {
  const cardCls =
    item.kind === "earnings"
      ? item.isWatchlist
        ? "bg-amber-500/15 border border-amber-500/40 text-amber-700 dark:text-amber-300"
        : "bg-sky-500/12 border border-sky-500/25 text-sky-700 dark:text-sky-300"
      : item.kind === "macro"
        ? "border border-dashed border-purple-500/45 bg-purple-500/[0.06] text-purple-700 dark:text-purple-300"
        : "border border-border bg-muted/60 text-foreground";

  const content = (
    <div
      className={`rounded px-1.5 py-1 text-[11px] leading-tight transition hover:opacity-85 ${cardCls}`}
    >
      <div className="flex items-center justify-between gap-1">
        <span className="inline-flex items-center gap-1 truncate font-medium">
          {item.isWatchlist && (
            <Star className="h-2.5 w-2.5 shrink-0 fill-amber-400 text-amber-400" />
          )}
          <span className="truncate">{item.title}</span>
        </span>
        <span className="inline-flex shrink-0 items-center gap-1 text-[10px] opacity-80">
          <span>{item.timeLabel}</span>
          <ImpactBars impact={item.impact} />
        </span>
      </div>
      {item.kind === "macro" && (item.actual || item.consensus) && (
        <div className="mt-0.5 truncate font-mono text-[10px] opacity-80">
          {item.actual ? `实 ${item.actual}` : ""}
          {item.actual && item.consensus ? " / " : ""}
          {item.consensus ? `预 ${item.consensus}` : ""}
        </div>
      )}
      {item.kind === "earnings" && item.beatMiss && (
        <div className="mt-0.5 flex items-center justify-between font-mono text-[10px]">
          <span>
            {item.beatMiss === "beat" ? "Beat" : item.beatMiss === "miss" ? "Miss" : "已报"}
          </span>
          {item.postChangePct !== null && item.postChangePct !== undefined && (
            <span>{formatSignedPct(item.postChangePct)}</span>
          )}
        </div>
      )}
    </div>
  );

  if (item.symbol) {
    return (
      <Link to={`/stock/${item.symbol}`} title={item.subtitle}>
        {content}
      </Link>
    );
  }
  return <div title={item.subtitle}>{content}</div>;
}

export function MonthCalendarView({
  monthGrid,
  todayStr,
  dayMap,
  showSignals,
  onSelectDay,
}: {
  monthGrid: { dateStr: string; day: number; inMonth: boolean }[];
  todayStr: string;
  dayMap: Map<string, DaySummary>;
  showSignals: boolean;
  onSelectDay: (dateStr: string) => void;
}) {
  return (
    <section className="rounded-xl border border-border bg-card p-4 shadow-sm">
      <div className="grid grid-cols-7 gap-1.5 pb-2 text-center text-xs font-medium text-muted-foreground">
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
                className="min-h-[112px] rounded-lg border border-border/30 bg-muted/10"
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
              className={`flex min-h-[118px] flex-col justify-between rounded-lg border p-1.5 text-xs ${
                isToday
                  ? "border-primary bg-primary/[0.04]"
                  : isHoliday
                    ? "border-rose-500/30 bg-rose-500/[0.03]"
                    : "border-border bg-background/60"
              }`}
            >
              <div>
                <div className="mb-1 flex items-center justify-between gap-1">
                  <button
                    type="button"
                    onClick={() => onSelectDay(cell.dateStr)}
                    className={`inline-flex h-5 min-w-[20px] items-center justify-center rounded px-1 font-mono text-[11px] font-semibold hover:bg-muted ${
                      isToday ? "bg-primary text-primary-foreground" : "text-muted-foreground"
                    }`}
                  >
                    {cell.day}
                  </button>
                  {items.length > 0 && (
                    <span className="font-mono text-[10px] text-muted-foreground">
                      {items.length}
                    </span>
                  )}
                </div>

                {notices.map((n) => (
                  <div
                    key={n.label}
                    className={`mb-1 truncate rounded px-1 py-0.5 text-[10px] font-medium ${
                      n.kind === "holiday"
                        ? "bg-rose-500/15 text-rose-500"
                        : n.kind === "early_close"
                          ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                          : "bg-indigo-500/15 text-indigo-500"
                    }`}
                    title={n.label}
                  >
                    {n.label}
                  </div>
                ))}

                <div className="space-y-1">
                  {items.slice(0, 3).map((item) => (
                    <EventCardCompact key={item.id} item={item} />
                  ))}
                </div>
              </div>

              <div className="mt-1 space-y-1">
                {items.length > 3 && (
                  <button
                    type="button"
                    onClick={() => onSelectDay(cell.dateStr)}
                    className="w-full rounded px-1 py-0.5 text-left text-[10px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    +{items.length - 3} 更多
                  </button>
                )}
                {showSignals && signals && signals.count > 0 && (
                  <button
                    type="button"
                    onClick={() => onSelectDay(cell.dateStr)}
                    className="flex w-full items-center gap-1 truncate rounded border border-dashed border-amber-500/40 bg-amber-500/[0.06] px-1.5 py-0.5 text-[10px] text-amber-600 dark:text-amber-400 hover:bg-amber-500/15"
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
    </section>
  );
}

export function WeekCalendarView({
  weekDays,
  dayMap,
  showSignals,
  onSelectDay,
}: {
  weekDays: { dateStr: string; label: string }[];
  dayMap: Map<string, DaySummary>;
  showSignals: boolean;
  onSelectDay: (dateStr: string) => void;
}) {
  return (
    <section className="rounded-xl border border-border bg-card p-4 shadow-sm overflow-x-auto">
      <div className="min-w-[820px] space-y-4">
        <div className="grid grid-cols-6 gap-2 border-b border-border pb-2 text-xs font-semibold">
          {weekDays.map((d) => {
            const summary = dayMap.get(d.dateStr);
            return (
              <button
                key={d.dateStr}
                type="button"
                onClick={() => onSelectDay(d.dateStr)}
                className="flex items-center justify-between rounded-lg px-2 py-1 text-left hover:bg-muted"
              >
                <span>{d.label}</span>
                <span className="font-mono text-[11px] text-muted-foreground">
                  {summary?.items.length ?? 0}
                </span>
              </button>
            );
          })}
        </div>

        {SESSION_META.map((sess) => (
          <div key={sess.key} className="space-y-1.5">
            <div className="flex items-center gap-2 text-xs">
              <span className="font-semibold text-foreground">{sess.label}</span>
              <span className="text-[11px] text-muted-foreground">{sess.hint}</span>
            </div>
            <div className="grid grid-cols-6 gap-2">
              {weekDays.map((d) => {
                const items = (dayMap.get(d.dateStr)?.items ?? []).filter(
                  (i) => i.session === sess.key,
                );
                return (
                  <div
                    key={`${sess.key}-${d.dateStr}`}
                    className="min-h-[64px] space-y-1 rounded-lg border border-border/60 bg-background/50 p-1.5"
                  >
                    {items.map((item) => (
                      <EventCardCompact key={item.id} item={item} />
                    ))}
                  </div>
                );
              })}
            </div>
          </div>
        ))}

        {showSignals && (
          <div className="grid grid-cols-6 gap-2 border-t border-border pt-2">
            {weekDays.map((d) => {
              const sig = dayMap.get(d.dateStr)?.signals;
              return (
                <div key={`sig-${d.dateStr}`}>
                  {sig && sig.count > 0 && (
                    <button
                      type="button"
                      onClick={() => onSelectDay(d.dateStr)}
                      className="flex w-full items-center gap-1 truncate rounded border border-dashed border-amber-500/40 bg-amber-500/[0.06] px-2 py-1 text-[11px] text-amber-600 dark:text-amber-400"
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
    </section>
  );
}

export function AgendaCalendarView({
  month,
  monthGrid,
  todayStr,
  dayMap,
  showSignals,
  onSelectDay,
}: {
  month: string;
  monthGrid: { dateStr: string; day: number; inMonth: boolean }[];
  todayStr: string;
  dayMap: Map<string, DaySummary>;
  showSignals: boolean;
  onSelectDay: (dateStr: string) => void;
}) {
  const activeDates = Array.from(dayMap.entries())
    .filter(([, s]) => s.items.length > 0 || s.notices.length > 0 || (showSignals && s.signals))
    .sort(([a], [b]) => a.localeCompare(b));

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_280px]">
      <div className="space-y-3">
        {activeDates.length === 0 ? (
          <div className="rounded-xl border border-border bg-card p-8 text-center text-xs text-muted-foreground">
            当前筛选条件下本月暂无事件。
          </div>
        ) : (
          activeDates.map(([dStr, summary]) => (
            <section
              key={dStr}
              id={`agenda-${dStr}`}
              className={`rounded-xl border bg-card p-4 shadow-sm ${
                dStr === todayStr ? "border-primary" : "border-border"
              }`}
            >
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-sm font-semibold">{dStr}</span>
                  {dStr === todayStr && (
                    <span className="rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                      今天
                    </span>
                  )}
                  {summary.notices.map((n) => (
                    <span
                      key={n.label}
                      className="rounded bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400"
                    >
                      {n.label}
                    </span>
                  ))}
                </div>
                {showSignals && summary.signals && (
                  <span className="text-xs text-amber-500">
                    {summary.signals.count} 筹码异动 ({summary.signals.top_symbols.join(", ")})
                  </span>
                )}
              </div>

              <div className="space-y-2">
                {summary.items.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-3 rounded-lg border border-border/60 bg-background/50 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[11px] text-muted-foreground">
                          {item.timeLabel}
                        </span>
                        {item.symbol ? (
                          <Link
                            to={`/stock/${item.symbol}`}
                            className="font-mono font-semibold hover:text-primary"
                          >
                            {item.title}
                          </Link>
                        ) : (
                          <span className="font-semibold">{item.title}</span>
                        )}
                      </div>
                      {item.subtitle && (
                        <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                          {item.subtitle}
                        </div>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-2 font-mono text-[11px]">
                      {item.kind === "macro" &&
                        (item.actual || item.consensus || item.previous) && (
                          <span className="text-muted-foreground">
                            {item.actual ? `实际 ${item.actual}` : ""}
                            {item.consensus ? ` · 预期 ${item.consensus}` : ""}
                            {item.previous ? ` · 前值 ${item.previous}` : ""}
                          </span>
                        )}
                      {item.kind === "earnings" && item.epsForecast && (
                        <span className="text-muted-foreground">预期 {item.epsForecast}</span>
                      )}
                      {item.url && (
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-sky-500 hover:underline"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ))
        )}
      </div>

      {/* Mini Month Jump Calendar */}
      <aside className="h-fit rounded-xl border border-border bg-card p-4 shadow-sm lg:sticky lg:top-4">
        <div className="mb-2 text-xs font-semibold">{month} 快速跳转</div>
        <div className="grid grid-cols-7 gap-1 text-center text-[10px] text-muted-foreground">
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
                  if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
                  else onSelectDay(cell.dateStr);
                }}
                className={`flex h-7 flex-col items-center justify-center rounded text-[11px] font-mono transition ${
                  cell.dateStr === todayStr
                    ? "bg-primary text-primary-foreground"
                    : count > 0
                      ? "bg-muted/70 font-semibold hover:bg-muted"
                      : "text-muted-foreground hover:bg-muted/40"
                }`}
              >
                <span>{cell.day}</span>
              </button>
            );
          })}
        </div>
      </aside>
    </div>
  );
}

export function DayDetailModal({
  dateStr,
  summary,
  onClose,
}: {
  dateStr: string;
  summary: DaySummary | undefined;
  onClose: () => void;
}) {
  const items = summary?.items ?? [];
  const signals = summary?.signals;
  const notices = summary?.notices ?? [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={onClose}
      onKeyDown={(e) => e.key === "Escape" && onClose()}
    >
      <div
        className="max-h-[82vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-border bg-card p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={() => {}}
      >
        <div className="mb-4 flex items-center justify-between border-b border-border pb-3">
          <div>
            <h3 className="font-mono text-base font-bold">{dateStr} 当日日程</h3>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {notices.map((n) => (
                <span
                  key={n.label}
                  className="rounded bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-500"
                >
                  {n.label}
                </span>
              ))}
              {signals && signals.count > 0 && (
                <span className="rounded bg-sky-500/15 px-2 py-0.5 text-[11px] text-sky-500">
                  {signals.count} 筹码异动 ({signals.top_symbols.join(" · ")})
                </span>
              )}
            </div>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 hover:bg-muted">
            <X className="h-4 w-4" />
          </button>
        </div>

        {items.length === 0 ? (
          <div className="py-8 text-center text-xs text-muted-foreground">
            当日暂无筛选范围内的事件。
          </div>
        ) : (
          <div className="space-y-4">
            {SESSION_META.map((sess) => {
              const group = items.filter((i) => i.session === sess.key);
              if (group.length === 0) return null;
              return (
                <div key={sess.key} className="space-y-2">
                  <div className="text-xs font-semibold text-muted-foreground">{sess.label}</div>
                  <div className="space-y-1.5">
                    {group.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-3 rounded-lg border border-border bg-background/60 px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 font-medium">
                            {item.symbol ? (
                              <Link
                                to={`/stock/${item.symbol}`}
                                className="font-mono font-semibold text-primary hover:underline"
                                onClick={onClose}
                              >
                                {item.title}
                              </Link>
                            ) : (
                              <span>{item.title}</span>
                            )}
                            <span className="font-mono text-[11px] text-muted-foreground">
                              {item.timeLabel}
                            </span>
                          </div>
                          {item.subtitle && (
                            <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                              {item.subtitle}
                            </div>
                          )}
                        </div>
                        <div className="shrink-0 font-mono text-[11px] text-muted-foreground">
                          {item.epsForecast ? `预期 ${item.epsForecast}` : ""}
                          {item.actual ? `实际 ${item.actual}` : ""}
                        </div>
                      </div>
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
