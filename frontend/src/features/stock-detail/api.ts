import { apiClient } from "@/api/client";
import type { components } from "@/api/schema";
import { useUsMarketSession } from "@/shared/lib/useUsMarketSession";
import { useQuery } from "@tanstack/react-query";

export type StockDetail = components["schemas"]["StockDetailResponse"];
export type StockBar = components["schemas"]["BarDTO"];
export type StockProfile = components["schemas"]["ProfileDTO"];
export type StockAnalyst = components["schemas"]["AnalystDTO"];
export type StockPeer = components["schemas"]["PeerDTO"];
export type StockFinancials = components["schemas"]["StockFinancialsResponse"];
export type StockIntraday = components["schemas"]["IntradayResponse"];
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
    meta: { persist: true },
  });
}

export type IntradayInterval = "1m" | "5m";

export function useStockIntraday(
  symbol: string,
  interval: IntradayInterval = "5m",
  enabled = true,
) {
  const upper = symbol.trim().toUpperCase();
  return useQuery({
    queryKey: ["stock-intraday", upper, interval],
    queryFn: async () => {
      const { data, error } = await apiClient.GET("/api/v1/stocks/{symbol}/intraday", {
        params: { path: { symbol: upper }, query: { interval } },
      });
      if (error || !data) {
        throw error ?? new Error(`Failed to load intraday for ${upper}`);
      }
      return data;
    },
    enabled: enabled && upper.length > 0,
    staleTime: 60_000,
    refetchInterval: enabled && upper.length > 0 ? 60_000 : false,
    refetchOnWindowFocus: false,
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
    meta: { persist: true },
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
  const isRegular = session === "regular";
  return useQuery({
    queryKey: ["stock-detail", upper],
    queryFn: async () => {
      const { data, error } = await apiClient.GET("/api/v1/stocks/{symbol}", {
        params: { path: { symbol: upper } },
      });
      if (error || !data) {
        throw error ?? new Error(`Failed to load ${upper}`);
      }
      return data;
    },
    enabled: upper.length > 0,
    staleTime: isRegular ? 30_000 : 60_000,
    refetchInterval: isRegular && upper.length > 0 ? 60_000 : false,
    refetchOnWindowFocus: false,
    retry: 0,
    meta: { persist: true },
  });
}
