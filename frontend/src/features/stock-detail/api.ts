import { apiClient } from "@/api/client";
import type { components } from "@/api/schema";
import { useQuery } from "@tanstack/react-query";

export type StockDetail = components["schemas"]["StockDetailResponse"];
export type StockBar = components["schemas"]["BarDTO"];
export type StockProfile = components["schemas"]["ProfileDTO"];
export type StockAnalyst = components["schemas"]["AnalystDTO"];
export type StockPeer = components["schemas"]["PeerDTO"];

/**
 * One request per page: quote + levels + quad signal + valuation + analyst
 * targets + 1Y OHLCV bars + peers all arrive together, so Tab 1 has no
 * request waterfall. Bars are cached server-side in `daily_bars` for 6h.
 */
export function useStockDetail(symbol: string) {
  const upper = symbol.trim().toUpperCase();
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
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: 0,
  });
}
