import { apiClient } from "@/api/client";
import type { components } from "@/api/schema";
import { useUsMarketSession } from "@/shared/lib/useUsMarketSession";
import { useQuery } from "@tanstack/react-query";

export type ChainOverview = components["schemas"]["ChainOverviewResponse"];
export type ChainStage = components["schemas"]["ChainStageDTO"];
export type ChainSubsector = components["schemas"]["ChainSubsectorDTO"];
export type ChainMember = components["schemas"]["ChainMemberDTO"];
export type PhotonicsSegment = components["schemas"]["PhotonicsSegmentDTO"];
export type ChainTrack = components["schemas"]["ChainTrackDTO"];
export type BenchmarkMetric = components["schemas"]["BenchmarkMetricDTO"];
export type SupplyRelations = components["schemas"]["SupplyRelationsDTO"];
export type SupplyRelationItem = components["schemas"]["SupplyRelationItemDTO"];

export function useChainOverview() {
  const session = useUsMarketSession();
  const isRegular = session === "regular";
  return useQuery({
    queryKey: ["chain", "overview"],
    queryFn: async () => {
      const { data, error } = await apiClient.GET("/api/v1/chain/overview");
      if (error || !data) {
        throw error ?? new Error("Failed to load chain overview");
      }
      return data;
    },
    staleTime: isRegular ? 30_000 : 60_000,
    refetchInterval: isRegular ? 60_000 : false,
    meta: { persist: true },
  });
}

export function useSymbolSupplyRelations(symbol: string | undefined) {
  return useQuery({
    queryKey: ["chain", "relations", symbol],
    enabled: Boolean(symbol),
    queryFn: async () => {
      const { data, error } = await apiClient.GET("/api/v1/chain/relations/{symbol}", {
        params: { path: { symbol: symbol ?? "" } },
      });
      if (error || !data) {
        return null;
      }
      return data;
    },
    staleTime: 300_000,
  });
}
