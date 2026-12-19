import { apiClient } from "@/api/client";
import type { components } from "@/api/schema";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";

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

export type ChipsSyncScope = "core" | "all";
export type ShortInterestListResponse = components["schemas"]["ShortInterestListResponse"];
export type OwnershipListResponse = components["schemas"]["OwnershipListResponse"];

const BG_SYNC_POLL_MS = 8_000;
const BG_SYNC_MAX_MS = 240_000;

export function useSyncChipsOwnership() {
  const qc = useQueryClient();
  const [backgroundSyncing, setBackgroundSyncing] = useState(false);
  const timerRef = useRef<number | null>(null);

  const stopPolling = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setBackgroundSyncing(false);
  }, []);

  useEffect(() => stopPolling, [stopPolling]);

  const syncedStamp = useCallback(
    (queryKey: readonly unknown[]) =>
      qc.getQueryData<{ last_synced_at?: string | null }>(queryKey)?.last_synced_at ?? null,
    [qc],
  );

  const mutation = useMutation({
    mutationFn: async (scope: ChipsSyncScope = "core") => {
      const { data, error } = await apiClient.POST("/api/v1/chips/ownership/sync", {
        params: { query: { scope } },
      });
      if (error || !data) {
        throw error ?? new Error("Failed to sync chips ownership");
      }
      return data;
    },
    onSuccess: (data) => {
      if (!data.background) {
        qc.invalidateQueries({ queryKey: ["chips", "shorts"] });
        qc.invalidateQueries({ queryKey: ["chips", "ownership"] });
        return;
      }
      // Full-universe sync runs server-side (~1-2 min). Poll the cached list until
      // `last_synced_at` advances so the UI reflects the fresh snapshot automatically.
      const baseline = syncedStamp(["chips", "shorts"]);
      const startedAt = Date.now();
      stopPolling();
      setBackgroundSyncing(true);
      timerRef.current = window.setInterval(async () => {
        if (Date.now() - startedAt > BG_SYNC_MAX_MS) {
          stopPolling();
          qc.invalidateQueries({ queryKey: ["chips", "shorts"] });
          qc.invalidateQueries({ queryKey: ["chips", "ownership"] });
          return;
        }
        await Promise.all([
          qc.invalidateQueries({ queryKey: ["chips", "shorts"] }),
          qc.invalidateQueries({ queryKey: ["chips", "ownership"] }),
        ]);
        const current = syncedStamp(["chips", "shorts"]);
        if (current && current !== baseline) {
          stopPolling();
        }
      }, BG_SYNC_POLL_MS);
    },
    onError: () => {
      stopPolling();
    },
  });

  return { ...mutation, backgroundSyncing };
}
