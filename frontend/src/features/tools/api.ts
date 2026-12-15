import { apiClient } from "@/api/client";
import type { components } from "@/api/schema";
import { useQuery } from "@tanstack/react-query";

export type ScreenerItem = components["schemas"]["ScreenerItemDTO"];
export type ScreenerUniverse = components["schemas"]["ScreenerUniverseResponse"];
export type ScreenerFilterOption = components["schemas"]["FilterOptionDTO"];

/**
 * The full precomputed universe is fetched once (582 rows, ~580 KB) and every
 * filter / preset / sort runs client-side. Upstream cost per interaction is 0,
 * which is the whole point of the offline-precompute architecture.
 */
export function useScreenerUniverse() {
  return useQuery({
    queryKey: ["tools", "screener", "universe"],
    queryFn: async () => {
      const { data, error } = await apiClient.GET("/api/v1/screener/universe");
      if (error || !data) {
        throw error ?? new Error("Failed to load screener universe");
      }
      return data;
    },
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    meta: { persist: true },
  });
}
