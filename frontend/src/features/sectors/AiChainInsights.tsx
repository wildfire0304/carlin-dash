import type { AiStage } from "@/features/sectors/api";
import { formatSignedPct } from "@/shared/lib/format";
import { ArrowRight, Crown } from "lucide-react";

function formatStageCap(cap: number | undefined): string {
  if (!cap || cap <= 0) return "—";
  if (cap >= 1e12) return `${(cap / 1e12).toFixed(1)}T`;
  return `${(cap / 1e9).toFixed(0)}B`;
}

function pctTextClass(val: number | null | undefined): string {
  if (val === null || val === undefined) return "text-[var(--text-muted)]";
  return val >= 0 ? "text-[var(--up)]" : "text-[var(--down)]";
}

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
              className={`w-full cursor-pointer text-left rounded-[var(--radius-card)] border p-2.5 transition-all space-y-1 ${
                active
                  ? "border-[var(--border-frame)] bg-[var(--accent-brand-soft)] shadow-[var(--shadow-pill-active)]"
                  : "border-[var(--border-strong)] bg-[var(--bg-surface)] hover:border-[var(--border-frame)]"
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
