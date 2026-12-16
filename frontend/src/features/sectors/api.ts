import { apiClient } from "@/api/client";
import type { components } from "@/api/schema";
import { useQuery } from "@tanstack/react-query";

export type SectorsWorkspace = components["schemas"]["SectorsWorkspaceResponse"];
export type SectorDetail = components["schemas"]["SectorDetailDTO"];
export type SectorConstituent = components["schemas"]["SectorConstituentDTO"];
export type RotationRank = components["schemas"]["RotationRankDTO"];
export type AiStage = components["schemas"]["AiStageDTO"];
export type AiSubsector = components["schemas"]["AiSubsectorDTO"];
export type SupplyLink = components["schemas"]["SupplyLinkDTO"];

export function useSectorsWorkspace() {
  return useQuery({
    queryKey: ["sectors", "workspace"],
    queryFn: async () => {
      const { data, error } = await apiClient.GET("/api/v1/sectors/workspace");
      if (error || !data) {
        throw error ?? new Error("Failed to load sectors workspace");
      }
      return data;
    },
    refetchInterval: 60_000,
    meta: { persist: true },
  });
}
