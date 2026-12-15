import { apiClient } from "@/api/client";
import type { components } from "@/api/schema";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

export type CalendarOverview = components["schemas"]["CalendarOverviewResponse"];
export type CalendarEarningsEvent = components["schemas"]["CalendarEarningsEventDTO"];
export type CalendarMacroEvent = components["schemas"]["CalendarMacroEventDTO"];
export type CalendarCompanyEvent = components["schemas"]["CalendarCompanyEventDTO"];
export type CalendarDailySignal = components["schemas"]["CalendarDailySignalDTO"];
export type CalendarMarketNotice = components["schemas"]["CalendarMarketNoticeDTO"];
export type EarningsArchiveItem = components["schemas"]["EarningsArchiveItemDTO"];

export function useCalendarEarnings(month: string) {
  return useQuery({
    queryKey: ["calendar", "earnings", month],
    queryFn: async () => {
      const { data, error } = await apiClient.GET("/api/v1/calendar/earnings", {
        params: { query: { month } },
      });
      if (error || !data) {
        throw error ?? new Error("Failed to load calendar earnings");
      }
      return data;
    },
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    meta: { persist: true },
  });
}

export function useSyncCalendarEarnings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const { data, error } = await apiClient.POST("/api/v1/calendar/sync");
      if (error || !data) {
        throw error ?? new Error("Failed to sync calendar earnings");
      }
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["calendar", "earnings"] });
    },
  });
}
