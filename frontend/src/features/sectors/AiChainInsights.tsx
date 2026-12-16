import type { AiStage, AiSubsector, SectorConstituent, SupplyLink } from "@/features/sectors/api";
import { formatSignedPct } from "@/shared/lib/format";
import { ArrowRight, Crown, GitBranch } from "lucide-react";
import { useNavigate } from "react-router-dom";

function formatStageCap(cap: number | undefined): string {
  if (!cap || cap <= 0) return "—";
  if (cap >= 1e12) return `$${(cap / 1e12).toFixed(1)}T`;
  return `$${(cap / 1e9).toFixed(0)}B`;
}

function pctTextClass(val: number | null | undefined): string {
  if (val === null || val === undefined) return "text-[var(--text-muted)]";
  return val >= 0 ? "text-[var(--up)]" : "text-[var(--down)]";
}

function pctPillClass(val: number | null | undefined): string {
  if (val === null || val === undefined) {
    return "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]";
  }
  return val >= 0
    ? "border-[var(--up)]/25 bg-[var(--up-bg)] text-[var(--up)]"
    : "border-[var(--down)]/25 bg-[var(--down-bg)] text-[var(--down)]";
}

const CAP_BAR_COLORS = ["#6366f1", "#10b981", "#f59e0b", "#8b5cf6", "#ec4899"];

interface AiChainFlowStripProps {
  stages: AiStage[];
  activeStageKey: string | null;
  onSelectStage: (key: string | null) => void;
}

export function AiChainFlowStrip({ stages, activeStageKey, onSelectStage }: AiChainFlowStripProps) {
  if (!stages.length) return null;
  const orderedStages = [...stages].sort((a, b) => a.order - b.order);

  return (
    <section className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-2">
      {orderedStages.map((stage, idx) => {
        const active = activeStageKey === stage.key;
        const isLast = idx === orderedStages.length - 1;
        return (
          <div key={stage.key} className="relative flex items-stretch">
            <button
              type="button"
              onClick={() => onSelectStage(active ? null : stage.key)}
              className={`w-full cursor-pointer text-left rounded-xl border p-2.5 transition-colors space-y-1 ${
                active
                  ? "border-[var(--accent-brand)] bg-[var(--accent-brand)]/10"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]"
              }`}
            >
              <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                <span className="font-num font-medium text-[var(--text-secondary)]">
                  {stage.order}. {formatStageCap(stage.total_market_cap)}
                </span>
                <span className="font-num">{stage.subsector_count} 细分</span>
              </div>
              <div className="text-xs font-semibold text-[var(--text-primary)] truncate">
                {stage.name_cn}
              </div>
              <div className="flex items-center justify-between text-[11px] font-num">
                <span className={pctTextClass(stage.avg_change_pct)}>
                  {formatSignedPct(stage.avg_change_pct)}
                </span>
                <span className="text-[10px] text-[var(--text-muted)]">{stage.stock_count}股</span>
              </div>
              {stage.leader_symbol && (
                <div className="pt-1 border-t border-[var(--border-subtle)]/70 flex items-center justify-between text-[10px] font-num">
                  <span className="inline-flex items-center gap-1 text-[var(--text-secondary)] truncate">
                    <Crown className="w-2.5 h-2.5 text-amber-500 shrink-0" />
                    <span className="font-semibold text-[var(--text-primary)]">
                      {stage.leader_symbol}
                    </span>
                  </span>
                  {stage.leader_cap_share_pct != null && (
                    <span className="text-[var(--text-muted)]">
                      {stage.leader_cap_share_pct.toFixed(1)}%
                    </span>
                  )}
                </div>
              )}
            </button>
            {!isLast && (
              <ArrowRight
                aria-hidden="true"
                className="hidden xl:block w-3 h-3 text-[var(--text-muted)]/60 absolute -right-2.5 top-1/2 -translate-y-1/2 z-10 pointer-events-none"
              />
            )}
          </div>
        );
      })}
    </section>
  );
}

interface CapShareInsightsPanelProps {
  title: string;
  totalMarketCap: number;
  leaderSymbol?: string | null;
  leaderCapSharePct?: number | null;
  runnerUpSymbol?: string | null;
  medianGrossMarginPct?: number | null;
  avgChangePct: number;
  avgDrawdown52wPct: number;
  constituents: SectorConstituent[];
}

