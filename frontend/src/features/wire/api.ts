import { apiClient } from "@/api/client";
import type { components } from "@/api/schema";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

export type WireItem = components["schemas"]["WireItemDTO"];
export type WireFeedResponse = components["schemas"]["WireFeedResponse"];
export type WireAlertConfig = components["schemas"]["WireAlertConfigDTO"];
export type WireAlertConfigUpdate = components["schemas"]["WireAlertConfigUpdateRequest"];
export type WireAlertLog = components["schemas"]["WireAlertLogDTO"];

export function useWireFeed(
  symbol?: string,
  options?: { limit?: number; refetchIntervalMs?: number | false; refresh?: boolean },
) {
  const limit = options?.limit ?? 300;
  const refresh = options?.refresh ?? false;
  return useQuery({
    queryKey: ["wire", "feed", symbol?.toUpperCase() ?? "all", limit, refresh],
    queryFn: async () => {
      const { data, error } = await apiClient.GET("/api/v1/wire/feed", {
        params: {
          query: symbol
            ? { symbol: symbol.toUpperCase(), limit }
            : { limit, ...(refresh ? { refresh: true } : {}) },
        },
      });
      if (error || !data) {
        throw error ?? new Error("Failed to load wire feed");
      }
      return data;
    },
    staleTime: 30_000,
    refetchInterval: options?.refetchIntervalMs ?? false,
    refetchOnWindowFocus: false,
    // Keep the previous list on screen on global /wire while refresh flag toggles;
    // do not leak another ticker's feed when switching /stock/:symbol.
    placeholderData: symbol ? undefined : (prev) => prev,
    meta: { persist: true },
  });
}

export function useSyncWireFeed() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const { data, error } = await apiClient.POST("/api/v1/wire/sync");
      if (error || !data) {
        throw error ?? new Error("Failed to sync wire feed");
      }
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["wire", "feed"] });
      qc.invalidateQueries({ queryKey: ["wire", "alerts", "logs"] });
    },
  });
}

export function useWireAlertConfig() {
  return useQuery({
    queryKey: ["wire", "alerts", "config"],
    queryFn: async () => {
      const { data, error } = await apiClient.GET("/api/v1/wire/alerts/config");
      if (error || !data) {
        throw error ?? new Error("Failed to load alert config");
      }
      return data;
    },
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
}

export function useUpdateWireAlertConfig() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: WireAlertConfigUpdate) => {
      const { data, error } = await apiClient.PUT("/api/v1/wire/alerts/config", {
        body,
      });
      if (error || !data) {
        throw error ?? new Error("Failed to update alert config");
      }
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["wire", "alerts", "config"] });
    },
  });
}

export function useTestWireAlert() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const { data, error } = await apiClient.POST("/api/v1/wire/alerts/test");
      if (error || !data) {
        throw error ?? new Error("测试推送失败，请先保存有效配置");
      }
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["wire", "alerts", "logs"] });
    },
  });
}

export function useTriggerWireDigest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (kind: "close" | "premarket") => {
      const { data, error } = await apiClient.POST("/api/v1/wire/alerts/digest", {
        params: { query: { kind } },
      });
      if (error || !data) {
        throw error ?? new Error("触发摘要推送失败，请先保存有效配置");
      }
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["wire", "alerts", "logs"] });
    },
  });
}

export function useWireAlertLogs() {
  return useQuery({
    queryKey: ["wire", "alerts", "logs"],
    queryFn: async () => {
      const { data, error } = await apiClient.GET("/api/v1/wire/alerts/logs");
      if (error || !data) {
        throw error ?? new Error("Failed to load alert logs");
      }
      return data;
    },
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    meta: { persist: true },
  });
}

export interface WireTweetItem {
  external_id: string;
  author_name: string;
  author_handle: string;
  author_avatar: string;
  text: string;
  summary_cn: string;
  symbols: string[];
  sentiment: "bullish" | "bearish" | "neutral";
  url: string;
  media_urls: string[];
  published_at: string;
  received_at: string;
}

export interface WireTweetsResponse {
  total_items: number;
  authors: string[];
  items: WireTweetItem[];
}

export function useWireTweets(options?: { limit?: number; refetchIntervalMs?: number | false }) {
  const limit = options?.limit ?? 200;
  return useQuery({
    queryKey: ["wire", "tweets", limit],
    queryFn: async () => {
      const res = await fetch(`/api/v1/wire/tweets?limit=${limit}`, {
        credentials: "include",
      });
      if (!res.ok) {
        throw new Error(`Failed to load tweets (${res.status})`);
      }
      return (await res.json()) as WireTweetsResponse;
    },
    staleTime: 20_000,
    refetchInterval: options?.refetchIntervalMs ?? false,
    refetchOnWindowFocus: false,
  });
}
