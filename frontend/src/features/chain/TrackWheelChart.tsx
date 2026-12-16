import type { ChainTrack } from "@/features/chain/api";
import { formatSignedPct } from "@/shared/lib/format";

interface TrackWheelChartProps {
  tracks: ChainTrack[];
  activeTrackKey: string | null;
  onSelectTrack: (key: string | null) => void;
}

const PALETTE = [
  "#2563eb", // blue
  "#0891b2", // cyan
  "#4f46e5", // indigo
  "#0d9488", // teal
  "#7c3aed", // violet
  "#0284c7", // sky
  "#059669", // emerald
  "#d97706", // amber
  "#db2777", // pink
  "#ea580c", // orange
  "#16a34a", // green
  "#6366f1", // indigo-soft
  "#9333ea", // purple
  "#64748b", // slate
];

function polarToCartesian(cx: number, cy: number, r: number, angleRad: number) {
  return {
    x: cx + r * Math.cos(angleRad),
    y: cy + r * Math.sin(angleRad),
  };
}

function donutArcPath(
  cx: number,
  cy: number,
  rOuter: number,
  rInner: number,
  startAngle: number,
  endAngle: number,
): string {
  const p1 = polarToCartesian(cx, cy, rOuter, startAngle);
  const p2 = polarToCartesian(cx, cy, rOuter, endAngle);
  const p3 = polarToCartesian(cx, cy, rInner, endAngle);
  const p4 = polarToCartesian(cx, cy, rInner, startAngle);
  const largeArc = endAngle - startAngle > Math.PI ? 1 : 0;

  return [
    `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`,
    `A ${rOuter} ${rOuter} 0 ${largeArc} 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`,
    `L ${p3.x.toFixed(2)} ${p3.y.toFixed(2)}`,
    `A ${rInner} ${rInner} 0 ${largeArc} 0 ${p4.x.toFixed(2)} ${p4.y.toFixed(2)}`,
    "Z",
  ].join(" ");
}

interface SliceGeom {
  track: ChainTrack;
  color: string;
  startAngle: number;
  endAngle: number;
  midAngle: number;
  side: "left" | "right";
  labelY: number;
}

