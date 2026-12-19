import { apiClient } from "@/api/client";
import type { components } from "@/api/schema";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

export type WatchlistItem = components["schemas"]["WatchlistItemDTO"] & {
  pa_structure?: "bos_bull" | "choch_bull" | "bos_bear" | "choch_bear" | "ranging";
  pa_dist_poc_pct?: number | null;
  pa_near_bull_zone?: boolean;
  pa_breakout_5d_rate?: number | null;
};
export type SymbolSuggestion = components["schemas"]["SymbolSuggestionDTO"];

export type WatchlistQuotesData = {
  items: WatchlistItem[];
  missing_symbols: string[];
};

export function useWatchlistQuotes(symbols: string[]) {
  const joined = symbols.join(",");
  return useQuery<WatchlistQuotesData>({
    queryKey: ["watchlist", "quotes", joined],
    queryFn: async () => {
      if (!joined) return { items: [], missing_symbols: [] };
      const { data, error } = await apiClient.GET("/api/v1/watchlist/quotes", {
        params: { query: { symbols: joined } },
      });
      if (error || !data) {
        throw error ?? new Error("Failed to load watchlist quotes");
      }
      return data as WatchlistQuotesData;
    },
    refetchInterval: 60_000,
    meta: { persist: true },
  });
}

export function useRefreshWatchlistEvents(symbols: string[]) {
  const queryClient = useQueryClient();
  const joined = symbols.join(",");

  return useMutation({
    mutationFn: async () => {
      if (!joined) return { items: [], missing_symbols: [] } as WatchlistQuotesData;
      const { data, error } = await apiClient.GET("/api/v1/watchlist/quotes", {
        params: { query: { symbols: joined, refresh_events: true } },
      });
      if (error || !data) {
        throw error ?? new Error("Failed to refresh watchlist events");
      }
      return data as WatchlistQuotesData;
    },
    onSuccess: (data) => {
      queryClient.setQueryData(["watchlist", "quotes", joined], data);
    },
  });
}

export function useSymbolSearch(query: string) {
  const trimmed = query.trim();
  return useQuery({
    queryKey: ["watchlist", "search", trimmed],
    enabled: trimmed.length >= 1,
    queryFn: async () => {
      const { data, error } = await apiClient.GET("/api/v1/watchlist/search", {
        params: { query: { q: trimmed } },
      });
      if (error || !data) {
        throw error ?? new Error("Search failed");
      }
      return data.results;
    },
    staleTime: 60_000,
  });
}
