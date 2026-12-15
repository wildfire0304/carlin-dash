import { apiClient } from "@/api/client";
import type { components } from "@/api/schema";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

export type InsiderTradeItem = components["schemas"]["InsiderTradeDTO"];
export type InsiderListResponse = components["schemas"]["InsiderListResponse"];

export function useInsiderTrades(symbol?: string) {
  return useQuery({
    queryKey: ["chips", "insider", symbol ?? "all"],
    queryFn: async () => {
      const { data, error } = await apiClient.GET("/api/v1/chips/insider", {
        params: { query: symbol ? { symbol, limit: 200 } : { limit: 300 } },
      });
      if (error || !data) {
        throw error ?? new Error("Failed to load insider trades");
      }
      return data;
    },
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
}

export function useSyncInsiderTrades() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const { data, error } = await apiClient.POST("/api/v1/chips/insider/sync", {
        params: { query: { lookback_days: 60 } },
      });
      if (error || !data) {
        throw error ?? new Error("Failed to sync SEC Form 4");
      }
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["chips", "insider"] });
    },
  });
}
