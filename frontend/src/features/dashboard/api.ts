import { apiClient } from "@/api/client";
import type { components } from "@/api/schema";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

export type DashboardOverview = components["schemas"]["DashboardOverviewResponse"];

export interface LiveBenchmarkQuote {
  symbol: string;
  price: number;
  change_pct: number | null;
  proxy_symbol?: string | null;
  proxy_label?: string | null;
  proxy_price?: number | null;
  proxy_change_pct?: number | null;
}

export interface LiveBenchmarksResponse {
  updated_at: string;
  session: "pre" | "regular" | "post" | "closed";
  items: Record<string, LiveBenchmarkQuote>;
}

export function useDashboardOverview() {
  return useQuery({
    queryKey: ["dashboard", "overview"],
    queryFn: async () => {
      const { data, error } = await apiClient.GET("/api/v1/dashboard/overview");
      if (error || !data) {
        throw error ?? new Error("Failed to load market overview");
      }
      return data;
    },
    refetchInterval: 60_000,
    meta: { persist: true },
  });
}

export function useLiveBenchmarks() {
  return useQuery({
    queryKey: ["dashboard", "benchmarks-live"],
    queryFn: async () => {
      const res = await fetch("/api/v1/dashboard/benchmarks/live", {
        credentials: "include",
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      return (await res.json()) as LiveBenchmarksResponse;
    },
    refetchInterval: 30_000,
    staleTime: 20_000,
  });
}

export function useTriggerDashboardSync() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const { data, error } = await apiClient.POST("/api/v1/dashboard/sync");
      if (error || !data) {
        throw error ?? new Error("Sync failed");
      }
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["dashboard", "overview"] });
    },
  });
}
