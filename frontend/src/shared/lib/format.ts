import type { TimezoneMode } from "@/shared/stores/preferences";

export function formatPrice(val: number, category?: string): string {
  if (category === "rates") {
    return `${val.toFixed(2)}%`;
  }
  if (val >= 1000) {
    return val.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  return val.toFixed(2);
}

export function formatSignedPct(val: number | null | undefined): string {
  if (val === null || val === undefined) return "—";
  const sign = val > 0 ? "+" : "";
  return `${sign}${val.toFixed(2)}%`;
}

export function formatTimestampInTz(
  isoUtc: string | null | undefined,
  tz: TimezoneMode,
  withSeconds = false,
): string {
  if (!isoUtc) return "—";
  const date = new Date(isoUtc);
  if (Number.isNaN(date.getTime())) return "—";

  const options: Intl.DateTimeFormatOptions = {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    ...(withSeconds ? { second: "2-digit" } : {}),
    hour12: false,
    ...(tz !== "auto" ? { timeZone: tz } : {}),
  };
  return new Intl.DateTimeFormat("zh-CN", options).format(date);
}

export type UsMarketSession = "pre" | "regular" | "post";

export function getUsMarketSession(now: Date = new Date()): UsMarketSession {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);

  const weekday = parts.find((p) => p.type === "weekday")?.value ?? "Mon";
  if (weekday === "Sat" || weekday === "Sun") {
    return "post";
  }

  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  const mins = hour * 60 + minute;

  if (mins >= 4 * 60 && mins < 9 * 60 + 30) {
    return "pre";
  }
  if (mins >= 9 * 60 + 30 && mins < 16 * 60) {
    return "regular";
  }
  return "post";
}

/**
 * 仅在对应时段显示盘前/盘后报价：
 * - 盘中 (09:30-16:00 ET)：不显示盘前/盘后
 * - 盘前 (04:00-09:30 ET)：仅显示盘前
 * - 盘后/休市：仅显示盘后
 */
export function shouldShowExtSession(
  extSession: string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!extSession) return false;
  const current = getUsMarketSession(now);
  if (current === "regular") return false;
  return extSession === current;
}

export type ExtSession = "pre" | "post";

export interface ExtQuoteLike {
  /** Regular-session quote: last regular close price during pre/post, live price during regular. */
  price: number;
  /** Regular-session change pct (上一正规盘收盘涨跌幅 during pre/post). */
  change_pct?: number | null;
  ext_session?: "pre" | "post" | null;
  ext_price?: number | null;
  ext_change_pct?: number | null;
}

export interface QuoteSessionView {
  session: UsMarketSession;
  isRegular: boolean;
  /** Current non-regular session label, null during regular hours. */
  extSession: ExtSession | null;
  extLabel: "盘前" | "盘后" | null;
  /** True only when the extended quote belongs to the current ET session and carries a price. */
  hasExt: boolean;
  extPrice: number | null;
  extChangePct: number | null;
  /** Non-regular session with no valid extended trade: show the yellow C{price} fallback. */
  isCloseFallback: boolean;
  /** Main price for the current session (ext price when valid, otherwise regular/last-close price). */
  displayPrice: number;
  /** Change pct for the current session (ext change in ext hours, regular change in regular hours, null if no ext trade). */
  displayChangePct: number | null;
  /** Previous regular session close price + its change pct (昨日收盘). */
  prevClosePrice: number;
  prevCloseChangePct: number | null;
}

function isFinitePositive(val: number | null | undefined): val is number {
  return val !== null && val !== undefined && Number.isFinite(val) && val > 0;
}

/**
 * Single source of truth for 分时段行情展示:
 * an extended quote is valid only when `ext_session` matches the current ET session
 * and `ext_price` is present — stale pre/post caches from another session are ignored.
 */
export function resolveQuoteSession(
  q: ExtQuoteLike,
  session: UsMarketSession = getUsMarketSession(),
): QuoteSessionView {
  const isRegular = session === "regular";
  const extSession: ExtSession | null = isRegular ? null : session;
  const hasExt =
    extSession !== null && q.ext_session === extSession && isFinitePositive(q.ext_price);
  const extPrice = hasExt ? (q.ext_price as number) : null;
  const extChangePct =
    hasExt && q.ext_change_pct !== null && q.ext_change_pct !== undefined
      ? Number(q.ext_change_pct)
      : null;
  const prevClosePrice = q.price;
  const prevCloseChangePct =
    q.change_pct === null || q.change_pct === undefined ? null : Number(q.change_pct);
  const displayPrice = hasExt ? (extPrice as number) : prevClosePrice;
  const displayChangePct = isRegular ? prevCloseChangePct : hasExt ? extChangePct : null;

  return {
    session,
    isRegular,
    extSession,
    extLabel: extSession === "pre" ? "盘前" : extSession === "post" ? "盘后" : null,
    hasExt,
    extPrice,
    extChangePct,
    isCloseFallback: !isRegular && !hasExt,
    displayPrice,
    displayChangePct,
    prevClosePrice,
    prevCloseChangePct,
  };
}

/** Sort value for the current session's change pct; null means 暂无成交 (sinks to bottom). */
export function sessionChangeSortValue(
  q: ExtQuoteLike,
  session: UsMarketSession = getUsMarketSession(),
): number | null {
  const v = resolveQuoteSession(q, session);
  if (v.isRegular) return v.prevCloseChangePct;
  return v.hasExt ? v.extChangePct : null;
}

/**
 * Shared comparator: missing values (null/undefined/NaN) always sink to the bottom
 * regardless of sort direction; ties fall back to `tieBreak` (e.g. symbol order).
 */
export function compareNullableNumbers(
  av: number | null | undefined,
  bv: number | null | undefined,
  dir: "asc" | "desc",
  tieBreak: () => number = () => 0,
): number {
  const aMissing = av === null || av === undefined || Number.isNaN(av);
  const bMissing = bv === null || bv === undefined || Number.isNaN(bv);
  if (aMissing && bMissing) return tieBreak();
  if (aMissing) return 1;
  if (bMissing) return -1;
  if (av === bv) return tieBreak();
  return dir === "desc" ? bv - av : av - bv;
}