export function CapShareInsightsPanel({
  title,
  totalMarketCap,
  leaderSymbol,
  leaderCapSharePct,
  runnerUpSymbol,
  medianGrossMarginPct,
  avgChangePct,
  avgDrawdown52wPct,
  constituents,
}: CapShareInsightsPanelProps) {
  const navigate = useNavigate();

  const sortedByCap = [...constituents]
    .filter((c) => (c.market_cap ?? 0) > 0)
    .sort((a, b) => (b.market_cap ?? 0) - (a.market_cap ?? 0));

  const denom =
    totalMarketCap > 0 ? totalMarketCap : sortedByCap.reduce((s, c) => s + (c.market_cap ?? 0), 0);

  const top5 = sortedByCap.slice(0, 5).map((c, i) => {
    const pct =
      denom > 0 && c.market_cap
        ? Number(((c.market_cap / denom) * 100).toFixed(1))
        : (c.cap_share_pct ?? 0);
    return {
      symbol: c.symbol,
      pct,
      color: CAP_BAR_COLORS[i % CAP_BAR_COLORS.length],
    };
  });

  const top5Sum = top5.reduce((acc, item) => acc + item.pct, 0);
  const restPct = Math.max(0, Number((100 - top5Sum).toFixed(1)));
  const runnerUpItem = runnerUpSymbol
    ? sortedByCap.find((c) => c.symbol === runnerUpSymbol)
    : sortedByCap[1];
  const runnerUpShare =
    denom > 0 && runnerUpItem?.market_cap
      ? Number(((runnerUpItem.market_cap / denom) * 100).toFixed(1))
      : (runnerUpItem?.cap_share_pct ?? null);

  return (
    <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-[var(--text-primary)]">{title}</span>
          <span className="text-[11px] text-[var(--text-muted)]">龙头结构与市值集中度</span>
        </div>

        {/* KPI strip */}
        <div className="flex flex-wrap items-center gap-4 text-xs font-num">
          <div>
            <span className="text-[var(--text-muted)] mr-1.5">环节总市值</span>
            <span className="font-semibold text-[var(--text-primary)]">
              {formatStageCap(denom)}
            </span>
          </div>
          <div>
            <span className="text-[var(--text-muted)] mr-1.5">中位毛利率</span>
            <span className="font-semibold text-[var(--text-primary)]">
              {medianGrossMarginPct != null ? `${medianGrossMarginPct.toFixed(1)}%` : "—"}
            </span>
          </div>
          <div>
            <span className="text-[var(--text-muted)] mr-1.5">均涨跌</span>
            <span className={`font-semibold ${pctTextClass(avgChangePct)}`}>
              {formatSignedPct(avgChangePct)}
            </span>
          </div>
          <div>
            <span className="text-[var(--text-muted)] mr-1.5">距52W高</span>
            <span className={`font-semibold ${pctTextClass(avgDrawdown52wPct)}`}>
              {avgDrawdown52wPct.toFixed(1)}%
            </span>
          </div>
        </div>
      </div>

      {/* Leader #1 vs Runner-up #2 + Stacked Cap Share Bar */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-center">
        <div className="lg:col-span-5 flex flex-wrap items-center gap-2 text-xs">
          {leaderSymbol && (
            <button
              type="button"
              onClick={() => navigate(`/stock/${leaderSymbol}`)}
              className="cursor-pointer inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[var(--accent-brand)]/30 bg-[var(--accent-brand)]/10 text-[var(--text-primary)] hover:border-[var(--accent-brand)] transition-colors"
            >
              <Crown className="w-3.5 h-3.5 text-amber-500" />
              <span className="text-[11px] text-[var(--text-muted)]">#1 龙头</span>
              <span className="font-semibold font-num">{leaderSymbol}</span>
              {leaderCapSharePct != null && (
                <span className="font-num text-[var(--accent-brand)] font-medium">
                  {leaderCapSharePct.toFixed(1)}%
                </span>
              )}
            </button>
          )}
          {runnerUpSymbol && (
            <button
              type="button"
              onClick={() => navigate(`/stock/${runnerUpSymbol}`)}
              className="cursor-pointer inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors"
            >
              <span className="text-[11px] text-[var(--text-muted)]">#2 亚军</span>
              <span className="font-semibold font-num">{runnerUpSymbol}</span>
              {runnerUpShare != null && (
                <span className="font-num text-[var(--text-secondary)]">
                  {runnerUpShare.toFixed(1)}%
                </span>
              )}
            </button>
          )}
        </div>

        <div className="lg:col-span-7 space-y-1.5">
          <div className="h-2.5 w-full rounded-full overflow-hidden bg-[var(--bg-elevated)] flex">
            {top5.map((seg) => (
              <div
                key={seg.symbol}
                title={`${seg.symbol}: ${seg.pct.toFixed(1)}%`}
                style={{ width: `${Math.max(seg.pct, 0.5)}%`, backgroundColor: seg.color }}
                className="h-full border-r border-[var(--bg-surface)] last:border-r-0"
              />
            ))}
            {restPct > 0 && (
              <div
                title={`其余: ${restPct.toFixed(1)}%`}
                style={{ width: `${restPct}%` }}
                className="h-full bg-[var(--border-strong)]/60"
              />
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-num">
            {top5.map((seg) => (
              <button
                key={seg.symbol}
                type="button"
                onClick={() => navigate(`/stock/${seg.symbol}`)}
                className="cursor-pointer inline-flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <span
                  className="w-2 h-2 rounded-full inline-block"
                  style={{ backgroundColor: seg.color }}
                />
                <span className="font-medium text-[var(--text-primary)]">{seg.symbol}</span>
                <span className="text-[var(--text-muted)]">{seg.pct.toFixed(1)}%</span>
              </button>
            ))}
            {restPct > 0 && (
              <span className="inline-flex items-center gap-1 text-[var(--text-muted)]">
                <span className="w-2 h-2 rounded-full inline-block bg-[var(--border-strong)]" />
                其余 {restPct.toFixed(1)}%
              </span>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

interface SupplyLinksPanelProps {
  stageNameCn: string;
  links: SupplyLink[];
}

export function SupplyLinksPanel({ stageNameCn, links }: SupplyLinksPanelProps) {
  const navigate = useNavigate();
  if (!links.length) return null;

  return (
    <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <GitBranch className="w-4 h-4 text-[var(--accent-brand)]" />
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">
            {stageNameCn} · 核心供应链联动（谁卖给谁）
          </h3>
        </div>
        <span className="text-[11px] font-num text-[var(--text-muted)]">
          {links.length} 条关键传导
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
        {links.map((link) => (
          <div
            key={`${link.from_symbol}-${link.note_cn}`}
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 p-3 space-y-2"
          >
            <div className="flex flex-wrap items-center gap-1.5 text-xs font-num">
              <button
                type="button"
                onClick={() => navigate(`/stock/${link.from_symbol}`)}
                className={`cursor-pointer inline-flex items-center gap-1 px-2 py-0.5 rounded border font-semibold hover:opacity-90 transition-opacity ${pctPillClass(link.from_change_pct)}`}
                title={link.from_name ?? link.from_symbol}
              >
                <span>{link.from_symbol}</span>
                {link.from_change_pct != null && (
                  <span>{formatSignedPct(link.from_change_pct)}</span>
                )}
              </button>

              <ArrowRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />

              {link.targets.map((tgt) => (
                <button
                  key={tgt.symbol}
                  type="button"
                  onClick={() => navigate(`/stock/${tgt.symbol}`)}
                  className={`cursor-pointer inline-flex items-center gap-1 px-2 py-0.5 rounded border font-medium hover:opacity-90 transition-opacity ${pctPillClass(tgt.change_pct)}`}
                  title={tgt.name ?? tgt.symbol}
                >
                  <span>{tgt.symbol}</span>
                  {tgt.change_pct != null && <span>{formatSignedPct(tgt.change_pct)}</span>}
                </button>
              ))}
            </div>
            <p className="text-[11px] leading-relaxed text-[var(--text-secondary)]">
              {link.note_cn}
            </p>
          </div>
        ))}
      </div>
    </section>
  );
}

export function getActiveInsightTarget(
  stage: AiStage | null,
  subsectorKey: string | null,
): {
  title: string;
  totalMarketCap: number;
  leaderSymbol?: string | null;
  leaderCapSharePct?: number | null;
  runnerUpSymbol?: string | null;
  medianGrossMarginPct?: number | null;
  avgChangePct: number;
  avgDrawdown52wPct: number;
  constituents: SectorConstituent[];
} | null {
  if (!stage) return null;
  if (subsectorKey) {
    const sub: AiSubsector | undefined = stage.subsectors.find((s) => s.key === subsectorKey);
    if (sub) {
      return {
        title: `${stage.name_cn} · ${sub.name_cn}`,
        totalMarketCap: sub.total_market_cap,
        leaderSymbol: sub.leader_symbol,
        leaderCapSharePct: sub.leader_cap_share_pct,
        runnerUpSymbol: sub.runner_up_symbol,
        medianGrossMarginPct: sub.median_gross_margin_pct,
        avgChangePct: sub.avg_change_pct,
        avgDrawdown52wPct: sub.avg_drawdown_52w_pct,
        constituents: sub.constituents,
      };
    }
  }
  const seen = new Map<string, SectorConstituent>();
  for (const sub of stage.subsectors) {
    for (const c of sub.constituents) {
      if (!seen.has(c.symbol)) seen.set(c.symbol, c);
    }
  }
  const deduped = Array.from(seen.values());
  return {
    title: `${stage.order}. ${stage.name_cn}`,
    totalMarketCap: stage.total_market_cap,
    leaderSymbol: stage.leader_symbol,
    leaderCapSharePct: stage.leader_cap_share_pct,
    runnerUpSymbol: stage.runner_up_symbol,
    medianGrossMarginPct: stage.median_gross_margin_pct,
    avgChangePct: stage.avg_change_pct,
    avgDrawdown52wPct: stage.avg_drawdown_52w_pct,
    constituents: deduped,
  };
}
