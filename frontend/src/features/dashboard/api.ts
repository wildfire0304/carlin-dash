import { apiClient } from "@/api/client";
import type { components } from "@/api/schema";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

export type DashboardOverview = components["schemas"]["DashboardOverviewResponse"];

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
