import type { RateStat, StockPriceAction } from "@/features/stock-detail/api";
import { pctTextClass } from "@/features/tools/cells";
import { formatPrice, formatSignedPct } from "@/shared/lib/format";

interface PriceActionPanelProps {
  priceAction: StockPriceAction | null | undefined;
  currentPrice: number;
}

function structureBadgeClass(structure: StockPriceAction["structure"]): string {
  if (structure === "bos_bull" || structure === "choch_bull") {
    return "bg-[var(--up-bg)] text-[var(--up)] border-[var(--up)]/35";
  }
  if (structure === "bos_bear" || structure === "choch_bear") {
    return "bg-[var(--down-bg)] text-[var(--down)] border-[var(--down)]/35";
  }
  return "bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)]";
}

function barFillColor(rate: number | null): string {
  if (rate === null) return "var(--border-strong)";
  if (rate >= 60) return "var(--up)";
  if (rate <= 40) return "var(--accent-warn)";
  return "var(--accent-brand)";
}

function StatBarRow({
  label,
  hint,
  stat,
}: {
  label: string;
  hint: string;
  stat: RateStat;
}) {
  const rate = stat.rate_pct;
  const pctWidth = rate !== null ? Math.max(4, Math.min(100, rate)) : 0;

  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-2 text-[11px]">
        <span className="text-[var(--text-secondary)] truncate" title={hint}>
          {label}
        </span>
        <span className="font-num shrink-0 flex items-baseline gap-1.5">
          <span className="font-semibold text-[var(--text-primary)]">
            {rate !== null ? `${rate.toFixed(0)}%` : "—"}
          </span>
          <span className="text-[10px] text-[var(--text-muted)]">({stat.samples}次)</span>
        </span>
      </div>
      <div className="h-1.5 w-full rounded-full bg-[var(--bg-elevated)] overflow-hidden">
        {rate !== null && (
          <div
            className="h-full rounded-full transition-all"
            style={{
              width: `${pctWidth}%`,
              backgroundColor: barFillColor(rate),
            }}
          />
        )}
      </div>
    </div>
  );
}

interface LadderRow {
  key: string;
  label: string;
  priceText: string;
  sortPrice: number;
  distPct: number;
  dateHint?: string | null;
  kind: "bear-ob" | "bear-fvg" | "vah" | "current" | "poc" | "bull-fvg" | "bull-ob" | "val";
}

function dotClass(kind: LadderRow["kind"]): string {
  switch (kind) {
    case "bear-ob":
      return "bg-[var(--down)]";
    case "bear-fvg":
      return "bg-[var(--down)]/60";
    case "bull-ob":
      return "bg-[var(--up)]";
    case "bull-fvg":
      return "bg-[var(--up)]/60";
    case "poc":
      return "bg-amber-500";
    case "vah":
    case "val":
      return "bg-[var(--text-muted)]";
    case "current":
      return "bg-[var(--accent-brand)]";
  }
}

