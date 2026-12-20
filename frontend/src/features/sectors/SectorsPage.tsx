import { useTriggerDashboardSync } from "@/features/dashboard/api";
import { AiChainFlowStrip } from "@/features/sectors/AiChainInsights";
import {
  type HeatmapMetric,
  SectorTreemap,
  type WeightMode,
} from "@/features/sectors/SectorTreemap";
import {
  type SectorConstituent,
  type SectorDetail,
  useSectorsWorkspace,
} from "@/features/sectors/api";
import {
  CLOSE_COL_HINT,
  ClosePriceFallback,
  ExtSessionTag,
  HeaderHint,
  PrevCloseCell,
  PriceCell,
  SessionChangeCell,
} from "@/features/tools/cells";
import { Sparkline } from "@/shared/components/Sparkline";
import {
  compareNullableNumbers,
  formatPrice,
  formatSignedPct,
  resolveBatchSession,
  resolveQuoteSession,
  sessionChangeSortValue,
} from "@/shared/lib/format";
import { useUrlParam } from "@/shared/lib/urlState";
import { useUsMarketSession } from "@/shared/lib/useUsMarketSession";
import { usePreferencesStore } from "@/shared/stores/preferences";
import { useWatchlistStore } from "@/shared/stores/watchlist";
import { ArrowUpDown, ChevronLeft, Cpu, Layers, RefreshCw, Star } from "lucide-react";
import { useMemo } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";

type ViewPerspective = "ai_chain" | "themes";
type RotationHorizon = "1w" | "1m" | "3m";
type SortField =
  | "change_pct"
  | "ext_change_pct"
  | "drawdown_52w_pct"
  | "dist_ma50_pct"
  | "market_cap"
  | "gross_margin_pct";

function formatMarketCapCompact(cap: number | null | undefined): string {
  if (!cap || cap <= 0) return "—";
  if (cap >= 1e12) return `${(cap / 1e12).toFixed(2)}T`;
  if (cap >= 1e9) return `${(cap / 1e9).toFixed(0)}B`;
  return `${(cap / 1e6).toFixed(0)}M`;
}

function pctBadgeClass(val: number | null | undefined): string {
  if (val === null || val === undefined) {
    return "bg-[var(--bg-elevated)] text-[var(--text-muted)]";
  }
  return val >= 0 ? "bg-[var(--up-bg)] text-[var(--up)]" : "bg-[var(--down-bg)] text-[var(--down)]";
}

function pctTextClass(val: number | null | undefined): string {
  if (val === null || val === undefined) return "text-[var(--text-muted)]";
  return val >= 0 ? "text-[var(--up)]" : "text-[var(--down)]";
}

function regimePillClass(tag: string): string {
  if (tag === "强势放量") return "bg-[var(--up-bg)] text-[var(--up)]";
  if (tag === "强势缩量") return "bg-[var(--accent-brand)]/15 text-[var(--accent-brand)]";
  if (tag === "弱势放量") return "bg-amber-500/15 text-amber-400";
  return "bg-[var(--down-bg)] text-[var(--down)]";
}

