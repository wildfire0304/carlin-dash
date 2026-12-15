import { apiClient } from "@/api/client";
import type { components } from "@/api/schema";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

export type InsiderTradeItem = components["schemas"]["InsiderTradeDTO"];
export type InsiderListResponse = components["schemas"]["InsiderListResponse"];
export type ShortInterestItem = components["schemas"]["ShortInterestItemDTO"];
export type OwnershipItem = components["schemas"]["OwnershipItemDTO"];
export type StockChipsResponse = components["schemas"]["StockChipsResponse"];

export function useStockChips(symbol: string | undefined) {
  return useQuery({
    queryKey: ["chips", "stock", symbol?.toUpperCase() ?? ""],
    enabled: Boolean(symbol),
    queryFn: async () => {
      const { data, error } = await apiClient.GET("/api/v1/chips/stock/{symbol}", {
        params: { path: { symbol: symbol ?? "" } },
      });
      if (error || !data) {
        throw error ?? new Error("Failed to load stock chips");
      }
      return data;
    },
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    meta: { persist: true },
  });
}

export function useInsiderTrades(symbol?: string) {
  return useQuery({
    queryKey: ["chips", "insider", symbol ?? "all"],
    queryFn: async () => {
      const { data, error } = await apiClient.GET("/api/v1/chips/insider", {
        params: { query: symbol ? { symbol, limit: 200 } : { limit: 5000 } },
      });
      if (error || !data) {
        throw error ?? new Error("Failed to load insider trades");
      }
      return data;
    },
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    meta: { persist: !symbol },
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

export function useShortInterest() {
  return useQuery({
    queryKey: ["chips", "shorts"],
    queryFn: async () => {
      const { data, error } = await apiClient.GET("/api/v1/chips/shorts");
      if (error || !data) {
        throw error ?? new Error("Failed to load short interest");
      }
      return data;
    },
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    meta: { persist: true },
  });
}

export function useInstitutionalOwnership() {
  return useQuery({
    queryKey: ["chips", "ownership"],
    queryFn: async () => {
      const { data, error } = await apiClient.GET("/api/v1/chips/ownership");
      if (error || !data) {
        throw error ?? new Error("Failed to load institutional ownership");
      }
      return data;
    },
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    meta: { persist: true },
  });
}

export function useSyncChipsOwnership() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const { data, error } = await apiClient.POST("/api/v1/chips/ownership/sync", {});
      if (error || !data) {
        throw error ?? new Error("Failed to sync chips ownership");
      }
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["chips", "shorts"] });
      qc.invalidateQueries({ queryKey: ["chips", "ownership"] });
    },
  });
}
