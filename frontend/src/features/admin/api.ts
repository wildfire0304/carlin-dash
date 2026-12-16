import { apiClient } from "@/api/client";
import type { components } from "@/api/schema";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

export type AdminOverview = components["schemas"]["AdminOverviewResponse"];
export type PipelineJob = components["schemas"]["PipelineJobDTO"];
export type CollectionStat = components["schemas"]["CollectionStatDTO"];
export type JobRunLog = components["schemas"]["JobRunLogDTO"];
export type InviteCode = components["schemas"]["InviteCodeDTO"];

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

export function useAdminInvites() {
  return useQuery({
    queryKey: ["admin", "invites"],
    queryFn: async () => {
      const { data, error } = await apiClient.GET("/api/v1/admin/invites");
      if (error || !data) {
        throw error ?? new Error("Failed to load invite codes");
      }
      return data;
    },
    staleTime: 10_000,
  });
}

export function useCreateAdminInvite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: { note?: string; max_uses?: number }) => {
      const { data, error } = await apiClient.POST("/api/v1/admin/invites", {
        body: { note: body.note ?? "", max_uses: body.max_uses ?? 1 },
      });
      if (error || !data) {
        throw error ?? new Error("生成邀请码失败");
      }
      return data;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["admin", "invites"] });
    },
  });
}

export function useToggleAdminInvite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (code: string) => {
      const { data, error } = await apiClient.PATCH("/api/v1/admin/invites/{code}/toggle", {
        params: { path: { code } },
      });
      if (error || !data) {
        throw error ?? new Error("切换邀请码状态失败");
      }
      return data;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["admin", "invites"] });
    },
  });
}

export function useDeleteAdminInvite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (code: string) => {
      const { data, error } = await apiClient.DELETE("/api/v1/admin/invites/{code}", {
        params: { path: { code } },
      });
      if (error || !data) {
        throw error ?? new Error("删除邀请码失败");
      }
      return data;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["admin", "invites"] });
    },
  });
}
