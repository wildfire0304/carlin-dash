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