export function TrackWheelChart({ tracks, activeTrackKey, onSelectTrack }: TrackWheelChartProps) {
  if (tracks.length === 0) return null;

  const cx = 420;
  const cy = 205;
  const rOuter = 138;
  const rInner = 80;
  const gapRad = 0.016;

  // Give small tracks a minimum visual weight so every slice is crisp and clickable
  const weights = tracks.map((t) => Math.max(t.stock_count, 7));
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const totalStocks = tracks.reduce((a, t) => a + t.stock_count, 0);

  let cursor = -Math.PI / 2;
  const slices: SliceGeom[] = tracks.map((track, idx) => {
    const span = (weights[idx] / totalWeight) * Math.PI * 2;
    const startAngle = cursor + gapRad / 2;
    const endAngle = cursor + span - gapRad / 2;
    const midAngle = (startAngle + endAngle) / 2;
    cursor += span;
    const isRight = Math.cos(midAngle) >= 0;
    return {
      track,
      color: PALETTE[idx % PALETTE.length],
      startAngle,
      endAngle,
      midAngle,
      side: isRight ? "right" : "left",
      labelY: cy + (rOuter + 24) * Math.sin(midAngle),
    };
  });

  // Evenly distribute left & right outer label Y positions so labels never collide
  const spreadSide = (side: "left" | "right") => {
    const group = slices
      .filter((s) => s.side === side)
      .sort((a, b) => Math.sin(a.midAngle) - Math.sin(b.midAngle));
    const n = group.length;
    if (n === 0) return;
    const minY = 26;
    const maxY = 384;
    const step = n > 1 ? (maxY - minY) / (n - 1) : 0;
    group.forEach((s, i) => {
      s.labelY = n > 1 ? minY + i * step : cy;
    });
  };
  spreadSide("left");
  spreadSide("right");

  const activeTrack = activeTrackKey
    ? (tracks.find((t) => t.key === activeTrackKey) ?? null)
    : null;

  return (
    <div className="w-full overflow-x-auto">
      <svg
        viewBox="0 0 840 410"
        className="w-full max-w-[840px] mx-auto h-auto select-none"
        role="img"
        aria-label="14 核心赛道分布环形总图"
      >
        {/* Leader lines + horizontal outer labels */}
        {slices.map((s) => {
          const isActive = s.track.key === activeTrackKey;
          const dimmed = Boolean(activeTrackKey && !isActive);
          const pEdge = polarToCartesian(cx, cy, isActive ? rOuter + 8 : rOuter + 3, s.midAngle);
          const elbowX = s.side === "right" ? cx + rOuter + 26 : cx - rOuter - 26;
          const textX = s.side === "right" ? cx + rOuter + 44 : cx - rOuter - 44;

          return (
            <g
              key={`lbl-${s.track.key}`}
              onClick={() => onSelectTrack(s.track.key)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") onSelectTrack(s.track.key);
              }}
              className="cursor-pointer"
              opacity={dimmed ? 0.45 : 1}
            >
              <polyline
                points={`${pEdge.x.toFixed(1)},${pEdge.y.toFixed(1)} ${elbowX.toFixed(1)},${s.labelY.toFixed(1)} ${(textX + (s.side === "right" ? -6 : 6)).toFixed(1)},${s.labelY.toFixed(1)}`}
                fill="none"
                stroke={isActive ? "var(--accent-brand)" : s.color}
                strokeWidth={isActive ? 1.6 : 1}
                strokeOpacity={isActive ? 1 : 0.55}
              />
              <circle cx={pEdge.x} cy={pEdge.y} r={2} fill={s.color} />
              <text
                x={textX}
                y={s.labelY + 4}
                textAnchor={s.side === "right" ? "start" : "end"}
                fontSize={isActive ? 12.5 : 11.5}
                fontWeight={isActive ? 600 : 500}
                fill={isActive ? "var(--accent-brand)" : "var(--text-primary)"}
              >
                {s.track.name_cn}
                <tspan
                  fill="var(--text-muted)"
                  fontSize={10.5}
                  fontWeight={400}
                >{` (${s.track.stock_count})`}</tspan>
              </text>
            </g>
          );
        })}

        {/* Donut arcs */}
        {slices.map((s) => {
          const isActive = s.track.key === activeTrackKey;
          const dimmed = Boolean(activeTrackKey && !isActive);
          const outer = isActive ? rOuter + 7 : rOuter;
          const d = donutArcPath(cx, cy, outer, rInner, s.startAngle, s.endAngle);
          return (
            <path
              key={s.track.key}
              d={d}
              fill={s.color}
              fillOpacity={dimmed ? 0.35 : isActive ? 1 : 0.85}
              stroke="var(--bg-surface)"
              strokeWidth={1.5}
              onClick={() => onSelectTrack(s.track.key)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") onSelectTrack(s.track.key);
              }}
              className="cursor-pointer transition-opacity duration-150 hover:opacity-100"
            >
              <title>
                {s.track.name_cn}（{s.track.stock_count} 家 ·{" "}
                {formatSignedPct(s.track.avg_change_pct)}）
              </title>
            </path>
          );
        })}

        {/* Center hub — click to reset to overview */}
        <g
          onClick={() => onSelectTrack(null)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") onSelectTrack(null);
          }}
          className="cursor-pointer"
        >
          <circle
            cx={cx}
            cy={cy}
            r={rInner - 4}
            fill="var(--bg-surface)"
            stroke="var(--border-subtle)"
            strokeWidth={1}
          />
          {activeTrack ? (
            <>
              <text
                x={cx}
                y={cy - 14}
                textAnchor="middle"
                fontSize={12.5}
                fontWeight={600}
                fill="var(--text-primary)"
              >
                {activeTrack.name_cn}
              </text>
              <text
                x={cx}
                y={cy + 6}
                textAnchor="middle"
                fontSize={13}
                fontWeight={700}
                fill={(activeTrack.avg_change_pct ?? 0) >= 0 ? "var(--up)" : "var(--down)"}
              >
                {formatSignedPct(activeTrack.avg_change_pct)}
              </text>
              <text x={cx} y={cy + 24} textAnchor="middle" fontSize={10} fill="var(--text-muted)">
                {activeTrack.stock_count} 家 · 点圆心回总览
              </text>
            </>
          ) : (
            <>
              <text x={cx} y={cy - 10} textAnchor="middle" fontSize={11} fill="var(--text-muted)">
                核心赛道总图
              </text>
              <text
                x={cx}
                y={cy + 12}
                textAnchor="middle"
                fontSize={20}
                fontWeight={700}
                fill="var(--text-primary)"
              >
                {tracks.length} 赛道
              </text>
              <text x={cx} y={cy + 30} textAnchor="middle" fontSize={10.5} fill="var(--text-muted)">
                {totalStocks} 只核心美股
              </text>
            </>
          )}
        </g>
      </svg>
    </div>
  );
}
