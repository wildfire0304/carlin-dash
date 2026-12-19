import { SupplyRelationsPanel } from "@/features/chain/SupplyRelationsPanel";
import { TrackWheelChart } from "@/features/chain/TrackWheelChart";
import { type FlowColumnItem, ValueChainFlow } from "@/features/chain/ValueChainFlow";
import {
  type BenchmarkMetric,
  type ChainMember,
  type SupplyRelations,
  useChainOverview,
} from "@/features/chain/api";
import { Sparkline } from "@/shared/components/Sparkline";
import { formatPrice, formatSignedPct } from "@/shared/lib/format";
import { useWatchlistStore } from "@/shared/stores/watchlist";
import { Badge, Button, Skeleton, SurfaceCard } from "@/shared/ui";
import {
  ArrowLeft,
  ArrowRight,
  Cpu,
  GitBranch,
  Layers,
  Microscope,
  Sparkles,
  Star,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

function pctBadgeClass(val: number | null | undefined): string {
  if (val === null || val === undefined || val === 0) {
    return "bg-[var(--bg-elevated)] text-[var(--text-muted)]";
  }
  return val > 0 ? "bg-[var(--up-bg)] text-[var(--up)]" : "bg-[var(--down-bg)] text-[var(--down)]";
}

function pctTextClass(val: number | null | undefined): string {
  if (val === null || val === undefined || val === 0) return "text-[var(--text-muted)]";
  return val > 0 ? "text-[var(--up)]" : "text-[var(--down)]";
}

function formatCap(cap: number | null | undefined): string {
  if (cap === null || cap === undefined || cap <= 0) return "—";
  if (cap >= 1e12) return `${(cap / 1e12).toFixed(2)}T`;
  if (cap >= 1e9) return `${(cap / 1e9).toFixed(1)}B`;
  if (cap >= 1e6) return `${(cap / 1e6).toFixed(0)}M`;
  return `${cap.toFixed(0)}`;
}

function MetricCard({
  title,
  metric,
}: { title: string; metric: BenchmarkMetric | null | undefined }) {
  return (
    <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 space-y-1">
      <div className="text-[11px] font-medium text-[var(--text-muted)]">{title}</div>
      {metric ? (
        <>
          <div className="text-lg font-bold font-num tracking-tight text-[var(--text-primary)]">
            {metric.value}
          </div>
          {metric.label_cn && (
            <div className="text-[11px] text-[var(--text-secondary)] leading-snug">
              {metric.label_cn}
            </div>
          )}
          <div className="text-[10px] text-[var(--text-muted)]">
            来源：{metric.source}
            {metric.source_date ? `（${metric.source_date}）` : ""}
          </div>
        </>
      ) : (
        <div className="text-xs text-[var(--text-muted)] pt-1">暂无公开机构口径（留空不估算）</div>
      )}
    </div>
  );
}

interface MembersTableProps {
  members: ChainMember[];
  relationsMap: Record<string, SupplyRelations>;
  selectedRelSymbol: string | null;
  onSelectRelSymbol: (sym: string | null) => void;
}

function MembersTable({
  members,
  relationsMap,
  selectedRelSymbol,
  onSelectRelSymbol,
}: MembersTableProps) {
  const { symbols: watchlist, toggleSymbol } = useWatchlistStore();
  const activeRels = selectedRelSymbol ? relationsMap[selectedRelSymbol] : null;

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-[var(--radius-control)] border border-[var(--border-subtle)]">
        <table className="w-full text-left text-xs">
          <thead className="bg-[var(--bg-canvas)] text-[11px] text-[var(--text-muted)] border-b border-[var(--border-subtle)]">
            <tr>
              <th className="py-2 px-3 font-medium">标的</th>
              <th className="py-2 px-3 font-medium text-right">现价</th>
              <th className="py-2 px-3 font-medium text-right">日涨跌</th>
              <th className="py-2 px-3 font-medium w-44">市值 / 段内占比</th>
              <th className="py-2 px-3 font-medium text-right">毛利率</th>
              <th className="py-2 px-3 font-medium text-center">近30日</th>
              <th className="py-2 px-3 font-medium text-right">近1月</th>
              <th className="py-2 px-3 font-medium text-right">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-subtle)]">
            {members.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-6 text-center text-xs text-[var(--text-muted)]">
                  当前环节暂无行情标的
                </td>
              </tr>
            ) : (
              members.map((m) => {
                const isWatched = watchlist.includes(m.symbol);
                const isRelOpen = selectedRelSymbol === m.symbol;
                const share = m.cap_share_pct ?? 0;
                return (
                  <tr key={m.symbol} className="hover:bg-[var(--bg-hover)]/40 transition-colors">
                    <td className="py-2 px-3">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => toggleSymbol(m.symbol)}
                          aria-label={isWatched ? `移出自选 ${m.symbol}` : `加入自选 ${m.symbol}`}
                          title={isWatched ? "移出自选" : "加入自选"}
                          className={`p-1 rounded-[var(--radius-pill)] transition-colors cursor-pointer shrink-0 ${
                            isWatched
                              ? "text-amber-400 hover:bg-amber-500/10"
                              : "text-[var(--text-muted)] hover:text-amber-400 hover:bg-[var(--bg-elevated)]"
                          }`}
                        >
                          <Star
                            className="w-3.5 h-3.5"
                            fill={isWatched ? "currentColor" : "none"}
                            strokeWidth={1.6}
                          />
                        </button>
                        <Link
                          to={`/stock/${encodeURIComponent(m.symbol)}`}
                          className="group block min-w-0"
                        >
                          <div className="flex items-center gap-1.5">
                            <span className="font-num font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent-brand)] transition-colors">
                              {m.symbol}
                            </span>
                            <span className="text-[11px] text-[var(--text-secondary)] truncate max-w-[140px]">
                              {m.name_cn}
                            </span>
                          </div>
                          {m.blurb_cn && (
                            <div className="text-[10px] text-[var(--text-muted)] truncate max-w-[260px]">
                              {m.blurb_cn}
                            </div>
                          )}
                        </Link>
                      </div>
                    </td>
                    <td className="py-2 px-3 text-right font-num font-medium text-[var(--text-primary)]">
                      {m.price !== null && m.price !== undefined ? `${formatPrice(m.price)}` : "—"}
                    </td>
                    <td className="py-2 px-3 text-right">
                      <span
                        className={`inline-block px-1.5 py-0.5 rounded text-[11px] font-num font-medium ${pctBadgeClass(m.change_pct)}`}
                      >
                        {formatSignedPct(m.change_pct)}
                      </span>
                    </td>
                    <td className="py-2 px-3 font-num">
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-[var(--text-primary)]">
                          {formatCap(m.market_cap)}
                        </span>
                        <span className="text-[var(--text-muted)]">
                          {m.cap_share_pct !== null && m.cap_share_pct !== undefined
                            ? `${m.cap_share_pct.toFixed(1)}%`
                            : "—"}
                        </span>
                      </div>
                      <div className="mt-1 h-1.5 w-full rounded-full bg-[var(--bg-elevated)] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[var(--accent-brand)]/70"
                          style={{ width: `${Math.min(100, Math.max(share > 0 ? 2 : 0, share))}%` }}
                        />
                      </div>
                    </td>
                    <td className="py-2 px-3 text-right font-num text-[var(--text-secondary)]">
                      {m.gross_margin_pct !== null && m.gross_margin_pct !== undefined
                        ? `${m.gross_margin_pct.toFixed(1)}%`
                        : "—"}
                    </td>
                    <td className="py-2 px-3">
                      <div className="flex justify-center">
                        <Sparkline
                          data={m.sparkline_30d}
                          positive={(m.change_pct ?? 0) >= 0}
                          width={72}
                          height={22}
                          className="w-[72px] h-[22px]"
                        />
                      </div>
                    </td>
                    <td className={`py-2 px-3 text-right font-num ${pctTextClass(m.ret_1m_pct)}`}>
                      {formatSignedPct(m.ret_1m_pct)}
                    </td>
                    <td className="py-2 px-3 text-right">
                      {m.has_relations ? (
                        <button
                          type="button"
                          onClick={() => onSelectRelSymbol(isRelOpen ? null : m.symbol)}
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] transition-colors cursor-pointer ${
                            isRelOpen
                              ? "border-[var(--accent-brand)] bg-[var(--accent-brand)]/10 text-[var(--accent-brand)]"
                              : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                          }`}
                          title="查看上下游、合作与竞品关联"
                        >
                          <GitBranch className="w-3 h-3" />
                          <span>关联</span>
                        </button>
                      ) : (
                        <span className="text-[var(--text-muted)]">—</span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {activeRels && (
        <SurfaceCard padding="sm" className="border-[var(--accent-brand)]/40">
          <SupplyRelationsPanel relations={activeRels} compact />
        </SurfaceCard>
      )}
    </div>
  );
}

export function ChainPage() {
  const { data, isLoading, isError, refetch } = useChainOverview();
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedRelSymbol, setSelectedRelSymbol] = useState<string | null>(null);

  const view = searchParams.get("view") === "tracks" ? "tracks" : "ai";
  const isPhotonicsZoom = searchParams.get("zoom") === "photonics";
  const stageParam = searchParams.get("stage");
  const subParam = searchParams.get("sub");
  const trackParam = searchParams.get("track");
  const subtrackParam = searchParams.get("subtrack");
  const segParam = searchParams.get("seg");

  const updateParams = (updates: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams);
    for (const [k, v] of Object.entries(updates)) {
      if (v === null) next.delete(k);
      else next.set(k, v);
    }
    setSearchParams(next, { replace: true });
    setSelectedRelSymbol(null);
  };

  const stages = data?.ai_stages ?? [];
  const photonics = data?.photonics_segments ?? [];
  const tracks = data?.tracks ?? [];
  const relationsMap = data?.supply_relations ?? {};

  const activeStage = stages.find((s) => s.key === stageParam) ?? stages[0] ?? null;
  const activeSub =
    subParam && activeStage
      ? (activeStage.subsectors.find((s) => s.key === subParam) ?? null)
      : null;

  const activeTrack = trackParam ? (tracks.find((t) => t.key === trackParam) ?? null) : null;
  const activeSubtrack =
    subtrackParam && activeTrack
      ? (activeTrack.subtracks.find((s) => s.key === subtrackParam) ?? null)
      : null;

  const activePhotonicsSeg = photonics.find((s) => s.key === segParam) ?? photonics[0] ?? null;

  const aiFlowItems: FlowColumnItem[] = useMemo(
    () =>
      stages.map((st, idx) => {
        const firstTamSub = st.subsectors.find((s) => s.tam);
        return {
          key: st.key,
          stepLabel: `L${idx + 1} · ${st.subsectors.length} 细分`,
          title: st.name_cn,
          heroValue: formatCap(st.total_market_cap),
          heroCaption: firstTamSub?.tam
            ? `${firstTamSub.name_cn} TAM ${firstTamSub.tam.value}`
            : `覆盖 ${st.stock_count} 只核心美股`,
          growthText: `日均 ${formatSignedPct(st.avg_change_pct)}`,
          growthPositive: (st.avg_change_pct ?? 0) >= 0,
          metaText: st.leader_symbol ? `龙头 ${st.leader_symbol}` : `${st.stock_count} 只标的`,
        };
      }),
    [stages],
  );

  const photonicsFlowItems: FlowColumnItem[] = useMemo(
    () =>
      photonics.map((seg, idx) => ({
        key: seg.key,
        stepLabel: `0${idx + 1}`,
        title: seg.name_cn,
        heroValue: seg.tam ? seg.tam.value : "暂无口径",
        heroCaption: seg.tam ? seg.tam.label_cn : "尚无公开机构统计",
        growthText: seg.growth ? `${seg.growth.value} · ${seg.growth.label_cn}` : null,
        growthPositive: true,
        metaText: `${seg.stock_count} 家 · 日均 ${formatSignedPct(seg.avg_change_pct)}`,
      })),
    [photonics],
  );

  const aiDisplayMembers = useMemo(() => {
    if (!activeStage) return [];
    if (activeSub) return activeSub.members;
    const seen = new Set<string>();
    const all: ChainMember[] = [];
    for (const sub of activeStage.subsectors) {
      for (const m of sub.members) {
        if (!seen.has(m.symbol)) {
          seen.add(m.symbol);
          all.push(m);
        }
      }
    }
    const sorted = all.sort((a, b) => (b.market_cap ?? 0) - (a.market_cap ?? 0));
    const total = sorted.reduce((acc, m) => acc + (m.market_cap ?? 0), 0);
    return sorted.map((m) => ({
      ...m,
      cap_share_pct:
        total > 0 && m.market_cap
          ? Number(((m.market_cap / total) * 100).toFixed(1))
          : m.cap_share_pct,
    }));
  }, [activeStage, activeSub]);

  const trackDisplayMembers = useMemo(() => {
    if (!activeTrack) return [];
    if (activeSubtrack) return activeSubtrack.members;
    const seen = new Set<string>();
    const all: ChainMember[] = [];
    for (const sub of activeTrack.subtracks) {
      for (const m of sub.members) {
        if (!seen.has(m.symbol)) {
          seen.add(m.symbol);
          all.push(m);
        }
      }
    }
    const sorted = all.sort((a, b) => (b.market_cap ?? 0) - (a.market_cap ?? 0));
    const total = sorted.reduce((acc, m) => acc + (m.market_cap ?? 0), 0);
    return sorted.map((m) => ({
      ...m,
      cap_share_pct:
        total > 0 && m.market_cap
          ? Number(((m.market_cap / total) * 100).toFixed(1))
          : m.cap_share_pct,
    }));
  }, [activeTrack, activeSubtrack]);

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-9 w-80 rounded-[var(--radius-control)]" />
        <Skeleton className="h-56 w-full rounded-[var(--radius-card)]" />
        <Skeleton className="h-80 w-full rounded-[var(--radius-card)]" />
      </div>
    );
  }

  if (isError || !data) {
    return (
      <SurfaceCard className="py-10 text-center space-y-3">
        <div className="text-xs text-[var(--status-danger)]">产业链全景数据加载失败。</div>
        <Button size="sm" onClick={() => refetch()}>
          重试
        </Button>
      </SurfaceCard>
    );
  }

  return (
    <div className="space-y-4">
      {/* Top Perspective Switcher OR Photonics Deep-Dive Breadcrumb */}
      {isPhotonicsZoom ? (
        <section className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-card)] border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] px-4 py-2.5">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => updateParams({ zoom: null, seg: null })}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>返回{view === "tracks" ? "14 赛道圆盘总图" : "AI 产业链全景"}</span>
            </button>
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
              <Microscope className="w-4 h-4 text-[var(--accent-brand)]" />
              <span>专题拆解 · 光子学价值链（光互连放大 · 8 段）</span>
            </div>
          </div>
          <span className="text-[11px] text-[var(--text-muted)]">
            光信号流向（左 → 右）· 订单与资金流向（右 → 左）
          </span>
        </section>
      ) : (
        <section className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5">
            <button
              type="button"
              onClick={() => updateParams({ view: "ai", track: null, subtrack: null })}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--radius-pill)] text-xs font-medium transition-colors cursor-pointer ${
                view === "ai"
                  ? "bg-[var(--accent-brand)]/12 text-[var(--accent-brand)]"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Cpu className="w-3.5 h-3.5" />
              <span>AI 产业链全景 (8×43)</span>
            </button>
            <button
              type="button"
              onClick={() => updateParams({ view: "tracks", stage: null, sub: null })}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--radius-pill)] text-xs font-medium transition-colors cursor-pointer ${
                view === "tracks"
                  ? "bg-[var(--accent-brand)]/12 text-[var(--accent-brand)]"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>14 赛道圆盘总图</span>
            </button>
          </div>
          <p className="text-[11px] text-[var(--text-muted)]">
            {view === "ai"
              ? "货物流向（左 → 右）· 订单资金流向（右 → 左）· 结合机构 TAM 与 84 家双向关联图谱"
              : "点击圆盘扇区展开子赛道分布与成分股，点击圆心返回 14 赛道龙头总览"}
          </p>
        </section>
      )}

      {/* VIEW A: Photonics 8-Segment Horizontal Arrow Value Chain */}
      {isPhotonicsZoom && activePhotonicsSeg && (
        <div className="space-y-4">
          <ValueChainFlow
            items={photonicsFlowItems}
            activeKey={activePhotonicsSeg.key}
            onSelect={(key) => updateParams({ seg: key })}
          />

          <SurfaceCard className="space-y-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  {activePhotonicsSeg.name_cn}
                </h2>
                <span className="text-xs text-[var(--text-muted)]">
                  {activePhotonicsSeg.name_en}
                </span>
              </div>
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                {activePhotonicsSeg.summary_cn}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <MetricCard title="市场规模 (TAM)" metric={activePhotonicsSeg.tam} />
              <MetricCard title="机构增速预期" metric={activePhotonicsSeg.growth} />
              <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 space-y-1">
                <div className="text-[11px] font-medium text-[var(--text-muted)]">
                  段内覆盖与总市值
                </div>
                <div className="text-lg font-bold font-num tracking-tight text-[var(--text-primary)]">
                  {formatCap(activePhotonicsSeg.total_market_cap)}
                </div>
                <div className="text-[11px] text-[var(--text-secondary)]">
                  {activePhotonicsSeg.stock_count} 家标的 · 日均{" "}
                  <span className={pctTextClass(activePhotonicsSeg.avg_change_pct)}>
                    {formatSignedPct(activePhotonicsSeg.avg_change_pct)}
                  </span>
                </div>
              </div>
            </div>

            <MembersTable
              members={activePhotonicsSeg.members}
              relationsMap={relationsMap}
              selectedRelSymbol={selectedRelSymbol}
              onSelectRelSymbol={setSelectedRelSymbol}
            />
          </SurfaceCard>
        </div>
      )}

      {/* VIEW 1: AI 8-Layer Horizontal Arrow Value Chain */}
      {!isPhotonicsZoom && view === "ai" && activeStage && (
        <div className="space-y-4">
          <ValueChainFlow
            items={aiFlowItems}
            activeKey={activeStage.key}
            onSelect={(key) => updateParams({ stage: key, sub: null })}
          />

          <SurfaceCard className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1 max-w-3xl">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                    {activeStage.name_cn}
                  </h2>
                  <Badge tone="neutral">{activeStage.stock_count} 只标的</Badge>
                  <span className="text-xs font-num text-[var(--text-muted)]">
                    合计市值 {formatCap(activeStage.total_market_cap)}
                  </span>
                </div>
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  {activeStage.summary_cn}
                </p>
              </div>

              {activeStage.has_photonics_zoom && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => updateParams({ zoom: "photonics", seg: "laser-chips" })}
                >
                  <Sparkles className="w-3.5 h-3.5 text-[var(--accent-brand)]" />
                  <span>深入拆解：光子学 8 段价值链</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Button>
              )}
            </div>

            {/* Subsector Filter Strip */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => updateParams({ sub: null })}
                className={`px-2.5 py-1 rounded-[var(--radius-control)] border text-xs transition-colors cursor-pointer ${
                  !activeSub
                    ? "border-[var(--accent-brand)] bg-[var(--accent-brand)]/10 text-[var(--accent-brand)] font-medium"
                    : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                }`}
              >
                全部环节（{activeStage.stock_count}）
              </button>
              {activeStage.subsectors.map((sub) => {
                const isSelected = activeSub?.key === sub.key;
                return (
                  <button
                    key={sub.key}
                    type="button"
                    onClick={() => updateParams({ sub: sub.key })}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[var(--radius-control)] border text-xs transition-colors cursor-pointer ${
                      isSelected
                        ? "border-[var(--accent-brand)] bg-[var(--accent-brand)]/10 text-[var(--accent-brand)] font-medium"
                        : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    <span>{sub.name_cn}</span>
                    <span className="font-num text-[10px] opacity-75">{sub.stock_count}</span>
                  </button>
                );
              })}
            </div>

            {/* 3-Column Institutional TAM / Growth / Margin Cards */}
            {activeSub && (activeSub.tam || activeSub.growth || activeSub.margin) && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <MetricCard title="细分市场规模 (TAM)" metric={activeSub.tam} />
                <MetricCard title="行业增速口径" metric={activeSub.growth} />
                <MetricCard title="龙头毛利率参考" metric={activeSub.margin} />
              </div>
            )}

            <MembersTable
              members={aiDisplayMembers}
              relationsMap={relationsMap}
              selectedRelSymbol={selectedRelSymbol}
              onSelectRelSymbol={setSelectedRelSymbol}
            />
          </SurfaceCard>
        </div>
      )}

      {/* VIEW 2: 14 Core Tracks Donut Wheel + Subtrack Distribution */}
      {!isPhotonicsZoom && view === "tracks" && (
        <div className="space-y-4">
          <SurfaceCard className="space-y-2">
            <TrackWheelChart
              tracks={tracks}
              activeTrackKey={activeTrack?.key ?? null}
              onSelectTrack={(key) => updateParams({ track: key, subtrack: null })}
            />
          </SurfaceCard>

          {activeTrack ? (
            <SurfaceCard className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1 max-w-3xl">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                      {activeTrack.name_cn}
                    </h2>
                    <Badge tone="neutral">{activeTrack.stock_count} 家覆盖</Badge>
                    {activeTrack.leader_symbol && (
                      <span className="text-xs font-num text-[var(--text-muted)]">
                        龙头 Top 1: {activeTrack.leader_symbol} (
                        {formatCap(activeTrack.leader_market_cap)})
                        {activeTrack.runner_up_symbol
                          ? ` · Top 2: ${activeTrack.runner_up_symbol} (${formatCap(activeTrack.runner_up_market_cap)})`
                          : ""}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                    {activeTrack.summary_cn}
                  </p>
                </div>

                {activeTrack.has_photonics_zoom && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => updateParams({ zoom: "photonics", seg: "laser-chips" })}
                  >
                    <Sparkles className="w-3.5 h-3.5 text-[var(--accent-brand)]" />
                    <span>深入拆解：光子学 8 段价值链</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Button>
                )}
              </div>

              {/* Subtrack Visual Distribution Bars */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {activeTrack.subtracks.map((sub) => {
                  const isSelected = activeSubtrack?.key === sub.key;
                  const pct =
                    activeTrack.stock_count > 0
                      ? Math.round((sub.stock_count / activeTrack.stock_count) * 100)
                      : 0;
                  return (
                    <button
                      key={sub.key}
                      type="button"
                      onClick={() => updateParams({ subtrack: isSelected ? null : sub.key })}
                      className={`text-left rounded-[var(--radius-control)] border p-2.5 transition-colors cursor-pointer space-y-1.5 ${
                        isSelected
                          ? "border-[var(--accent-brand)] bg-[var(--accent-brand)]/8"
                          : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-[var(--text-primary)] truncate">
                          {sub.name_cn}
                        </span>
                        <span
                          className={`font-num text-[11px] font-medium shrink-0 ${pctTextClass(sub.avg_change_pct)}`}
                        >
                          {formatSignedPct(sub.avg_change_pct)}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="flex-1 h-1.5 rounded-full bg-[var(--bg-elevated)] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[var(--accent-brand)]"
                            style={{ width: `${Math.max(4, pct)}%` }}
                          />
                        </div>
                        <span className="text-[10px] font-num text-[var(--text-muted)] shrink-0">
                          {sub.stock_count} 家 ({pct}%)
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              <MembersTable
                members={trackDisplayMembers}
                relationsMap={relationsMap}
                selectedRelSymbol={selectedRelSymbol}
                onSelectRelSymbol={setSelectedRelSymbol}
              />
            </SurfaceCard>
          ) : (
            /* Overview Leaders Table when no single track is selected */
            <SurfaceCard className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  14 核心赛道动态龙头榜
                </h2>
                <span className="text-[11px] text-[var(--text-muted)]">
                  按本站实时市值排序 · 点击任意赛道下钻
                </span>
              </div>
              <div className="overflow-x-auto rounded-[var(--radius-control)] border border-[var(--border-subtle)]">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[var(--bg-canvas)] text-[11px] text-[var(--text-muted)] border-b border-[var(--border-subtle)]">
                    <tr>
                      <th className="py-2 px-3 font-medium">赛道</th>
                      <th className="py-2 px-3 font-medium">龙头 (Top 1)</th>
                      <th className="py-2 px-3 font-medium">第二名 (Top 2)</th>
                      <th className="py-2 px-3 font-medium text-right">覆盖家数</th>
                      <th className="py-2 px-3 font-medium text-right">赛道均涨跌</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {tracks.map((tr) => (
                      <tr
                        key={tr.key}
                        onClick={() => updateParams({ track: tr.key, subtrack: null })}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            updateParams({ track: tr.key, subtrack: null });
                          }
                        }}
                        className="hover:bg-[var(--bg-hover)]/50 transition-colors cursor-pointer"
                      >
                        <td className="py-2 px-3 font-medium text-[var(--text-primary)]">
                          <div className="flex items-center gap-1.5">
                            <span>{tr.name_cn}</span>
                            {tr.has_photonics_zoom && <Badge tone="brand">含光链</Badge>}
                          </div>
                        </td>
                        <td className="py-2 px-3 font-num">
                          {tr.leader_symbol ? (
                            <span>
                              <strong className="text-[var(--text-primary)]">
                                {tr.leader_symbol}
                              </strong>{" "}
                              <span className="text-[var(--text-secondary)]">
                                {tr.leader_name_cn}
                              </span>{" "}
                              <span className="text-[var(--text-muted)]">
                                {formatCap(tr.leader_market_cap)}
                              </span>
                            </span>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="py-2 px-3 font-num text-[var(--text-secondary)]">
                          {tr.runner_up_symbol
                            ? `${tr.runner_up_symbol} ${tr.runner_up_name_cn} (${formatCap(tr.runner_up_market_cap)})`
                            : "—"}
                        </td>
                        <td className="py-2 px-3 text-right font-num text-[var(--text-secondary)]">
                          {tr.stock_count}
                        </td>
                        <td className="py-2 px-3 text-right">
                          <span
                            className={`inline-block px-1.5 py-0.5 rounded text-[11px] font-num font-medium ${pctBadgeClass(tr.avg_change_pct)}`}
                          >
                            {formatSignedPct(tr.avg_change_pct)}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </SurfaceCard>
          )}
        </div>
      )}
    </div>
  );
}
