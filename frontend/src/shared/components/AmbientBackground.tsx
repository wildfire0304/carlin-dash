import { useDashboardOverview, useLiveBenchmarks } from "@/features/dashboard/api";
import type { CSSProperties } from "react";

export type MarketMood = "bullish" | "bearish" | "neutral";

const MOOD_PALETTE: Record<MarketMood, [number, number, number]> = {
  // Cobalt + emerald: risk-on
  bullish: [56, 132, 255],
  // Crimson + amber: risk-off / VIX spike
  bearish: [244, 63, 94],
  // Brand blue / violet / cyan: balanced
  neutral: [59, 130, 246],
};

const MOOD_SECONDARY: Record<MarketMood, [number, number, number]> = {
  bullish: [16, 185, 129],
  bearish: [245, 158, 11],
  neutral: [129, 140, 248],
};

const MOOD_TERTIARY: Record<MarketMood, [number, number, number]> = {
  bullish: [99, 102, 241],
  bearish: [190, 24, 93],
  neutral: [34, 211, 238],
};

/**
 * Derives an ambient market mood from the cached overview + live benchmarks:
 * index direction (SPX/NDX) blended with VIX moves. Purely presentational.
 */
export function useMarketMood(): { mood: MarketMood; intensity: number } {
  const { data: overview } = useDashboardOverview();
  const { data: live } = useLiveBenchmarks();

  const bench = (sym: string) => overview?.benchmarks.find((b) => b.symbol === sym);
  const spx = live?.items?.["^GSPC"]?.change_pct ?? bench("^GSPC")?.change_pct ?? null;
  const ndx = live?.items?.["^NDX"]?.change_pct ?? bench("^NDX")?.change_pct ?? null;
  const vixChg = live?.items?.["^VIX"]?.change_pct ?? bench("^VIX")?.change_pct ?? null;

  const composite = overview?.sentiment?.composite_score ?? null;

  let score = 0;
  if (spx !== null) score += spx;
  if (ndx !== null) score += ndx * 0.6;
  if (vixChg !== null) score -= vixChg * 0.25;
  if (composite !== null) score += (composite - 50) / 25;

  let mood: MarketMood = "neutral";
  if (score >= 1.1 || (vixChg !== null && vixChg <= -6 && score > 0)) mood = "bullish";
  else if (score <= -1.1 || (vixChg !== null && vixChg >= 8)) mood = "bearish";

  const intensity = Math.min(0.62, 0.36 + Math.min(2.4, Math.abs(score)) * 0.11);
  return { mood, intensity };
}

/**
 * Fixed, pointer-events-none ambient mesh glow sitting behind the whole shell.
 * Colors shift with market mood; light + dark themes both read via tokens.
 */
export function AmbientBackground() {
  const { mood, intensity } = useMarketMood();
  const a = MOOD_PALETTE[mood];
  const b = MOOD_SECONDARY[mood];
  const c = MOOD_TERTIARY[mood];
  const style = {
    "--ambient-1": a.join(" "),
    "--ambient-2": b.join(" "),
    "--ambient-3": c.join(" "),
    "--ambient-opacity": intensity.toFixed(2),
  } as CSSProperties;

  return (
    <div aria-hidden="true" className="ambient-mesh" style={style} data-mood={mood}>
      <div className="ambient-blob ambient-blob-a" />
      <div className="ambient-blob ambient-blob-b" />
      <div className="ambient-blob ambient-blob-c" />
    </div>
  );
}
