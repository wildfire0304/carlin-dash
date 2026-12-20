import type { ZoneStatus } from "@/features/stock-detail/chart/priceActionEngine";
import { X } from "lucide-react";

export interface SelectedStructureDetail {
  key: string;
  title: string;
  timeframeLabel: string;
  color: string;
  status: ZoneStatus;
  bottom: number;
  top: number;
  mid: number;
  distPct: number;
  formedDate: string | null;
  ageBars: number | null;
  touchCount: number | null;
  strength: number | null;
  mitigatedDate: string | null;
  invalidationRule: string;
  extraNote?: string;
}

interface StructureDetailPanelProps {
  detail: SelectedStructureDetail;
  onClose: () => void;
}

const STATUS_META: Record<ZoneStatus, { label: string; bg: string; color: string }> = {
  active: {
    label: "有效",
    bg: "color-mix(in srgb, var(--up) 12%, transparent)",
    color: "var(--up)",
  },
  testing: {
    label: "测试中",
    bg: "rgba(217, 119, 6, 0.14)",
    color: "#d97706",
  },
  mitigated: {
    label: "已失效",
    bg: "color-mix(in srgb, var(--text-muted) 15%, transparent)",
    color: "var(--text-muted)",
  },
};

export function StructureDetailPanel({ detail, onClose }: StructureDetailPanelProps) {
  const st = STATUS_META[detail.status];
  const isSinglePrice = Math.abs(detail.top - detail.bottom) < 0.005;

  return (
    <div className="rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 px-3 py-2 font-num text-[11px] space-y-1.5">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 flex-wrap">
          <span
            className="inline-block w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: detail.color }}
          />
          <span className="font-semibold text-[var(--text-primary)]">{detail.title}</span>
          <span className="px-1.5 py-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[10px] text-[var(--text-secondary)]">
            {detail.timeframeLabel}
          </span>
          <span
            className="px-1.5 py-0.5 rounded text-[10px] font-medium"
            style={{ backgroundColor: st.bg, color: st.color }}
          >
            {st.label}
          </span>
          {detail.formedDate && (
            <span className="text-[10px] text-[var(--text-muted)]">
              形成于 {detail.formedDate}
            </span>
          )}
          {detail.mitigatedDate && (
            <span className="text-[10px] text-[var(--text-muted)]">
              · 失效于 {detail.mitigatedDate}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={onClose}
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[10px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          <X className="w-3 h-3" />
          收起细节
        </button>
      </div>

      <div className="flex items-center flex-wrap gap-x-4 gap-y-1 text-[11px]">
        <span className="inline-flex items-baseline gap-1.5">
          <span className="text-[var(--text-muted)]">{isSinglePrice ? "价位" : "区间"}</span>
          <span className="font-semibold text-[var(--text-primary)]">
            {isSinglePrice
              ? detail.mid.toFixed(2)
              : `${detail.bottom.toFixed(2)} – ${detail.top.toFixed(2)}`}
          </span>
        </span>
        {!isSinglePrice && (
          <span className="inline-flex items-baseline gap-1.5">
            <span className="text-[var(--text-muted)]">中枢</span>
            <span className="text-[var(--text-secondary)]">{detail.mid.toFixed(2)}</span>
          </span>
        )}
        <span className="inline-flex items-baseline gap-1.5">
          <span className="text-[var(--text-muted)]">距现价</span>
          <span className="font-medium" style={{ color: detail.color }}>
            {`${detail.distPct >= 0 ? "+" : ""}${detail.distPct.toFixed(2)}%`}
          </span>
        </span>
        {detail.ageBars !== null && (
          <span className="inline-flex items-baseline gap-1.5">
            <span className="text-[var(--text-muted)]">存活</span>
            <span className="text-[var(--text-secondary)]">{detail.ageBars} 根 K 线</span>
          </span>
        )}
        {detail.touchCount !== null && (
          <span className="inline-flex items-baseline gap-1.5">
            <span className="text-[var(--text-muted)]">测试次数</span>
            <span className="text-[var(--text-secondary)]">{detail.touchCount} 次</span>
          </span>
        )}
        {detail.strength !== null && (
          <span className="inline-flex items-baseline gap-1.5">
            <span className="text-[var(--text-muted)]">量能强度</span>
            <span className="text-[var(--text-secondary)]">{detail.strength.toFixed(2)}x</span>
          </span>
        )}
        <span className="text-[10px] text-[var(--text-muted)]">
          失效条件：{detail.invalidationRule}
          {detail.extraNote ? ` · ${detail.extraNote}` : ""}
        </span>
      </div>
    </div>
  );
}
