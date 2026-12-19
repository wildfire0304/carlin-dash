import { ArrowDown, ArrowRight } from "lucide-react";

export interface FlowColumnItem {
  key: string;
  stepLabel: string;
  title: string;
  heroValue: string;
  heroCaption: string;
  growthText: string | null;
  growthPositive?: boolean;
  metaText: string;
}

interface ValueChainFlowProps {
  items: FlowColumnItem[];
  activeKey: string;
  onSelect: (key: string) => void;
}

export function ValueChainFlow({ items, activeKey, onSelect }: ValueChainFlowProps) {
  return (
    <div className="overflow-x-auto pb-1">
      <div className="flex items-stretch gap-1.5 min-w-[920px]">
        {items.map((item, idx) => {
          const isActive = item.key === activeKey;
          return (
            <div key={item.key} className="flex items-center gap-1.5 flex-1 min-w-0">
              <button
                type="button"
                onClick={() => onSelect(item.key)}
                className={`w-full h-full min-h-[210px] rounded-[var(--radius-card)] border p-3 text-left flex flex-col justify-between transition-colors cursor-pointer ${
                  isActive
                    ? "border-[var(--accent-brand)] bg-[var(--bg-surface)] ring-1 ring-[var(--accent-brand)]/25"
                    : "border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]"
                }`}
              >
                <div className="space-y-2">
                  <div className="text-[10px] font-num text-[var(--text-muted)]">
                    {item.stepLabel}
                  </div>
                  <div className="text-xs font-semibold text-[var(--text-primary)] leading-snug">
                    {item.title}
                  </div>

                  <div className="pt-1 space-y-1">
                    <div className="text-base font-bold font-num tracking-tight text-[var(--text-primary)] leading-none">
                      {item.heroValue}
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)] leading-snug line-clamp-2">
                      {item.heroCaption}
                    </div>
                  </div>

                  {item.growthText && (
                    <div
                      className={`text-[11px] font-num font-medium leading-snug ${
                        item.growthPositive === false ? "text-[var(--down)]" : "text-[var(--up)]"
                      }`}
                    >
                      {item.growthText}
                    </div>
                  )}
                </div>

                <div className="pt-3 mt-2 border-t border-[var(--border-subtle)]/70 space-y-1">
                  <div className="text-[10px] font-num text-[var(--text-muted)] truncate">
                    {item.metaText}
                  </div>
                  <div className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-brand)]">
                    {isActive ? (
                      <>
                        <span>当前查看</span>
                        <ArrowDown className="w-3 h-3" />
                      </>
                    ) : (
                      <>
                        <span>下钻</span>
                        <ArrowRight className="w-3 h-3" />
                      </>
                    )}
                  </div>
                </div>
              </button>

              {idx < items.length - 1 && (
                <ArrowRight
                  className="w-3.5 h-3.5 text-[var(--accent-brand)]/70 shrink-0"
                  strokeWidth={2}
                />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