export function PriceActionPanel({ priceAction, currentPrice }: PriceActionPanelProps) {
  if (!priceAction) {
    return (
      <p className="text-xs text-[var(--text-muted)] py-2">
        日线样本不足 20 根，暂无法生成价格行为与股性画像。
      </p>
    );
  }

  const vp = priceAction.volume_profile;
  const rows: LadderRow[] = [];

  if (currentPrice > 0) {
    rows.push({
      key: "current",
      label: "当前现价",
      priceText: formatPrice(currentPrice),
      sortPrice: currentPrice,
      distPct: 0,
      kind: "current",
    });
  }

  if (priceAction.nearest_bearish_ob) {
    const z = priceAction.nearest_bearish_ob;
    rows.push({
      key: "bear-ob",
      label: "看跌 OB",
      priceText: `${formatPrice(z.bottom)}–${formatPrice(z.top)}`,
      sortPrice: (z.bottom + z.top) / 2,
      distPct: z.dist_pct,
      dateHint: z.formed_date,
      kind: "bear-ob",
    });
  }

  if (priceAction.nearest_bearish_fvg) {
    const z = priceAction.nearest_bearish_fvg;
    rows.push({
      key: "bear-fvg",
      label: "看跌 FVG",
      priceText: `${formatPrice(z.bottom)}–${formatPrice(z.top)}`,
      sortPrice: (z.bottom + z.top) / 2,
      distPct: z.dist_pct,
      dateHint: z.formed_date,
      kind: "bear-fvg",
    });
  }

  if (vp) {
    const vahDist = currentPrice > 0 ? ((vp.vah - currentPrice) / currentPrice) * 100 : 0;
    const valDist = currentPrice > 0 ? ((vp.val - currentPrice) / currentPrice) * 100 : 0;
    rows.push({
      key: "vah",
      label: "VAH 价值区上沿",
      priceText: formatPrice(vp.vah),
      sortPrice: vp.vah,
      distPct: vahDist,
      kind: "vah",
    });
    rows.push({
      key: "poc",
      label: `POC 筹码峰 (${vp.lookback_days}D)`,
      priceText: formatPrice(vp.poc),
      sortPrice: vp.poc,
      distPct: vp.dist_poc_pct,
      kind: "poc",
    });
    rows.push({
      key: "val",
      label: "VAL 价值区下沿",
      priceText: formatPrice(vp.val),
      sortPrice: vp.val,
      distPct: valDist,
      kind: "val",
    });
  }

  if (priceAction.nearest_bullish_fvg) {
    const z = priceAction.nearest_bullish_fvg;
    rows.push({
      key: "bull-fvg",
      label: "看涨 FVG",
      priceText: `${formatPrice(z.bottom)}–${formatPrice(z.top)}`,
      sortPrice: (z.bottom + z.top) / 2,
      distPct: z.dist_pct,
      dateHint: z.formed_date,
      kind: "bull-fvg",
    });
  }

  if (priceAction.nearest_bullish_ob) {
    const z = priceAction.nearest_bullish_ob;
    rows.push({
      key: "bull-ob",
      label: "看涨 OB",
      priceText: `${formatPrice(z.bottom)}–${formatPrice(z.top)}`,
      sortPrice: (z.bottom + z.top) / 2,
      distPct: z.dist_pct,
      dateHint: z.formed_date,
      kind: "bull-ob",
    });
  }

  rows.sort((a, b) => b.sortPrice - a.sortPrice);

  return (
    <div className="space-y-3">
      {/* ── Structure & Tags Header ── */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`px-2 py-0.5 rounded-full border text-[11px] font-semibold ${structureBadgeClass(
              priceAction.structure,
            )}`}
          >
            {priceAction.structure_cn}
          </span>
          {priceAction.last_break_level !== null && (
            <span className="text-[11px] font-num text-[var(--text-muted)]">
              突破位 {formatPrice(priceAction.last_break_level)}
              {priceAction.last_break_date ? ` (${priceAction.last_break_date})` : ""}
            </span>
          )}
        </div>
        <span className="text-[10px] font-num text-[var(--text-muted)]">
          近 {priceAction.sample_bars} 根日线统计
        </span>
      </div>

      {(priceAction.dna_tags.length > 0 || priceAction.active_signals.length > 0) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {priceAction.dna_tags.map((tag) => (
            <span
              key={`dna-${tag}`}
              className="px-2 py-0.5 rounded-[var(--radius-pill)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[10px] text-[var(--text-secondary)]"
            >
              {tag}
            </span>
          ))}
          {priceAction.active_signals.map((sig) => (
            <span
              key={`sig-${sig}`}
              className="px-2 py-0.5 rounded-[var(--radius-pill)] border border-[var(--accent-brand)]/40 bg-[var(--accent-brand)]/10 text-[10px] font-medium text-[var(--accent-brand)]"
            >
              {sig}
            </span>
          ))}
        </div>
      )}

      {/* ── Main 2-Column Body: Behavioral Stats + Key Level Ruler ── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-3 border-t border-[var(--border-subtle)]">
        {/* Left: 1Y Behavioral DNA Stats */}
        <div className="space-y-2.5">
          <div className="flex items-baseline justify-between">
            <h3 className="text-[11px] font-semibold text-[var(--text-secondary)]">
              1Y 股性行为统计
            </h3>
            <span className="text-[10px] font-num text-[var(--text-muted)]">
              20D 均振幅{" "}
              <strong className="text-[var(--text-primary)] font-medium">
                {priceAction.stats.avg_daily_range_pct !== null
                  ? `${priceAction.stats.avg_daily_range_pct.toFixed(2)}%`
                  : "—"}
              </strong>
            </span>
          </div>

          <div className="space-y-2.5 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/50 p-3">
            <StatBarRow
              label="20日突破 · 5日延续"
              hint="收盘创 20 日新高后，5 个交易日后仍高于突破价的比例"
              stat={priceAction.stats.breakout_5d}
            />
            <StatBarRow
              label="破20日低 · 假跌破收回"
              hint="盘中跌破 20 日低点但收盘或 3 日内收复该低点的比例"
              stat={priceAction.stats.fakeout_reclaim}
            />
            <StatBarRow
              label="跳空缺口 · 5日回补"
              hint="跳空幅度 ≥1.5% 后 5 个交易日内回补前收价的比例"
              stat={priceAction.stats.gap_fill_5d}
            />
            <StatBarRow
              label="回踩 EMA20 · 5日反弹"
              hint="上升趋势中回踩至 EMA20 附近后 5 日收涨的比例"
              stat={priceAction.stats.ema20_bounce}
            />
          </div>
        </div>

        {/* Right: Key Structural Level Ruler */}
        <div className="space-y-2.5">
          <div className="flex items-baseline justify-between">
            <h3 className="text-[11px] font-semibold text-[var(--text-secondary)]">
              关键结构位标尺
            </h3>
            <span className="text-[10px] text-[var(--text-muted)]">由高到低 · 距现价</span>
          </div>

          <div className="rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/50 p-1.5 space-y-1">
            {rows.map((row) => {
              const isCurrent = row.kind === "current";
              return (
                <div
                  key={row.key}
                  className={`flex items-center justify-between gap-2 px-2 py-1 rounded-[var(--radius-pill)] text-[11px] ${
                    isCurrent
                      ? "bg-[var(--accent-brand)]/12 border border-[var(--accent-brand)]/40 font-semibold text-[var(--text-primary)]"
                      : "hover:bg-[var(--bg-elevated)]/70"
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${dotClass(row.kind)}`} />
                    <span
                      className={`truncate ${
                        isCurrent ? "text-[var(--accent-brand)]" : "text-[var(--text-secondary)]"
                      }`}
                    >
                      {row.label}
                    </span>
                    {row.dateHint && (
                      <span className="hidden sm:inline font-num text-[10px] text-[var(--text-muted)] shrink-0">
                        {row.dateHint.slice(5)}
                      </span>
                    )}
                  </div>
                  <div className="flex items-baseline gap-2.5 font-num shrink-0">
                    <span className="text-[var(--text-primary)] font-medium">{row.priceText}</span>
                    <span
                      className={`w-[48px] text-right text-[10px] ${
                        isCurrent ? "text-[var(--accent-brand)]" : pctTextClass(row.distPct)
                      }`}
                    >
                      {isCurrent ? "基准" : formatSignedPct(row.distPct)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
