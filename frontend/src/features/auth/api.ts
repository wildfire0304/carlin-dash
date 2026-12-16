import { apiClient } from "@/api/client";
import type { components } from "@/api/schema";
import { useWatchlistStore } from "@/shared/stores/watchlist";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

export type AuthUser = components["schemas"]["UserDTO"];
export type AuthMeResponse = components["schemas"]["AuthMeResponse"];

function extractErrorMessage(error: unknown, fallback: string): string {
  if (error && typeof error === "object" && "detail" in error) {
    const detail = (error as { detail?: unknown }).detail;
    if (typeof detail === "string" && detail) return detail;
  }
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

async function syncWatchlistAfterAuth(): Promise<void> {
  const { data } = await apiClient.GET("/api/v1/auth/watchlist");
  const store = useWatchlistStore.getState();
  if (data && data.symbols.length > 0) {
    store.replaceAll(data.symbols, store.plans);
  } else if (store.symbols.length > 0) {
    await apiClient.PUT("/api/v1/watchlist/symbols", {
      body: { symbols: store.symbols },
    });
  }
}

export function useAuthMe() {
  return useQuery({
    queryKey: ["auth", "me"],
    queryFn: async () => {
      const { data, error } = await apiClient.GET("/api/v1/auth/me");
      if (error || !data) {
        return {
          authenticated: false,
          user: null,
          needs_bootstrap: false,
        } satisfies AuthMeResponse;
      }
      return data;
    },
    staleTime: 60_000,
    retry: false,
  });
}

export function useLoginMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: { account: string; password: string }) => {
      const { data, error } = await apiClient.POST("/api/v1/auth/login", { body });
      if (error || !data) {
        throw new Error(extractErrorMessage(error, "登录失败，请检查账号和密码"));
      }
      return data;
    },
    onSuccess: async (data) => {
      queryClient.setQueryData(["auth", "me"], data);
      await syncWatchlistAfterAuth().catch(() => {});
      void queryClient.invalidateQueries();
    },
  });
}

export function useRegisterMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: {
      username: string;
      password: string;
      email?: string;
      invite_code?: string;
    }) => {
      const { data, error } = await apiClient.POST("/api/v1/auth/register", { body });
      if (error || !data) {
        throw new Error(extractErrorMessage(error, "注册失败，请稍后重试"));
      }
      return data;
    },
    onSuccess: async (data) => {
      queryClient.setQueryData(["auth", "me"], data);
      await syncWatchlistAfterAuth().catch(() => {});
      void queryClient.invalidateQueries();
    },
  });
}

export function useLogoutMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const { error } = await apiClient.POST("/api/v1/auth/logout");
      if (error) {
        throw new Error(extractErrorMessage(error, "退出失败"));
      }
    },
    onSuccess: () => {
      queryClient.setQueryData(["auth", "me"], {
        authenticated: false,
        user: null,
        needs_bootstrap: false,
      } satisfies AuthMeResponse);
      queryClient.removeQueries({
        predicate: (query) => query.queryKey[0] !== "auth",
      });
    },
  });
}
