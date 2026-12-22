import { apiClient } from "@/api/client";
import type { components } from "@/api/schema";
import { useUsMarketSession } from "@/shared/lib/useUsMarketSession";
import { useQuery } from "@tanstack/react-query";

export interface PriceZone {
  kind: "bullish" | "bearish";
  bottom: number;
  top: number;
  formed_date: string | null;
  dist_pct: number;
  strength: number | null;
}

export interface VolumeProfile {
  poc: number;
  vah: number;
  val: number;
  dist_poc_pct: number;
  lookback_days: number;
}

export interface RateStat {
  rate_pct: number | null;
  samples: number;
}

export interface PriceActionStats {
  breakout_5d: RateStat;
  fakeout_reclaim: RateStat;
  gap_fill_5d: RateStat;
  ema20_bounce: RateStat;
  avg_daily_range_pct: number | null;
}

export interface IntradayBpaSignal {
  t: string;
  bar_index: number;
  kind: "or_bull" | "or_bear" | "h2" | "l2" | "mtr_bull" | "mtr_bear";
  label: string;
  direction: "bullish" | "bearish";
  price: number;
  stop_loss: number;
  target_2r: number;
  ema20: number | null;
  ref_level: number | null;
  quality: "strong" | "normal";
  summary: string;
}

export interface StockPriceAction {
  structure: "bos_bull" | "choch_bull" | "bos_bear" | "choch_bear" | "ranging";
  structure_cn: string;
  last_break_level: number | null;
  last_break_date: string | null;
  volume_profile: VolumeProfile | null;
  nearest_bullish_ob: PriceZone | null;
  nearest_bearish_ob: PriceZone | null;
  nearest_bullish_fvg: PriceZone | null;
  nearest_bearish_fvg: PriceZone | null;
  stats: PriceActionStats;
  dna_tags: string[];
  active_signals: string[];
  sample_bars: number;
  pullback_signals?: IntradayBpaSignal[];
}

export type StockPeer = components["schemas"]["PeerDTO"] & {
  dist_ema20_pct?: number | null;
};
export type StockDetail = Omit<components["schemas"]["StockDetailResponse"], "peers"> & {
  price_action?: StockPriceAction | null;
  peers: StockPeer[];
};
export type StockBar = components["schemas"]["BarDTO"];
export type StockProfile = components["schemas"]["ProfileDTO"];
export type StockAnalyst = components["schemas"]["AnalystDTO"];
export type StockFinancials = components["schemas"]["StockFinancialsResponse"];

export interface PrevDaySummary {
  date: string;
  o: number;
  h: number;
  l: number;
  c: number;
}

export type StockIntraday = components["schemas"]["IntradayResponse"] & {
  premarket_bars?: StockBar[];
  postmarket_bars?: StockBar[];
  prev_day?: PrevDaySummary | null;
  ema20?: (number | null)[];
  bpa_signals?: IntradayBpaSignal[];
};
export type StockDailyBars = components["schemas"]["DailyBarsResponse"];

export function useStockDailyBars(symbol: string, enabled = true) {
  const upper = symbol.trim().toUpperCase();
  return useQuery({
    queryKey: ["stock-daily-bars", upper],
    queryFn: async () => {
      const { data, error } = await apiClient.GET("/api/v1/stocks/{symbol}/bars", {
        params: { path: { symbol: upper } },
      });
      if (error || !data) {
        throw error ?? new Error(`Failed to load bars for ${upper}`);
      }
      return data;
    },
    enabled: enabled && upper.length > 0,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    retry: 0,
  });
}

export type IntradayInterval = "1m" | "5m" | "15m" | "60m";

export interface MtfTimeframeItem {
  tf: "1D" | "1H" | "15m" | "5m";
  bias: "bull" | "bear" | "neutral";
  label: string;
  dist_ema20_pct: number | null;
}

export interface StockMtfSummary {
  symbol: string;
  items: MtfTimeframeItem[];
  alignment: "bull" | "bear" | "mixed";
  summary: string;
}

