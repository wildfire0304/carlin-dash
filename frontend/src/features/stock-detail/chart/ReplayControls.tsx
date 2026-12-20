import type { StructureKind } from "@/features/stock-detail/chart/priceActionEngine";
import { Pause, Play, RotateCcw, SkipBack, SkipForward, X } from "lucide-react";

export interface ReplaySimTrade {
  direction: "long" | "short";
  entryIndex: number;
  entryPrice: number;
  stopPrice: number;
}

interface ReplayControlsProps {
  isIntraday: boolean;
  currentIndex: number;
  minIndex: number;
  maxIndex: number;
  currentLabel: string;
  currentClose: number;
  isPlaying: boolean;
  speedMs: number;
  structure: StructureKind;
  structureCn: string;
  simTrade: ReplaySimTrade | null;
  onTogglePlay: () => void;
  onStep: (delta: number) => void;
  onSeek: (idx: number) => void;
  onChangeSpeed: (ms: number) => void;
  onReset: () => void;
  onExit: () => void;
  onMarkSimTrade: (direction: "long" | "short") => void;
  onClearSimTrade: () => void;
}

const SPEEDS = [
  { label: "0.5x", ms: 900 },
  { label: "1x", ms: 450 },
  { label: "2x", ms: 220 },
  { label: "4x", ms: 100 },
] as const;

const SHORT_STRUCTURE: Record<StructureKind, string> = {
  bos_bull: "BOS多",
  choch_bull: "CHoCH多",
  bos_bear: "BOS空",
  choch_bear: "CHoCH空",
  ranging: "震荡",
};

export function ReplayControls({
  isIntraday,
  currentIndex,
  minIndex,
  maxIndex,
  currentLabel,
  currentClose,
  isPlaying,
  speedMs,
  structure,
  structureCn,
  simTrade,
  onTogglePlay,
  onStep,
  onSeek,
  onChangeSpeed,
  onReset,
  onExit,
  onMarkSimTrade,
  onClearSimTrade,
}: ReplayControlsProps) {
  const isBull = structure === "bos_bull" || structure === "choch_bull";
  const isBear = structure === "bos_bear" || structure === "choch_bear";
  const speedIdx = Math.max(0, SPEEDS.findIndex((s) => s.ms === speedMs));
  const curSpeed = SPEEDS[speedIdx] ?? SPEEDS[1];
  const nextSpeed = SPEEDS[(speedIdx + 1) % SPEEDS.length];

  const shortLabel = currentLabel.length === 10 ? currentLabel.slice(5) : currentLabel;
  const badgeText = isIntraday && structureCn === "盘前观察" ? "盘前" : SHORT_STRUCTURE[structure];

  const simMetrics = (() => {
    if (!simTrade || simTrade.entryPrice <= 0) return null;
    const isLong = simTrade.direction === "long";
    const diff = isLong
      ? currentClose - simTrade.entryPrice
      : simTrade.entryPrice - currentClose;
    const pct = (diff / simTrade.entryPrice) * 100;
    const risk = Math.abs(simTrade.entryPrice - simTrade.stopPrice);
    const rMult = risk > 0 ? diff / risk : 0;
    return { pct, rMult, isProfit: diff >= 0 };
  })();

  return (
    <div className="flex items-center gap-2 flex-wrap rounded-[var(--radius-control)] bg-[var(--bg-elevated)]/75 px-2.5 py-1.5 font-num text-[11px]">
      {/* Playback cluster */}
      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={() => onStep(-1)}
          disabled={currentIndex <= minIndex}
          title="上一根 (←)"
          className="p-1 rounded text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-30 cursor-pointer"
        >
          <SkipBack className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={onTogglePlay}
          title={isPlaying ? "暂停 (Space)" : "播放 (Space)"}
          className="p-1.5 rounded-full bg-[var(--accent-brand)] text-white hover:opacity-90 cursor-pointer"
        >
          {isPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
        </button>

        <button
          type="button"
          onClick={() => onStep(1)}
          disabled={currentIndex >= maxIndex}
          title="下一根 (→)"
          className="p-1 rounded text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-30 cursor-pointer"
        >
          <SkipForward className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={() => onChangeSpeed(nextSpeed.ms)}
          title={`点击切换倍速（下一档 ${nextSpeed.label}）`}
          className="px-1.5 py-0.5 rounded bg-[var(--bg-surface)] text-[10px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer min-w-[30px] text-center"
        >
          {curSpeed.label}
        </button>

        <button
          type="button"
          onClick={onReset}
          title="回到起点"
          className="p-1 rounded text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          <RotateCcw className="w-3 h-3" />
        </button>
      </div>

      {/* Scrubber + compact timestamp */}
      <div className="flex items-center gap-2 flex-1 min-w-[160px]">
        <input
          type="range"
          min={minIndex}
          max={maxIndex}
          value={currentIndex}
          onChange={(e) => onSeek(Number(e.target.value))}
          aria-label="K 线回放进度"
          className="flex-1 h-1 accent-[var(--accent-brand)] cursor-pointer"
        />
        <span className="text-[10px] text-[var(--text-muted)] shrink-0 tabular-nums">
          {shortLabel} · {currentIndex + 1}/{maxIndex + 1}
        </span>
      </div>

      {/* Compact structure badge + optional sim marker + exit */}
      <div className="flex items-center gap-1.5 shrink-0">
        <span
          title={structureCn}
          className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-[var(--bg-surface)]"
          style={{
            color: isBull ? "var(--up)" : isBear ? "var(--down)" : "var(--text-muted)",
          }}
        >
          {badgeText}
        </span>

        {simTrade && simMetrics ? (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--bg-surface)] text-[10px]">
            <span className="text-[var(--text-muted)]">
              {simTrade.direction === "long" ? "多" : "空"}
            </span>
            <span
              className="font-semibold"
              style={{ color: simMetrics.isProfit ? "var(--up)" : "var(--down)" }}
            >
              {`${simMetrics.pct >= 0 ? "+" : ""}${simMetrics.pct.toFixed(1)}%`}
            </span>
            <button
              type="button"
              onClick={onClearSimTrade}
              title="清除模拟单"
              className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="w-2.5 h-2.5" />
            </button>
          </span>
        ) : (
          <div className="inline-flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => onMarkSimTrade("long")}
              title="在此价格标记模拟做多"
              className="px-1.5 py-0.5 rounded text-[10px] text-[var(--up)] hover:bg-[var(--up)]/10 cursor-pointer"
            >
              +多
            </button>
            <button
              type="button"
              onClick={() => onMarkSimTrade("short")}
              title="在此价格标记模拟做空"
              className="px-1.5 py-0.5 rounded text-[10px] text-[var(--down)] hover:bg-[var(--down)]/10 cursor-pointer"
            >
              +空
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={onExit}
          title="退出回放 (Esc)"
          className="p-1 rounded text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
