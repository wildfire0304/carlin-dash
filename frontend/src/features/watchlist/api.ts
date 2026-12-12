import { apiClient } from "@/api/client";
import type { components } from "@/api/schema";
import { useQuery } from "@tanstack/react-query";

export type WatchlistItem = components["schemas"]["WatchlistItemDTO"];
export type SymbolSuggestion = components["schemas"]["SymbolSuggestionDTO"];

export function useWatchlistQuotes(symbols: string[]) {
  const joined = symbols.join(",");
  return useQuery({
    queryKey: ["watchlist", "quotes", joined],
    queryFn: async () => {
      if (!joined) return { items: [], missing_symbols: [] };
      const { data, error } = await apiClient.GET("/api/v1/watchlist/quotes", {
        params: { query: { symbols: joined } },
      });
      if (error || !data) {
        throw error ?? new Error("Failed to load watchlist quotes");
      }
      return data;
    },
    refetchInterval: 60_000,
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