export function useStockMtf(symbol: string, enabled = true) {
  const upper = symbol.trim().toUpperCase();
  const session = useUsMarketSession();
  return useQuery({
    queryKey: ["stock-mtf", upper],
    queryFn: async () => {
      const res = await fetch(`/api/v1/stocks/${encodeURIComponent(upper)}/mtf`, {
        credentials: "include",
      });
      if (!res.ok) {
        throw new Error(`Failed to load MTF for ${upper} (HTTP ${res.status})`);
      }
      return (await res.json()) as StockMtfSummary;
    },
    enabled: enabled && upper.length > 0,
    staleTime: 60_000,
    refetchInterval: session === "regular" && upper.length > 0 ? 90_000 : false,
    refetchOnWindowFocus: false,
    retry: 0,
  });
}

export async function fetchStockIntradayFresh(
  symbol: string,
  interval: IntradayInterval = "5m",
): Promise<StockIntraday> {
  const upper = symbol.trim().toUpperCase();
  const res = await fetch(
    `/api/v1/stocks/${encodeURIComponent(upper)}/intraday?interval=${interval}&refresh=true`,
    { credentials: "include" },
  );
  if (!res.ok) {
    throw new Error(`Failed to refresh intraday for ${upper} (HTTP ${res.status})`);
  }
  return (await res.json()) as StockIntraday;
}

export function useStockIntraday(
  symbol: string,
  interval: IntradayInterval = "5m",
  enabled = true,
) {
  const upper = symbol.trim().toUpperCase();
  const session = useUsMarketSession();
  const pollMs =
    session === "regular"
      ? interval === "1m"
        ? 15_000
        : interval === "5m"
          ? 30_000
          : 60_000
      : session === "pre" || session === "post"
        ? 30_000
        : false;
  return useQuery({
    queryKey: ["stock-intraday", upper, interval],
    queryFn: async () => {
      const res = await fetch(
        `/api/v1/stocks/${encodeURIComponent(upper)}/intraday?interval=${interval}`,
        { credentials: "include" },
      );
      if (!res.ok) {
        throw new Error(`Failed to load intraday for ${upper} (HTTP ${res.status})`);
      }
      return (await res.json()) as StockIntraday;
    },
    enabled: enabled && upper.length > 0,
    staleTime: pollMs ? Math.max(10_000, pollMs - 5_000) : 60_000,
    refetchInterval: enabled && upper.length > 0 ? pollMs : false,
    refetchOnWindowFocus: true,
    retry: 0,
  });
}

export function useStockFinancials(symbol: string, enabled = true) {
  const upper = symbol.trim().toUpperCase();
  return useQuery({
    queryKey: ["stock-financials", upper],
    queryFn: async () => {
      const { data, error } = await apiClient.GET("/api/v1/stocks/{symbol}/financials", {
        params: { path: { symbol: upper } },
      });
      if (error || !data) {
        throw error ?? new Error(`Failed to load financials for ${upper}`);
      }
      return data;
    },
    enabled: enabled && upper.length > 0,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    retry: 0,
  });
}

/**
 * One request per page: quote + levels + quad signal + valuation + analyst
 * targets + 1Y OHLCV bars + peers all arrive together, so Tab 1 has no
 * request waterfall. Bars are cached server-side in `daily_bars` for 6h.
 */
export function useStockDetail(symbol: string) {
  const upper = symbol.trim().toUpperCase();
  const session = useUsMarketSession();
  const pollMs =
    session === "regular"
      ? 15_000
      : session === "pre" || session === "post" || session === "overnight"
        ? 30_000
        : false;
  return useQuery({
    queryKey: ["stock-detail", upper],
    queryFn: async () => {
      const { data, error } = await apiClient.GET("/api/v1/stocks/{symbol}", {
        params: { path: { symbol: upper } },
      });
      if (error || !data) {
        throw error ?? new Error(`Failed to load ${upper}`);
      }
      return data as StockDetail;
    },
    enabled: upper.length > 0,
    staleTime: pollMs ? Math.max(10_000, pollMs - 5_000) : 60_000,
    refetchInterval: upper.length > 0 ? pollMs : false,
    refetchOnWindowFocus: true,
    retry: 0,
  });
}
