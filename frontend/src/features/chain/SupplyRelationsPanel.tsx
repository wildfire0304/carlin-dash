import type { SupplyRelationItem, SupplyRelations } from "@/features/chain/api";
import { formatSignedPct } from "@/shared/lib/format";
import { ArrowDownLeft, ArrowUpRight, GitBranch, Handshake, Swords } from "lucide-react";
import { Link } from "react-router-dom";

interface SupplyRelationsPanelProps {
  relations: SupplyRelations | null | undefined;
  compact?: boolean;
}

const RELATION_GROUPS: {
  key: "suppliers" | "customers" | "partners" | "competitors";
  label: string;
  icon: typeof ArrowUpRight;
  toneClass: string;
}[] = [
  {
    key: "suppliers",
    label: "上游供应",
    icon: ArrowDownLeft,
    toneClass: "text-[var(--accent-brand)]",
  },
  {
    key: "customers",
    label: "下游客户",
    icon: ArrowUpRight,
    toneClass: "text-[var(--up)]",
  },
  {
    key: "partners",
    label: "战略合作",
    icon: Handshake,
    toneClass: "text-[var(--text-primary)]",
  },
  {
    key: "competitors",
    label: "核心竞品",
    icon: Swords,
    toneClass: "text-[var(--down)]",
  },
];

function pctClass(val: number | null | undefined): string {
  if (val === null || val === undefined || val === 0) return "text-[var(--text-muted)]";
  return val > 0 ? "text-[var(--up)]" : "text-[var(--down)]";
}

export function hasAnyRelations(rels: SupplyRelations | null | undefined): boolean {
  if (!rels) return false;
  return (
    (rels.suppliers?.length ?? 0) +
      (rels.customers?.length ?? 0) +
      (rels.partners?.length ?? 0) +
      (rels.competitors?.length ?? 0) >
    0
  );
}

export function SupplyRelationsPanel({ relations, compact = false }: SupplyRelationsPanelProps) {
  if (!relations || !hasAnyRelations(relations)) {
    return null;
  }

  return (
    <div className={compact ? "space-y-2.5" : "space-y-3"}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
          <GitBranch className="w-3.5 h-3.5 text-[var(--accent-brand)]" strokeWidth={1.75} />
          <span>{relations.symbol} 产业关联与竞品</span>
        </div>
        <span className="text-[10px] text-[var(--text-muted)]">公开信息整理 · 点击跳转个股</span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
        {RELATION_GROUPS.map(({ key, label, icon: Icon, toneClass }) => {
          const items: SupplyRelationItem[] = relations[key] ?? [];
          if (items.length === 0) return null;
          return (
            <div
              key={key}
              className="rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5 space-y-2"
            >
              <div className={`flex items-center gap-1.5 text-[11px] font-medium ${toneClass}`}>
                <Icon className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span>
                  {label}（{items.length}）
                </span>
              </div>
              <div className="space-y-1.5">
                {items.map((item) => (
                  <Link
                    key={`${key}-${item.symbol}`}
                    to={`/stock/${encodeURIComponent(item.symbol)}`}
                    className="block rounded-[var(--radius-pill)] border border-transparent hover:border-[var(--border-subtle)] hover:bg-[var(--bg-surface)] px-2 py-1.5 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-num font-semibold text-[var(--text-primary)]">
                          {item.symbol}
                        </span>
                        <span className="text-[11px] text-[var(--text-secondary)] truncate">
                          {item.name_cn}
                        </span>
                      </div>
                      {item.change_pct !== null && item.change_pct !== undefined && (
                        <span
                          className={`font-num text-[11px] font-medium shrink-0 ${pctClass(item.change_pct)}`}
                        >
                          {formatSignedPct(item.change_pct)}
                        </span>
                      )}
                    </div>
                    {item.note && (
                      <p className="mt-0.5 text-[11px] text-[var(--text-muted)] leading-snug">
                        {item.note}
                      </p>
                    )}
                  </Link>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
