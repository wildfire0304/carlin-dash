export type MetricTone = "healthy" | "warning" | "unhealthy" | "neutral";

/**
 * Health tones must follow the active 涨跌配色, not a hardcoded emerald/rose
 * pair: "healthy" means bullish, and in the Chinese scheme bullish is red.
 * Hardcoding emerald here made a −6.81% E20 pill render red while the same
 * number in an adjacent column rendered green.
 */
const PILL_CLASS: Record<MetricTone, string> = {
  healthy: "bg-[var(--up-bg)] text-[var(--up)] border border-[var(--up)]/40",
  warning: "bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/40",
  unhealthy: "bg-[var(--down-bg)] text-[var(--down)] border border-[var(--down)]/40",
  neutral: "bg-[var(--bg-elevated)] text-[var(--text-muted)] border border-[var(--border-subtle)]",
};

const TEXT_CLASS: Record<MetricTone, string> = {
  healthy: "text-[var(--up)]",
  warning: "text-amber-600 dark:text-amber-400",
  unhealthy: "text-[var(--down)]",
  neutral: "text-[var(--text-muted)]",
};

/** RS vs QQQ (1M): > +3% healthy, < -3% unhealthy, -3%~+3% neutral */
export function rsTone(val: number | null | undefined): MetricTone {
  if (val === null || val === undefined) return "neutral";
  if (val > 3) return "healthy";
  if (val < -3) return "unhealthy";
  return "neutral";
}

/** EMA20 dist: 0%~+10% healthy, > +10% warning (chasing), -2.5%~0% neutral, < -2.5% unhealthy */
export function ema20Tone(val: number | null | undefined): MetricTone {
  if (val === null || val === undefined) return "neutral";
  if (val > 10) return "warning";
  if (val >= 0) return "healthy";
  if (val >= -2.5) return "neutral";
  return "unhealthy";
}

/**
 * ADX(14) paired with E20 direction:
 * - < 20: choppy/no trend -> neutral
 * - > 50: extreme/overheated -> warning
 * - 20~50: directional trend -> healthy if E20 >= 0, unhealthy if E20 < 0
 */
export function adxTone(
  adx: number | null | undefined,
  distEma20: number | null | undefined,
): MetricTone {
  if (adx === null || adx === undefined) return "neutral";
  if (adx < 20) return "neutral";
  if (adx > 50) return "warning";
  if (adx >= 25) {
    return (distEma20 ?? 0) >= 0 ? "healthy" : "unhealthy";
  }
  return "neutral";
}

/** RSI(14): 45~70 healthy bull zone, > 70 warning (overbought), < 30 unhealthy (oversold), 30~45 neutral */
export function rsiTone(rsi: number | null | undefined): MetricTone {
  if (rsi === null || rsi === undefined) return "neutral";
  if (rsi > 70) return "warning";
  if (rsi >= 45) return "healthy";
  if (rsi < 30) return "unhealthy";
  return "neutral";
}

export function tonePillClass(tone: MetricTone): string {
  return PILL_CLASS[tone];
}

export function toneTextClass(tone: MetricTone): string {
  return TEXT_CLASS[tone];
}
