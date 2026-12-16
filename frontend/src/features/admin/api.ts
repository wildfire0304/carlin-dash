import { apiClient } from "@/api/client";
import type { components } from "@/api/schema";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

export type AdminOverview = components["schemas"]["AdminOverviewResponse"];
export type PipelineJob = components["schemas"]["PipelineJobDTO"];
export type CollectionStat = components["schemas"]["CollectionStatDTO"];
export type JobRunLog = components["schemas"]["JobRunLogDTO"];

export function useAdminOverview() {
  return useQuery({
    queryKey: ["admin", "overview"],
    queryFn: async () => {
      const { data, error } = await apiClient.GET("/api/v1/admin/overview");
      if (error || !data) {
        throw error ?? new Error("Failed to load admin overview");
      }
      return data;
    },
    staleTime: 10_000,
    refetchInterval: 15_000,
    refetchOnWindowFocus: false,
  });
}

export function useTriggerAdminJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (jobId: string) => {
      const { data, error } = await apiClient.POST("/api/v1/admin/jobs/{job_id}/run", {
        params: { path: { job_id: jobId } },
      });
      if (error || !data) {
        throw error ?? new Error(`Failed to trigger job ${jobId}`);
      }
      return data;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["admin", "overview"] });
    },
  });
}

export function useToggleAdminJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ jobId, enabled }: { jobId: string; enabled: boolean }) => {
      const { data, error } = await apiClient.POST("/api/v1/admin/jobs/{job_id}/toggle", {
        params: { path: { job_id: jobId } },
        body: { enabled },
      });
      if (error || !data) {
        throw error ?? new Error(`Failed to toggle job ${jobId}`);
      }
      return data;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["admin", "overview"] });
    },
  });
}
