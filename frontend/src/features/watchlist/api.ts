import { apiClient } from "@/api/client";
import type { components } from "@/api/schema";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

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
    meta: { persist: true },
  });
}

export function useRefreshWatchlistEvents(symbols: string[]) {
  const queryClient = useQueryClient();
  const joined = symbols.join(",");

  return useMutation({
    mutationFn: async () => {
      if (!joined) return { items: [], missing_symbols: [] };
      const { data, error } = await apiClient.GET("/api/v1/watchlist/quotes", {
        params: { query: { symbols: joined, refresh_events: true } },
      });
      if (error || !data) {
        throw error ?? new Error("Failed to refresh watchlist events");
      }
      return data;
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
