export interface MiniCandle {
  o: number;
  h: number;
  l: number;
  c: number;
}

interface MiniCandlesProps {
  data: MiniCandle[];
  width?: number;
  height?: number;
  className?: string;
}

export function MiniCandles({ data, width = 112, height = 34, className }: MiniCandlesProps) {
  if (data.length < 2) {
    return <div style={{ width, height }} className="opacity-30" />;
  }

  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const bar of data) {
    if (bar.l < min) min = bar.l;
    if (bar.h > max) max = bar.h;
  }
  const range = max - min || 1;
  const padX = 1.5;
  const padY = 2;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;
  const step = innerW / data.length;
  const bodyW = Math.max(1.4, Math.min(3.2, step * 0.62));

  const toY = (v: number) => padY + (1 - (v - min) / range) * innerH;

  return (
    <svg
      width={className ? undefined : width}
      height={className ? undefined : height}
      viewBox={`0 0 ${width} ${height}`}
      className={className ? `shrink-0 ${className}` : "shrink-0"}
      aria-hidden="true"
    >
      {data.map((bar, idx) => {
        const cx = padX + step * (idx + 0.5);
        const yHigh = toY(bar.h);
        const yLow = toY(bar.l);
        const yOpen = toY(bar.o);
        const yClose = toY(bar.c);
        const bodyTop = Math.min(yOpen, yClose);
        const bodyH = Math.max(1.2, Math.abs(yClose - yOpen));
        const color = bar.c >= bar.o ? "var(--up)" : "var(--down)";

        return (
          <g key={`${cx.toFixed(1)}-${bar.o}-${bar.c}`}>
            <line
              x1={cx.toFixed(1)}
              y1={yHigh.toFixed(1)}
              x2={cx.toFixed(1)}
              y2={yLow.toFixed(1)}
              stroke={color}
              strokeWidth={1}
              strokeLinecap="round"
            />
            <rect
              x={(cx - bodyW / 2).toFixed(1)}
              y={bodyTop.toFixed(1)}
              width={bodyW.toFixed(1)}
              height={bodyH.toFixed(1)}
              rx={0.4}
              fill={color}
            />
          </g>
        );
      })}
    </svg>
  );
}
