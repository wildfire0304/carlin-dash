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
