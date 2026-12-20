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

export type UsMarketSession = "pre" | "regular" | "post" | "overnight" | "closed";

export function getUsMarketSession(now: Date = new Date()): UsMarketSession {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);

  const weekday = parts.find((p) => p.type === "weekday")?.value ?? "Mon";
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  const mins = hour * 60 + minute;

  // Weekend / Friday night (after 20:00 ET) until Sunday 20:00 ET: US exchanges/SIP are closed.
  if (weekday === "Sat") return "closed";
  if (weekday === "Sun") return mins >= 20 * 60 ? "overnight" : "closed";
  if (weekday === "Fri" && mins >= 20 * 60) return "closed";

  // Overnight (Blue Ocean ATS) runs 20:00-04:00 ET on trading nights.
  if (mins < 4 * 60) return "overnight";
  if (mins < 9 * 60 + 30) return "pre";
  if (mins < 16 * 60) return "regular";
  if (mins < 20 * 60) return "post";
  return "overnight";
}

/** Display label for an extended-hours session (盘前 / 盘后 / 夜盘). */
export function extSessionLabel(session: UsMarketSession): "盘前" | "盘后" | "夜盘" {
  if (session === "pre") return "盘前";
  if (session === "overnight") return "夜盘";
  return "盘后";
}

/**
 * 仅在对应时段显示盘前/盘后/夜盘报价：
 * - 盘中 (09:30-16:00 ET)：不显示扩展时段报价
 * - 盘前 (04:00-09:30 ET)：仅显示盘前
 * - 盘后 (16:00-20:00 ET)：仅显示盘后
 * - 夜盘 (20:00-04:00 ET)：接受盘后（最新可得扩展时段价）或夜盘报价
 */
export function shouldShowExtSession(
  extSession: string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!extSession) return false;
  const current = getUsMarketSession(now);
  if (current === "regular" || current === "closed") return false;
  if (current === "overnight") return extSession === "post" || extSession === "overnight";
  return extSession === current;
}

export type ExtSession = "pre" | "post" | "overnight";

export interface BackendQuoteDTO {
  session: "pre" | "regular" | "post" | "overnight" | "closed";
  is_regular: boolean;
  ext_session?: ExtSession | null;
  ext_label?: "盘前" | "盘后" | "夜盘" | null;
  has_ext: boolean;
  is_close_fallback: boolean;
  display_price: number;
  display_change_pct?: number | null;
  prev_close_price: number;
  prev_close_change_pct?: number | null;
}

export interface ExtQuoteLike {
  /** Regular-session quote: last regular close price during pre/post, live price during regular. */
  price: number;
  /** Regular-session change pct (上一正规盘收盘涨跌幅 during pre/post). */
  change_pct?: number | null;
  ext_session?: "pre" | "post" | "overnight" | null;
  ext_price?: number | null;
  ext_change_pct?: number | null;
  /** Authoritative backend-resolved quote view (Single Source of Truth). */
  quote?: BackendQuoteDTO | null;
}

export interface QuoteSessionView {
  session: UsMarketSession;
  isRegular: boolean;
  /** Current non-regular session (pre / post / overnight), null during regular hours. */
  extSession: ExtSession | null;
  extLabel: "盘前" | "盘后" | "夜盘" | null;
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
 * Derive the active display session from a backend-hydrated list of items,
 * falling back to the client ET clock only when items are empty or lack `quote`.
 */
export function resolveBatchSession(
  items: readonly ExtQuoteLike[],
  fallback?: UsMarketSession,
): UsMarketSession {
  const backendSession = items[0]?.quote?.session;
  if (backendSession === "regular") return "regular";
  if (backendSession === "pre") return "pre";
  if (backendSession === "overnight") return "overnight";
  if (backendSession === "post") return "post";
  if (backendSession === "closed") return "closed";
  return fallback ?? getUsMarketSession();
}

/**
 * Single source of truth for 分时段行情展示:
 * prefers the backend-resolved `q.quote` (`QuoteDTO`) whenever present so the UI
 * never disagrees with the server's market-session clock. Falls back to the legacy
 * flat fields only when `q.quote` is absent.
 */
export function resolveQuoteSession(
  q: ExtQuoteLike,
  session: UsMarketSession = getUsMarketSession(),
): QuoteSessionView {
  if (q.quote) {
    const bq = q.quote;
    const mappedSession: UsMarketSession = bq.session;
    const extPrice = bq.has_ext ? bq.display_price : null;
    const extChangePct =
      bq.has_ext && bq.display_change_pct !== null && bq.display_change_pct !== undefined
        ? Number(bq.display_change_pct)
        : null;
    const prevCloseChangePct =
      bq.prev_close_change_pct === null || bq.prev_close_change_pct === undefined
        ? null
        : Number(bq.prev_close_change_pct);
    const displayChangePct =
      bq.display_change_pct === null || bq.display_change_pct === undefined
        ? null
        : Number(bq.display_change_pct);

    return {
      session: mappedSession,
      isRegular: bq.is_regular,
      extSession: bq.ext_session ?? null,
      extLabel: bq.ext_label ?? null,
      hasExt: bq.has_ext,
      extPrice,
      extChangePct,
      isCloseFallback: bq.is_close_fallback,
      displayPrice: bq.display_price,
      displayChangePct,
      prevClosePrice: bq.prev_close_price,
      prevCloseChangePct,
    };
  }

  const isRegular = session === "regular";
  const isClosed = session === "closed";
  const extSession: ExtSession | null =
    isRegular || isClosed
      ? null
      : session === "pre"
        ? "pre"
        : session === "overnight"
          ? "overnight"
          : "post";
  const quoteMatches =
    extSession !== null &&
    (q.ext_session === extSession || (session === "overnight" && q.ext_session === "post"));
  const hasExt = quoteMatches && isFinitePositive(q.ext_price);
  const extPrice = hasExt ? (q.ext_price as number) : null;
  const extChangePct =
    hasExt && q.ext_change_pct !== null && q.ext_change_pct !== undefined
      ? Number(q.ext_change_pct)
      : null;
  const prevClosePrice = q.price;
  const prevCloseChangePct =
    q.change_pct === null || q.change_pct === undefined ? null : Number(q.change_pct);
  const displayPrice = hasExt ? (extPrice as number) : prevClosePrice;
  const displayChangePct =
    isRegular || isClosed ? prevCloseChangePct : hasExt ? extChangePct : null;

  return {
    session,
    isRegular,
    extSession,
    extLabel: extSession === null ? null : extSessionLabel(extSession),
    hasExt,
    extPrice,
    extChangePct,
    isCloseFallback: !isRegular && !isClosed && !hasExt,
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
  if (v.isRegular || v.session === "closed") return v.prevCloseChangePct;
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
