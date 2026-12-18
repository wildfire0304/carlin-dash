import type {
  CalendarCompanyEvent,
  CalendarDailySignal,
  CalendarEarningsEvent,
  CalendarMacroEvent,
  CalendarMarketNotice,
} from "@/features/calendar/api";

export type CalendarViewMode = "month" | "week" | "agenda" | "archive";
export type EventKind = "earnings" | "macro" | "sec_8k";
export type SessionSlot = "pre" | "intraday" | "post" | "all_day";

export interface UnifiedCalendarItem {
  id: string;
  kind: EventKind;
  reportDate: string;
  session: SessionSlot;
  timeLabel: string;
  impact: "high" | "medium" | "low";
  symbol?: string;
  title: string;
  subtitle?: string;
  isWatchlist: boolean;
  inUniverse: boolean;
  daysUntil?: number;
  sectorCn?: string;
  marketCap?: number | null;
  price?: number | null;
  changePct?: number | null;
  // Earnings specific
  epsForecast?: string | null;
  epsActual?: number | null;
  surprisePct?: number | null;
  beatMiss?: string | null;
  postChangePct?: number | null;
  divergence?: string | null;
  // Macro specific
  actual?: string | null;
  consensus?: string | null;
  previous?: string | null;
  description?: string | null;
  // 8-K URL
  url?: string;
}

export interface DaySummary {
  items: UnifiedCalendarItem[];
  signals?: CalendarDailySignal;
  notices: CalendarMarketNotice[];
}

export const SESSION_META: { key: SessionSlot; label: string; hint: string }[] = [
  { key: "pre", label: "盘前 Pre-market", hint: "ET < 09:30 · 北京 < 21:30/22:30" },
  { key: "intraday", label: "盘中 Intraday", hint: "ET 09:30–16:00" },
  { key: "post", label: "盘后 After close", hint: "ET ≥ 16:00 · 北京次日凌晨" },
  { key: "all_day", label: "全天 / 未定时间", hint: "All day / Time not set" },
];

export function buildUnifiedItems(
  earnings: CalendarEarningsEvent[],
  macroEvents: CalendarMacroEvent[],
  companyEvents: CalendarCompanyEvent[],
  watchlistSet: Set<string>,
  enabledKinds: Record<EventKind, boolean>,
  onlyWatchlist: boolean,
  onlyUniverse: boolean,
): UnifiedCalendarItem[] {
  const out: UnifiedCalendarItem[] = [];

  if (enabledKinds.earnings) {
    for (const ev of earnings) {
      const isWatch = watchlistSet.has(ev.symbol);
      if (onlyWatchlist && !isWatch) continue;
      if (onlyUniverse && !ev.in_universe && !isWatch) continue;
      const session: SessionSlot =
        ev.report_time === "pre" ? "pre" : ev.report_time === "post" ? "post" : "all_day";
      const isRevealed = Boolean(ev.beat_miss) || ev.days_until < 0;
      const timeLabel =
        ev.report_time === "pre"
          ? "盘前"
          : ev.report_time === "post"
            ? "盘后"
            : isRevealed
              ? "已披露"
              : "待定";
      const earnImpact: "high" | "medium" | "low" =
        ev.is_core_leader || isWatch
          ? "high"
          : ev.in_universe ||
              (ev.market_cap !== null &&
                ev.market_cap !== undefined &&
                ev.market_cap >= 10_000_000_000)
            ? "medium"
            : "low";
      out.push({
        id: `earn-${ev.symbol}-${ev.report_date}`,
        kind: "earnings",
        reportDate: ev.report_date,
        session,
        timeLabel,
        impact: earnImpact,
        symbol: ev.symbol,
        title: `${ev.symbol} 财报`,
        subtitle: ev.name,
        isWatchlist: isWatch,
        inUniverse: ev.in_universe,
        daysUntil: ev.days_until,
        sectorCn: ev.sector_cn,
        marketCap: ev.market_cap,
        price: ev.price,
        changePct: ev.change_pct,
        epsForecast: ev.eps_forecast,
        epsActual: ev.eps_actual,
        surprisePct: ev.surprise_pct,
        beatMiss: ev.beat_miss,
        postChangePct: ev.post_change_pct,
        divergence: ev.divergence,
      });
    }
  }

  if (enabledKinds.macro && !onlyWatchlist) {
    for (const m of macroEvents) {
      out.push({
        id: m.event_id,
        kind: "macro",
        reportDate: m.report_date,
        session: m.session,
        timeLabel: m.time_et,
        impact: m.impact,
        title: m.title.split(" · ")[0] ?? m.title,
        subtitle: m.title,
        isWatchlist: false,
        inUniverse: true,
        actual: m.actual,
        consensus: m.consensus,
        previous: m.previous,
        description: m.description,
      });
    }
  }

  if (enabledKinds.sec_8k) {
    for (const c of companyEvents) {
      const isWatch = watchlistSet.has(c.symbol);
      if (onlyWatchlist && !isWatch) continue;
      out.push({
        id: c.external_id,
        kind: "sec_8k",
        reportDate: c.report_date,
        session: c.session,
        timeLabel: "8-K",
        impact: isWatch ? "high" : "low",
        symbol: c.symbol,
        title: `${c.symbol} 8-K`,
        subtitle: c.title,
        isWatchlist: isWatch,
        inUniverse: true,
        url: c.url,
      });
    }
  }

  // Sort within same day: Watchlist first -> Macro high -> Earnings -> 8-K
  out.sort((a, b) => {
    if (a.reportDate !== b.reportDate) return a.reportDate.localeCompare(b.reportDate);
    if (a.isWatchlist !== b.isWatchlist) return a.isWatchlist ? -1 : 1;
    if (a.impact !== b.impact) {
      const impRank = (imp: "high" | "medium" | "low") =>
        imp === "high" ? 0 : imp === "medium" ? 1 : 2;
      return impRank(a.impact) - impRank(b.impact);
    }
    const rank = (k: EventKind) => (k === "macro" ? 0 : k === "earnings" ? 1 : 2);
    return rank(a.kind) - rank(b.kind);
  });

  return out;
}
