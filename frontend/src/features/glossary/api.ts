import { useQuery } from "@tanstack/react-query";

export interface GlossaryCategory {
  id: string;
  name: string;
  descZh: string;
  descEn: string;
  count: number;
}

export interface GlossaryRelatedRoute {
  label: string;
  to: string;
}

export interface GlossaryTerm {
  id: string;
  cat: string;
  zh: string;
  en: string;
  aliases: string[];
  descZh: string;
  descEn: string;
  exZh: string;
  exEn: string;
  related?: GlossaryRelatedRoute;
}

export interface GlossaryDataset {
  version: string;
  total: number;
  categories: GlossaryCategory[];
  terms: GlossaryTerm[];
}

async function fetchGlossaryDataset(): Promise<GlossaryDataset> {
  const res = await fetch("/data/glossary.json", { cache: "force-cache" });
  if (!res.ok) {
    throw new Error(`加载术语库失败 (HTTP ${res.status})`);
  }
  return (await res.json()) as GlossaryDataset;
}

export function useGlossaryDataset() {
  return useQuery({
    queryKey: ["glossary-dataset"],
    queryFn: fetchGlossaryDataset,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
  });
}