export function SectorsPage() {
  const navigate = useNavigate();
  const [, setSearchParams] = useSearchParams();
  const { colorScheme } = usePreferencesStore();
  const { symbols: watchlist, toggleSymbol } = useWatchlistStore();
  const { data, isLoading } = useSectorsWorkspace();
  const syncMutation = useTriggerDashboardSync();
  const clientSession = useUsMarketSession();
  const sampleConstituents = data?.sectors?.[0]?.constituents ?? [];
  const session = resolveBatchSession(sampleConstituents, clientSession);
  const isExt = session !== "regular" && session !== "closed";

  const [perspective] = useUrlParam<ViewPerspective>("view", "ai_chain", ["ai_chain", "themes"]);
  const [metric, setMetric] = useUrlParam<HeatmapMetric>("metric", "change_pct", [
    "change_pct",
    "ext_change_pct",
    "ret_1w_pct",
    "ret_1m_pct",
    "drawdown_52w_pct",
  ]);
  // Outside regular hours the default stays on the previous regular close (昨收涨跌);
  // the ext-hours metric only exists while pre/post session is active.
  const effectiveMetric: HeatmapMetric =
    metric === "ext_change_pct" && !isExt ? "change_pct" : metric;
  const [weightMode, setWeightMode] = useUrlParam<WeightMode>("weight", "balanced", [
    "balanced",
    "mcap",
    "equal",
  ]);
  const [stageParam, setStageParam] = useUrlParam<string>("stage", "");
  const activeAiStageKey = stageParam || null;
  const setActiveAiStageKey = (next: string | null) => setStageParam(next ?? "");
  const [groupParam, setGroupParam] = useUrlParam<string>("group", "");
  const activeGroupKey = groupParam || null;
  const setActiveGroupKey = (next: string | null) => setGroupParam(next ?? "");
  const [allGroupsSelected] = useUrlParam<string>("all", "");
  const isAllGroups = allGroupsSelected === "1";

  const selectAiStage = (nextStage: string | null) => {
    setSearchParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        if (nextStage) p.set("stage", nextStage);
        else p.delete("stage");
        p.delete("group");
        p.delete("all");
        return p;
      },
      { replace: true },
    );
  };
  const switchPerspective = (nextView: ViewPerspective) => {
    setSearchParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        if (nextView === "ai_chain") p.delete("view");
        else p.set("view", nextView);
        p.delete("stage");
        p.delete("group");
        p.delete("all");
        return p;
      },
      { replace: true },
    );
  };
  const selectDetailGroup = (key: string | null) => {
    setSearchParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        if (key === "__all__") {
          p.delete("group");
          p.set("all", "1");
        } else if (key) {
          p.set("group", key);
          p.delete("all");
        } else {
          p.delete("group");
          p.delete("all");
        }
        return p;
      },
      { replace: true },
    );
  };
  const [horizon, setHorizon] = useUrlParam<RotationHorizon>("horizon", "1m", ["1w", "1m", "3m"]);
  const defaultSortField: SortField = isExt ? "ext_change_pct" : "change_pct";
  const [sortField, setSortField] = useUrlParam<SortField>("sort", defaultSortField, [
    "change_pct",
    "ext_change_pct",
    "drawdown_52w_pct",
    "dist_ma50_pct",
    "market_cap",
    "gross_margin_pct",
  ]);
  const effectiveSortField: SortField =
    sortField === "ext_change_pct" && !isExt ? "change_pct" : sortField;

  const activeAiStage = useMemo(() => {
    if (!data?.ai_chain?.length || !activeAiStageKey) return null;
    return data.ai_chain.find((s) => s.key === activeAiStageKey) ?? null;
  }, [data?.ai_chain, activeAiStageKey]);

  // Build normalized SectorDetail[] fed into SectorTreemap based on current perspective
  const treemapGroups: SectorDetail[] = useMemo(() => {
    if (!data) return [];
    if (perspective === "themes") {
      return data.sectors ?? [];
    }
    // AI Industry Chain: if a primary stage is selected, show its secondary subsectors;
    // otherwise show all 8 primary stages (deduped constituents per stage).
    const stages = data.ai_chain ?? [];
    if (activeAiStage) {
      return activeAiStage.subsectors.map((sub) => ({
        key: sub.key,
        name_cn: sub.name_cn,
        name_en: sub.key,
        stock_count: sub.stock_count,
        avg_change_pct: sub.avg_change_pct,
        avg_ret_1w_pct: sub.avg_ret_1w_pct,
        avg_ret_1m_pct: sub.avg_ret_1m_pct,
        avg_drawdown_52w_pct: sub.avg_drawdown_52w_pct,
        constituents: sub.constituents,
      }));
    }
    return stages.map((st) => {
      const seen = new Map<string, SectorConstituent>();
      for (const sub of st.subsectors) {
        for (const c of sub.constituents) {
          if (!seen.has(c.symbol)) seen.set(c.symbol, c);
        }
      }
      const stageDenom =
        st.total_market_cap > 0
          ? st.total_market_cap
          : Array.from(seen.values()).reduce((acc, c) => acc + (c.market_cap ?? 0), 0);
      const deduped = Array.from(seen.values())
        .sort((a, b) => (b.market_cap ?? 0) - (a.market_cap ?? 0))
        .map((c) => ({
          ...c,
          cap_share_pct:
            stageDenom > 0 && c.market_cap
              ? Number(((c.market_cap / stageDenom) * 100).toFixed(1))
              : c.cap_share_pct,
        }));
      return {
        key: st.key,
        name_cn: st.name_cn,
        name_en: st.name_en,
        stock_count: deduped.length,
        avg_change_pct: st.avg_change_pct,
        avg_ret_1w_pct: st.avg_ret_1w_pct,
        avg_ret_1m_pct: st.avg_ret_1m_pct,
        avg_drawdown_52w_pct: st.avg_drawdown_52w_pct,
        constituents: deduped,
      };
    });
  }, [data, perspective, activeAiStage]);

  // Deduplicated "全部" aggregate across all current treemapGroups (for right-side table)
  const allCombinedGroup: SectorDetail | null = useMemo(() => {
    if (!treemapGroups.length) return null;
    const seen = new Map<string, SectorConstituent>();
    for (const grp of treemapGroups) {
      for (const c of grp.constituents) {
        if (!seen.has(c.symbol)) seen.set(c.symbol, c);
      }
    }
    const items = Array.from(seen.values());
    const totalCap = items.reduce((acc, c) => acc + (c.market_cap ?? 0), 0);
    const avgOf = (vals: Array<number | null | undefined>) => {
      const valid = vals.filter((v): v is number => v !== null && v !== undefined);
      return valid.length ? valid.reduce((a, b) => a + b, 0) / valid.length : null;
    };
    const withShare = items.map((c) => ({
      ...c,
      cap_share_pct:
        totalCap > 0 && c.market_cap
          ? Number(((c.market_cap / totalCap) * 100).toFixed(1))
          : c.cap_share_pct,
    }));
    const label = activeAiStage
      ? `${activeAiStage.name_cn} · 全部`
      : perspective === "ai_chain"
        ? "AI 产业链全部"
        : "12 赛道全部";
    return {
      key: "__all__",
      name_cn: label,
      name_en: "All",
      stock_count: withShare.length,
      avg_change_pct: avgOf(withShare.map((c) => c.change_pct)) ?? 0,
      avg_ret_1w_pct: avgOf(withShare.map((c) => c.ret_1w_pct)),
      avg_ret_1m_pct: avgOf(withShare.map((c) => c.ret_1m_pct)),
      avg_drawdown_52w_pct: avgOf(withShare.map((c) => c.drawdown_52w_pct)) ?? 0,
      constituents: withShare,
    };
  }, [treemapGroups, activeAiStage, perspective]);

  const selectedDetailGroup = useMemo(() => {
    if (!treemapGroups.length) return null;
    if (isAllGroups || !activeGroupKey) {
      return allCombinedGroup ?? treemapGroups[0];
    }
    return (
      treemapGroups.find((g) => g.key === activeGroupKey) ?? allCombinedGroup ?? treemapGroups[0]
    );
  }, [treemapGroups, activeGroupKey, isAllGroups, allCombinedGroup]);

  const sortedConstituents = useMemo(() => {
    if (!selectedDetailGroup) return [];
    return [...selectedDetailGroup.constituents].sort((a, b) => {
      let av: number | null;
      let bv: number | null;
      if (effectiveSortField === "ext_change_pct") {
        av = sessionChangeSortValue(a, session);
        bv = sessionChangeSortValue(b, session);
      } else {
        av = a[effectiveSortField] ?? null;
        bv = b[effectiveSortField] ?? null;
      }
      const dir = effectiveSortField === "drawdown_52w_pct" ? "asc" : "desc";
      return compareNullableNumbers(av, bv, dir, () => a.symbol.localeCompare(b.symbol));
    });
  }, [selectedDetailGroup, effectiveSortField, session]);

  const rotationList = useMemo(() => {
    if (!data) return [];
    if (horizon === "1w") return data.rotation_1w;
    if (horizon === "3m") return data.rotation_3m;
    return data.rotation_1m;
  }, [data, horizon]);

  const aiStageRanking = useMemo(() => {
    const stages = data?.ai_chain ?? [];
    const pickRet = (s: (typeof stages)[number]) =>
      horizon === "1w" ? s.avg_ret_1w_pct : horizon === "1m" ? s.avg_ret_1m_pct : s.avg_change_pct;
    return [...stages].sort((a, b) => (pickRet(b) ?? -999) - (pickRet(a) ?? -999));
  }, [data?.ai_chain, horizon]);

  const handleTreemapSelect = (key: string | null) => {
    if (perspective === "ai_chain" && !activeAiStage) {
      // Drill down from 8 primary stages -> secondary subsectors of that stage
      selectAiStage(key);
      return;
    }
    // Use selectDetailGroup so picking a tile clears the "all" flag; otherwise a
    // previously selected 全部 aggregate would keep overriding the clicked group.
    selectDetailGroup(key);
  };

  if (isLoading) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="h-[480px] rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)]" />
        <div className="grid grid-cols-1 xl:grid-cols-[320px_minmax(0,1fr)] 2xl:grid-cols-[380px_minmax(0,1fr)] gap-4">
          <div className="h-80 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)]" />
          <div className="h-80 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)]" />
        </div>
      </div>
    );
  }

  if (!data || !data.synced) {
    return (
      <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-10 text-center space-y-3">
        <div className="text-sm text-[var(--text-secondary)]">暂无板块快照数据</div>
        <button
          type="button"
          onClick={() => syncMutation.mutate()}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-[var(--radius-control)] border-[1.5px] border-[var(--border-frame)] text-xs font-bold bg-[var(--accent-brand)] text-[var(--accent-brand-ink)] shadow-[var(--shadow-control)]"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${syncMutation.isPending ? "animate-spin" : ""}`} />
          立即同步全市场数据
        </button>
      </div>
    );
  }

  const legendStops =
    colorScheme === "cn"
      ? ["#1b7a52", "#2d936c", "#52b788", "#86efac", "#fca5a5", "#f07178", "#e53935", "#c62828"]
      : ["#c62828", "#e53935", "#f07178", "#fca5a5", "#86efac", "#52b788", "#2d936c", "#1b7a52"];

  const totalSubsectors = (data.ai_chain ?? []).reduce((acc, s) => acc + s.subsector_count, 0);

  return (
    <div className="space-y-5">
      {/* Sticky Perspective Switcher Bar (pins cleanly below h-14 top header on scroll) */}
      <div className="sticky top-[calc(3rem_+_env(safe-area-inset-top))] lg:top-14 z-10 -mx-3 px-3 lg:-mx-6 lg:px-6 py-2.5 -mt-2 bg-[var(--bg-canvas)] border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              ["ai_chain", `AI 产业链全景 (8×${totalSubsectors})`, Cpu],
              ["themes", "12 核心主题赛道", Layers],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => switchPerspective(key)}
              className={`cursor-pointer inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[var(--radius-control)] text-xs transition-all border-[1.5px] ${
                perspective === key
                  ? "bg-[var(--inverse-bg)] border-[var(--border-frame)] text-[var(--inverse-ink)] shadow-[var(--shadow-control)] font-bold"
                  : "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-secondary)] font-semibold hover:text-[var(--text-primary)] hover:border-[var(--border-frame)]"
              }`}
            >
              <Icon className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span>{label}</span>
            </button>
          ))}
        </div>

        <span className="text-[11px] font-num text-[var(--text-muted)]">
          已覆盖 {data.total_universe_count} 只美股 · 点击任意板块展开全部细分标的
        </span>
      </div>

      {/* AI Industry Chain 8-Stage Value Flow Strip (only in AI Chain view) */}
      {perspective === "ai_chain" && (data.ai_chain?.length ?? 0) > 0 && (
        <AiChainFlowStrip
          stages={data.ai_chain ?? []}
          activeStageKey={activeAiStageKey}
          onSelectStage={selectAiStage}
        />
      )}

      {/* Heatmap Card */}
      <section className="rounded-[var(--radius-card)] border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] p-4 lg:p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {(activeAiStageKey || activeGroupKey) && (
              <button
                type="button"
                onClick={() => {
                  if (activeGroupKey) {
                    setActiveGroupKey(null);
                  } else {
                    setActiveAiStageKey(null);
                  }
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[var(--radius-control)] text-xs border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:brightness-110"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>
                  {activeGroupKey && activeAiStage ? `返回 ${activeAiStage.name_cn}` : "返回全景"}
                </span>
              </button>
            )}

            {activeAiStage && (
              <span className="text-xs text-[var(--text-secondary)]">
                <strong className="text-[var(--text-primary)]">{activeAiStage.name_cn}</strong>
                <span className="hidden md:inline text-[var(--text-muted)]">
                  {" "}
                  · {activeAiStage.desc_cn}
                </span>
              </span>
            )}

            <div className="flex items-center rounded-[var(--radius-control)] border border-[var(--border-subtle)] p-0.5 bg-[var(--bg-canvas)] text-xs">
              {(
                [
                  ["change_pct", isExt ? "昨收涨跌" : "涨跌"],
                  ...(isExt ? ([["ext_change_pct", "涨跌"]] as const) : []),
                  ["ret_1w_pct", "近 1 周"],
                  ["ret_1m_pct", "近 1 月"],
                  ["drawdown_52w_pct", "52W 回撤"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setMetric(key)}
                  className={`px-2.5 py-1 rounded-[var(--radius-pill)] whitespace-nowrap transition-colors ${
                    effectiveMetric === key
                      ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] font-medium"
                      : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center rounded-[var(--radius-control)] border border-[var(--border-subtle)] p-0.5 bg-[var(--bg-canvas)] text-xs">
              {(
                [
                  ["balanced", "视觉平衡"],
                  ["mcap", "真实市值"],
                  ["equal", "等权"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setWeightMode(key)}
                  className={`px-2.5 py-1 rounded-[var(--radius-pill)] whitespace-nowrap transition-colors ${
                    weightMode === key
                      ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] font-medium"
                      : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="hidden sm:flex items-center gap-1.5 text-[10px] font-num text-[var(--text-muted)]">
              <span>{effectiveMetric === "drawdown_52w_pct" ? "-40%" : "-8%"}</span>
              <div className="flex items-center gap-0.5">
                {legendStops.map((c) => (
                  <span
                    key={c}
                    className="w-4 h-2.5 rounded-[2px]"
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
              <span>{effectiveMetric === "drawdown_52w_pct" ? "0%" : "+8%"}</span>
            </div>
          </div>
        </div>

        <SectorTreemap
          sectors={treemapGroups}
          metric={effectiveMetric}
          weightMode={weightMode}
          session={session}
          activeSectorKey={activeGroupKey}
          onSelectSector={handleTreemapSelect}
          onSelectStock={(symbol) => navigate(`/stock/${symbol}`)}
          maxTilesPerGroup={8}
          sectorTilesOnlyWhenPanoramic={perspective === "themes"}
        />
      </section>

      {/* Bottom Split: Rotation Leaderboard (narrow fixed rail ≥1280px) + Constituents Table (remaining width) */}
      <section className="grid grid-cols-1 xl:grid-cols-[320px_minmax(0,1fr)] 2xl:grid-cols-[380px_minmax(0,1fr)] gap-4 items-start">
        {/* Left: Perspective-matched Leaderboard (AI 8 Stages vs 12 Theme Sectors) */}
        <div className="rounded-[var(--radius-card)] border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] p-4 space-y-4">
          {perspective === "ai_chain" ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold">AI 产业链 8 环节涨跌榜</h2>
                  <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                    点击任意环节筛选右侧热力图与成分股
                  </p>
                </div>
                <div className="flex items-center shrink-0 rounded-[var(--radius-control)] border border-[var(--border-subtle)] p-0.5 bg-[var(--bg-canvas)] text-xs">
                  {(
                    [
                      ["3m", "今日"],
                      ["1w", "1周"],
                      ["1m", "1月"],
                    ] as const
                  ).map(([h, label]) => (
                    <button
                      key={h}
                      type="button"
                      onClick={() => setHorizon(h)}
                      className={`px-2 py-1 rounded-[var(--radius-pill)] whitespace-nowrap transition-colors ${
                        horizon === h
                          ? "bg-[var(--inverse-bg)] text-[var(--inverse-ink)] font-bold"
                          : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                {aiStageRanking.map((st, idx) => {
                  const val =
                    horizon === "1w"
                      ? st.avg_ret_1w_pct
                      : horizon === "1m"
                        ? st.avg_ret_1m_pct
                        : st.avg_change_pct;
                  const maxAbs = Math.max(
                    1,
                    ...aiStageRanking.map((s) =>
                      Math.abs(
                        (horizon === "1w"
                          ? s.avg_ret_1w_pct
                          : horizon === "1m"
                            ? s.avg_ret_1m_pct
                            : s.avg_change_pct) ?? 0,
                      ),
                    ),
                  );
                  const barWidth = Math.max(6, Math.min(100, (Math.abs(val ?? 0) / maxAbs) * 100));
                  const isActive = activeAiStageKey === st.key;
                  return (
                    <button
                      key={st.key}
                      type="button"
                      onClick={() => selectAiStage(isActive ? null : st.key)}
                      className={`w-full text-left p-2 rounded-[var(--radius-control)] border transition-colors space-y-1.5 cursor-pointer ${
                        isActive
                          ? "border-[var(--border-frame)] bg-[var(--accent-brand-soft)]"
                          : "border-transparent hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="flex items-center gap-1.5 font-medium text-[var(--text-primary)] truncate">
                          <span className="font-num text-[10px] text-[var(--text-muted)] w-3.5 shrink-0">
                            {idx + 1}
                          </span>
                          <span className="truncate">{st.name_cn}</span>
                        </span>
                        <div className="flex items-center gap-2 shrink-0 font-num">
                          <span className="text-[10px] text-[var(--text-muted)]">
                            {st.stock_count}股
                          </span>
                          <span className={`text-xs font-semibold ${pctTextClass(val)}`}>
                            {formatSignedPct(val)}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="flex-1 h-1.5 rounded-[var(--radius-pill)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
                          <div
                            className="h-full transition-all"
                            style={{
                              width: `${barWidth}%`,
                              backgroundColor: (val ?? 0) >= 0 ? "var(--up)" : "var(--down)",
                            }}
                          />
                        </div>
                        {st.leader_symbol && (
                          <span className="w-12 text-right text-[10px] font-num text-[var(--text-muted)] truncate">
                            {st.leader_symbol}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold">12 赛道资金轮动热度榜</h2>
                  <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                    相对标普强弱 50% · 量能比 25% · MA50 宽度 25%
                  </p>
                </div>
                <div className="flex items-center shrink-0 rounded-[var(--radius-control)] border border-[var(--border-subtle)] p-0.5 bg-[var(--bg-canvas)] text-xs">
                  {(
                    [
                      ["1w", "1周"],
                      ["1m", "1月"],
                      ["3m", "3月"],
                    ] as const
                  ).map(([h, label]) => (
                    <button
                      key={h}
                      type="button"
                      onClick={() => setHorizon(h)}
                      className={`px-2 py-1 rounded-[var(--radius-pill)] whitespace-nowrap transition-colors ${
                        horizon === h
                          ? "bg-[var(--inverse-bg)] text-[var(--inverse-ink)] font-bold"
                          : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                {rotationList.map((r) => {
                  const isActive = activeGroupKey === r.sector_key;
                  return (
                    <button
                      key={r.sector_key}
                      type="button"
                      onClick={() => selectDetailGroup(r.sector_key)}
                      className={`w-full text-left p-2 rounded-[var(--radius-control)] border transition-colors space-y-1.5 cursor-pointer ${
                        isActive
                          ? "border-[var(--border-frame)] bg-[var(--accent-brand-soft)]"
                          : "border-transparent hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-[var(--text-primary)] truncate">
                          {r.name_cn}
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          <span
                            className={`font-num text-[11px] ${pctTextClass(r.rel_return_vs_spx_pct)}`}
                          >
                            vs标普 {formatSignedPct(r.rel_return_vs_spx_pct)}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded-[var(--radius-pill)] text-[10px] font-medium ${regimePillClass(r.regime_tag)}`}
                          >
                            {r.regime_tag}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2.5">
                        <div className="flex-1 h-2 rounded-[var(--radius-pill)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
                          <div
                            className="h-full transition-all"
                            style={{
                              width: `${Math.max(4, r.heat_score)}%`,
                              backgroundColor: r.heat_score >= 50 ? "var(--up)" : "var(--down)",
                            }}
                          />
                        </div>
                        <span className="w-8 text-right text-xs font-num font-semibold text-[var(--text-primary)]">
                          {Math.round(r.heat_score)}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {/* Right: Constituents Table / Mobile Cards */}
        <div className="min-w-0 rounded-[var(--radius-card)] border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold">
                成分股明细 · {selectedDetailGroup?.name_cn ?? "—"}
              </h2>
              <p className="text-[11px] text-[var(--text-muted)] mt-0.5 font-num">
                共 {selectedDetailGroup?.stock_count ?? 0} 只 · 均涨跌{" "}
                {formatSignedPct(selectedDetailGroup?.avg_change_pct)} · 52W均回撤{" "}
                {formatSignedPct(selectedDetailGroup?.avg_drawdown_52w_pct)}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <ArrowUpDown className="w-3.5 h-3.5 text-[var(--text-muted)]" />
              {(
                (isExt
                  ? [
                      ["ext_change_pct", "涨跌"],
                      ["change_pct", "收盘"],
                      ["market_cap", "市值"],
                      ["gross_margin_pct", "毛利率"],
                      ["drawdown_52w_pct", "深回撤"],
                      ["dist_ma50_pct", "距MA50"],
                    ]
                  : [
                      ["change_pct", "涨跌"],
                      ["market_cap", "市值"],
                      ["gross_margin_pct", "毛利率"],
                      ["drawdown_52w_pct", "深回撤"],
                      ["dist_ma50_pct", "距MA50"],
                    ]) as readonly (readonly [SortField, string])[]
              ).map(([field, label]) => (
                <button
                  key={field}
                  type="button"
                  onClick={() => setSortField(field)}
                  className={`cursor-pointer px-2 py-1 rounded-[var(--radius-pill)] whitespace-nowrap border transition-colors ${
                    effectiveSortField === field
                      ? "bg-[var(--inverse-bg)] border-[var(--border-frame)] text-[var(--inverse-ink)] font-bold"
                      : "border-transparent text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Group Quick Switch Pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            {allCombinedGroup && (
              <button
                type="button"
                onClick={() => selectDetailGroup("__all__")}
                className={`px-2.5 py-1 rounded-[var(--radius-pill)] text-xs whitespace-nowrap transition-colors border cursor-pointer ${
                  selectedDetailGroup?.key === "__all__"
                    ? "bg-[var(--inverse-bg)] border-[var(--border-frame)] text-[var(--inverse-ink)] font-bold"
                    : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
                }`}
              >
                全部 ({allCombinedGroup.stock_count})
              </button>
            )}
            {treemapGroups.map((grp) => {
              const active = selectedDetailGroup?.key === grp.key;
              return (
                <button
                  key={grp.key}
                  type="button"
                  onClick={() => selectDetailGroup(grp.key)}
                  className={`px-2.5 py-1 rounded-[var(--radius-pill)] text-xs whitespace-nowrap transition-colors border cursor-pointer ${
                    active
                      ? "bg-[var(--inverse-bg)] border-[var(--border-frame)] text-[var(--inverse-ink)] font-bold"
                      : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  {grp.name_cn} ({grp.stock_count})
                </button>
              );
            })}
          </div>

          {/* Desktop High-Density Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-[var(--bg-surface)] z-10">
                <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)] text-left">
                  <th className="pb-2 font-medium">代码</th>
                  <th className="pb-2 font-medium text-right">现价</th>
                  <th className="pb-2 font-medium text-right">涨跌</th>
                  {isExt && (
                    <th className="pb-2 font-medium text-right">
                      <span className="inline-flex items-center justify-end gap-1">
                        <span>收盘</span>
                        <HeaderHint text={CLOSE_COL_HINT} />
                      </span>
                    </th>
                  )}
                  <th className="pb-2 font-medium text-right">市值 / 占比</th>
                  <th className="pb-2 font-medium text-right">毛利率 GM</th>
                  <th className="pb-2 font-medium text-center">30日走势</th>
                  <th className="pb-2 font-medium text-right">52W回撤</th>
                  <th className="pb-2 font-medium text-right">距MA50</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {sortedConstituents.map((c) => {
                  const starred = watchlist.includes(c.symbol);
                  return (
                    <tr
                      key={c.symbol}
                      tabIndex={0}
                      onClick={() => navigate(`/stock/${c.symbol}`)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          navigate(`/stock/${c.symbol}`);
                        }
                      }}
                      className="cursor-pointer hover:bg-[var(--bg-hover)] transition-colors"
                    >
                      <td className="py-2.5 pr-2">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleSymbol(c.symbol);
                            }}
                            aria-label={starred ? `移出自选 ${c.symbol}` : `加入自选 ${c.symbol}`}
                            title={starred ? "移出自选" : "加入自选"}
                            className={`p-1 rounded-[var(--radius-pill)] transition-colors cursor-pointer shrink-0 ${
                              starred
                                ? "text-amber-400 hover:bg-amber-500/10"
                                : "text-[var(--text-muted)] hover:text-amber-400 hover:bg-[var(--bg-elevated)]"
                            }`}
                          >
                            <Star
                              className="w-3.5 h-3.5"
                              fill={starred ? "currentColor" : "none"}
                              strokeWidth={1.6}
                            />
                          </button>
                          <div className="min-w-0">
                            <div className="font-num font-semibold text-[var(--text-primary)]">
                              {c.symbol}
                            </div>
                            {c.name && c.name !== c.symbol && (
                              <div className="text-[10px] text-[var(--text-muted)] truncate max-w-[110px]">
                                {c.name}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 text-right font-num">
                        <PriceCell item={c} session={session} />
                      </td>
                      <td className="py-2.5 text-right font-num">
                        <SessionChangeCell item={c} session={session} />
                      </td>
                      {isExt && (
                        <td className="py-2.5 text-right font-num">
                          <PrevCloseCell item={c} session={session} />
                        </td>
                      )}
                      <td className="py-2.5 text-right font-num">
                        <div className="text-[var(--text-primary)]">
                          {formatMarketCapCompact(c.market_cap)}
                        </div>
                        {c.cap_share_pct != null && (
                          <div className="text-[10px] text-[var(--text-muted)]">
                            {c.cap_share_pct.toFixed(1)}%
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 text-right font-num text-[var(--text-secondary)]">
                        {c.gross_margin_pct != null ? `${c.gross_margin_pct.toFixed(1)}%` : "—"}
                      </td>
                      <td className="py-2.5">
                        <div className="flex justify-center">
                          <Sparkline
                            data={c.sparkline_30d}
                            positive={(c.change_pct ?? 0) >= 0}
                            width={68}
                            height={22}
                          />
                        </div>
                      </td>
                      <td
                        className={`py-2.5 text-right font-num ${pctTextClass(c.drawdown_52w_pct)}`}
                      >
                        {formatSignedPct(c.drawdown_52w_pct)}
                      </td>
                      <td className={`py-2.5 text-right font-num ${pctTextClass(c.dist_ma50_pct)}`}>
                        {formatSignedPct(c.dist_ma50_pct)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Compact Financial Cards */}
          <div className="md:hidden divide-y divide-[var(--border-subtle)]">
            {sortedConstituents.map((c) => {
              const starred = watchlist.includes(c.symbol);
              return (
                <div
                  key={c.symbol}
                  className="py-3 flex items-center justify-between gap-2 hover:bg-[var(--bg-hover)] transition-colors"
                >
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => toggleSymbol(c.symbol)}
                      className="cursor-pointer p-1 shrink-0"
                      aria-label={`切换自选 ${c.symbol}`}
                    >
                      <Star
                        className={`w-3.5 h-3.5 ${
                          starred ? "fill-amber-400 text-amber-400" : "text-[var(--text-muted)]"
                        }`}
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate(`/stock/${c.symbol}`)}
                      className="cursor-pointer min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="font-num font-semibold text-sm">{c.symbol}</span>
                        {c.cap_share_pct != null && (
                          <span className="text-[10px] font-num text-[var(--text-muted)]">
                            {formatMarketCapCompact(c.market_cap)} · {c.cap_share_pct.toFixed(1)}%
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-num text-[var(--text-muted)]">
                        GM {c.gross_margin_pct != null ? `${c.gross_margin_pct.toFixed(1)}%` : "—"}{" "}
                        · 回撤 {formatSignedPct(c.drawdown_52w_pct)} · MA50{" "}
                        {formatSignedPct(c.dist_ma50_pct)}
                      </div>
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate(`/stock/${c.symbol}`)}
                    className="cursor-pointer text-right font-num shrink-0"
                  >
                    {(() => {
                      const v = resolveQuoteSession(c, session);
                      return (
                        <>
                          {v.isCloseFallback ? (
                            <ClosePriceFallback price={v.prevClosePrice} className="text-[12px]" />
                          ) : (
                            <div className="text-sm font-medium">
                              {formatPrice(v.displayPrice)}
                              {v.hasExt && v.extSession && <ExtSessionTag session={v.extSession} />}
                            </div>
                          )}
                          <div>
                            <span
                              className={`inline-block mt-0.5 px-1.5 py-0.5 rounded text-[11px] font-medium ${pctBadgeClass(v.displayChangePct)}`}
                            >
                              {formatSignedPct(v.displayChangePct)}
                            </span>
                          </div>
                          {isExt && (
                            <div className="mt-0.5 text-[10px] text-[var(--text-muted)] whitespace-nowrap">
                              昨收 {formatPrice(v.prevClosePrice)}{" "}
                              <span className={pctTextClass(v.prevCloseChangePct)}>
                                ({formatSignedPct(v.prevCloseChangePct)})
                              </span>
                            </div>
                          )}
                        </>
                      );
                    })()}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
}
