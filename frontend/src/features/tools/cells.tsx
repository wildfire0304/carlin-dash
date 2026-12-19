import type { ScreenerItem } from "@/features/tools/api";
import { Sparkline } from "@/shared/components/Sparkline";
import {
  type ExtQuoteLike,
  type ExtSession,
  type UsMarketSession,
  extSessionLabel,
  formatPrice,
  formatSignedPct,
  getUsMarketSession,
  resolveQuoteSession,
} from "@/shared/lib/format";
import { adxTone, ema20Tone, rsTone, rsiTone, tonePillClass } from "@/shared/lib/metricStyles";
import { useWatchlistStore } from "@/shared/stores/watchlist";
import { ArrowDown, ArrowUp, ArrowUpDown, Info, Star } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export function pctBadgeClass(val: number | null | undefined): string {
  if (val === null || val === undefined) {
    return "bg-[var(--bg-elevated)] text-[var(--text-muted)] border border-[var(--border-subtle)]";
  }
  return val >= 0
    ? "bg-[var(--up-bg)] text-[var(--up)] border border-[var(--up)]/40"
    : "bg-[var(--down-bg)] text-[var(--down)] border border-[var(--down)]/40";
}

export function pctTextClass(val: number | null | undefined): string {
  if (val === null || val === undefined) return "text-[var(--text-muted)]";
  return val >= 0 ? "text-[var(--up)]" : "text-[var(--down)]";
}

/** Soft tinted pill, no border — tint carries the semantics, not the outline. */
export function signalBadgeClass(kind: string | undefined): string {
  if (kind === "pullback_buy")
    return "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 border border-emerald-500/40";
  if (kind === "strong_trend")
    return "bg-[var(--accent-brand-soft)] text-[var(--accent-brand)] border border-[var(--accent-brand-border)]";
  if (kind === "overextended")
    return "bg-amber-500/14 text-amber-600 dark:text-amber-400 border border-amber-500/40";
  if (kind === "oversold")
    return "bg-cyan-500/12 text-cyan-600 dark:text-cyan-400 border border-cyan-500/40";
  if (kind === "bear_trend")
    return "bg-rose-500/12 text-rose-600 dark:text-rose-400 border border-rose-500/40";
  return "bg-[var(--bg-elevated)] text-[var(--text-secondary)] border border-[var(--border-subtle)]";
}

export function formatCap(val: number | null | undefined): string {
  if (!val || val <= 0) return "—";
  if (val >= 1e12) return `${(val / 1e12).toFixed(2)}T`;
  if (val >= 1e9) return `${(val / 1e9).toFixed(0)}B`;
  return `${(val / 1e6).toFixed(0)}M`;
}

/** 移动端卡片与指标胶囊所需的最小行情字段集（ScreenerItem / WatchlistItem 均满足） */
export type MetricItem = Pick<
  ScreenerItem,
  | "sparkline_30d"
  | "ret_1m_pct"
  | "change_pct"
  | "rs_vs_qqq_1m"
  | "dist_ema20_pct"
  | "adx14"
  | "rsi14"
  | "range_52w_pos_pct"
  | "low_52w"
  | "high_52w"
  | "drawdown_52w_pct"
>;

/** 统一移动端个股卡片所需字段（点位与选股 / 自选监控共用同一张卡） */
export type MobileCardItem = MetricItem &
  Pick<
    ScreenerItem,
    | "symbol"
    | "sector_cn"
    | "ai_chain_subsector_cn"
    | "market_cap"
    | "signal_kind"
    | "signal_label"
    | "vol_ratio"
    | "price"
    | "ext_session"
    | "ext_price"
    | "ext_change_pct"
  >;

/** 近期量能比：5 日均量 / 20 日均量（数据层 `levels.vol_ratio_5_20` 口径） */
export function volRatioTone(val: number | null | undefined): string {
  if (val === null || val === undefined) return "bg-[var(--bg-elevated)] text-[var(--text-muted)]";
  if (val >= 1.5) return "bg-rose-500/12 text-rose-600 dark:text-rose-400";
  if (val >= 1.2) return "bg-amber-500/12 text-amber-600 dark:text-amber-400";
  if (val >= 0.8) return "bg-[var(--bg-elevated)] text-[var(--text-secondary)]";
  return "bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]";
}

export function volRatioLabel(val: number | null | undefined): string {
  if (val === null || val === undefined) return "无量能";
  if (val >= 1.5) return "明显放量";
  if (val >= 1.2) return "温和放量";
  if (val >= 0.8) return "常态";
  return "缩量";
}

export function WatchStar({ symbol }: { symbol: string }) {
  const { symbols, toggleSymbol } = useWatchlistStore();
  const active = symbols.includes(symbol);
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        toggleSymbol(symbol);
      }}
      aria-label={active ? `移出自选 ${symbol}` : `加入自选 ${symbol}`}
      title={active ? "移出自选" : "加入自选"}
      className={`p-1.5 rounded-[var(--radius-pill)] transition-colors ${
        active
          ? "text-amber-400 hover:bg-amber-500/10"
          : "text-[var(--text-muted)] hover:text-amber-400 hover:bg-[var(--bg-elevated)]"
      }`}
    >
      <Star className="w-3.5 h-3.5" fill={active ? "currentColor" : "none"} strokeWidth={1.6} />
    </button>
  );
}

/** 暂无扩展时段成交时的黄底 C{昨收} 标记（固定用品牌警告色，不随红绿配色切换） */
export function ClosePriceFallback({
  price,
  className = "text-[12px]",
}: {
  price: number;
  className?: string;
}) {
  return (
    <span
      title="当前时段暂无成交，显示最近收盘价"
      className={`inline-block rounded-[var(--radius-pill)] px-1.5 py-0.5 bg-[var(--accent-warn-soft)] font-semibold text-[var(--accent-warn)] leading-tight ${className}`}
    >
      C{formatPrice(price)}
    </span>
  );
}

/** 极小的盘前/盘后/夜盘淡色微标，跟在扩展时段现价后面 */
export function ExtSessionTag({ session }: { session: ExtSession }) {
  return (
    <span className="ml-1 align-middle text-[9px] font-normal leading-none text-[var(--text-muted)]">
      {extSessionLabel(session)}
    </span>
  );
}

/**
 * 现价单元格（表格用）：
 * - 盘中：正规盘现价 $xx
 * - 盘前/盘后有成交：扩展时段成交价 $xx + 极小盘前/盘后微标
 * - 盘前/盘后无成交：IBKR 风格黄底 Cxx（最近收盘价）
 */
export function PriceCell({
  item,
  session,
}: {
  item: ExtQuoteLike;
  session?: UsMarketSession;
}) {
  const v = resolveQuoteSession(item, session ?? getUsMarketSession());

  return (
    <div className="text-right font-num whitespace-nowrap">
      {v.isCloseFallback ? (
        <ClosePriceFallback price={v.prevClosePrice} />
      ) : (
        <div className="text-[13px] font-medium text-[var(--text-primary)] leading-tight">
          {formatPrice(v.displayPrice)}
          {v.hasExt && v.extSession && <ExtSessionTag session={v.extSession} />}
        </div>
      )}
    </div>
  );
}

/**
 * 当前时段涨跌单元格（表格用）：
 * - 盘中：今日涨跌胶囊
 * - 盘前/盘后：当前时段（盘前/盘后）涨跌胶囊；暂无成交显示 —
 */
export function SessionChangeCell({
  item,
  session,
}: {
  item: ExtQuoteLike;
  session?: UsMarketSession;
}) {
  const v = resolveQuoteSession(item, session ?? getUsMarketSession());
  return (
    <div className="text-right font-num whitespace-nowrap">
      {v.displayChangePct === null ? (
        <span className="text-[11px] text-[var(--text-muted)]">—</span>
      ) : (
        <span
          className={`inline-block px-1.5 py-0.5 rounded font-medium text-[11px] tabular-nums ${pctBadgeClass(v.displayChangePct)}`}
        >
          {formatSignedPct(v.displayChangePct)}
        </span>
      )}
    </div>
  );
}

/**
 * 昨日收盘单元格（仅非常规时段出现的第 3 列）：
 * 两行紧凑展示上一正规盘的收盘价与收盘涨跌幅。
 */
export function PrevCloseCell({
  item,
  session,
}: {
  item: ExtQuoteLike;
  session?: UsMarketSession;
}) {
  const v = resolveQuoteSession(item, session ?? getUsMarketSession());
  return (
    <div className="text-right font-num whitespace-nowrap leading-tight">
      <div className="text-[12px] text-[var(--text-primary)]">{formatPrice(v.prevClosePrice)}</div>
      <div className={`text-[10px] ${pctTextClass(v.prevCloseChangePct)}`}>
        {formatSignedPct(v.prevCloseChangePct)}
      </div>
    </div>
  );
}

/** 52W 区间滑轨：一条轨道 + 一个圆点，比三格数字更好读 */
export function RangeBar({
  pos,
  className = "h-1.5",
  dotClass = "w-2.5 h-2.5",
}: {
  pos: number;
  className?: string;
  dotClass?: string;
}) {
  const clamped = Math.max(2, Math.min(100, pos));
  return (
    <div className={`relative w-full rounded-full bg-[var(--border-strong)] ${className}`}>
      <div
        className="absolute inset-y-0 left-0 rounded-full bg-[var(--accent-brand)]/25"
        style={{ width: `${clamped}%` }}
      />
      <div
        className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 rounded-full bg-[var(--accent-brand)] ring-2 ring-[var(--bg-surface)] ${dotClass}`}
        style={{ left: `${clamped}%` }}
      />
    </div>
  );
}

/**
 * 52W 区间控件（桌面表格 / 移动端卡片共用）：
 * 滑轨左端 = 52W 最低价、右端 = 52W 最高价（数值贴各自端点），圆点 = 现价所处位置；
 * 回撤作为「滑块浮标」贴在圆点正上方（靠近两端时自动改为左/右对齐，避免溢出单元格）。
 */
export function Range52Cell({ item }: { item: MetricItem }) {
  const pos = Math.max(2, Math.min(100, item.range_52w_pos_pct));
  const edge = pos <= 20 ? "left" : pos >= 80 ? "right" : "mid";
  return (
    <div
      className="w-full"
      title="滑轨左端=52W 最低、右端=52W 最高、圆点=现价位置；圆点上方为距 52W 最高价的回撤"
    >
      <div className="relative h-[17px]">
        <span
          style={edge === "mid" ? { left: `${pos}%`, transform: "translateX(-50%)" } : undefined}
          className={`absolute bottom-0 whitespace-nowrap text-[10px] leading-none font-num font-medium tabular-nums ${pctTextClass(item.drawdown_52w_pct)} ${
            edge === "left" ? "left-0" : edge === "right" ? "right-0" : ""
          }`}
        >
          {formatSignedPct(item.drawdown_52w_pct)}
        </span>
      </div>
      <RangeBar pos={item.range_52w_pos_pct} className="mt-1 h-1.5" dotClass="w-2.5 h-2.5" />
      <div className="mt-1 flex items-baseline justify-between gap-2 text-[10px] leading-none font-num tabular-nums text-[var(--text-muted)]">
        <span>{formatPrice(item.low_52w)}</span>
        <span>{formatPrice(item.high_52w)}</span>
      </div>
    </div>
  );
}

/** 四步决策：RS 选 → E20 跟 → ADX 滤 → RSI 调（2×2 网格，四枚胶囊对齐不散） */
export function SignalQuad({
  item,
  align = "end",
  cols = 2,
}: {
  item: MetricItem;
  align?: "end" | "start";
  cols?: 2 | 4;
}) {
  const pills = [
    {
      key: "rs",
      text: `RS ${formatSignedPct(item.rs_vs_qqq_1m)}`,
      tone: rsTone(item.rs_vs_qqq_1m),
    },
    {
      key: "e20",
      text: `E20 ${formatSignedPct(item.dist_ema20_pct)}`,
      tone: ema20Tone(item.dist_ema20_pct),
    },
    {
      key: "adx",
      text: `ADX ${item.adx14 !== null && item.adx14 !== undefined ? item.adx14.toFixed(1) : "—"}`,
      tone: adxTone(item.adx14, item.dist_ema20_pct),
    },
    {
      key: "rsi",
      text: `RSI ${item.rsi14 !== null && item.rsi14 !== undefined ? item.rsi14.toFixed(1) : "—"}`,
      tone: rsiTone(item.rsi14),
    },
  ];

  return (
    <div
      className={`grid gap-1 ${cols === 2 ? "grid-cols-2 w-[142px]" : "grid-cols-4 w-full"} ${
        align === "end" ? "ml-auto" : ""
      }`}
    >
      {pills.map((pill) => (
        <span
          key={pill.key}
          className={`px-1 py-0.5 rounded-[var(--radius-pill)] text-[10px] font-bold text-center whitespace-nowrap tabular-nums ${tonePillClass(pill.tone)}`}
        >
          {pill.text}
        </span>
      ))}
    </div>
  );
}

/** 30 日走势 + 近 1 月收益 */
export function SparkCell({
  item,
  width = 112,
  height = 26,
  stretch = false,
}: {
  item: MetricItem;
  width?: number;
  height?: number;
  /** 表格里让迷你走势撑满整列，不留两侧空白 */
  stretch?: boolean;
}) {
  return (
    <div className={`flex flex-col items-center gap-0.5 ${stretch ? "w-full" : ""}`}>
      <Sparkline
        data={item.sparkline_30d}
        positive={(item.ret_1m_pct ?? item.change_pct ?? 0) >= 0}
        width={width}
        height={height}
        className={stretch ? "w-full h-[26px]" : undefined}
      />
      <span className={`text-[10px] font-num ${pctTextClass(item.ret_1m_pct)}`}>
        30日 {formatSignedPct(item.ret_1m_pct)}
      </span>
    </div>
  );
}



/** 「收盘」列的表头说明文案（三张核心表共用） */
export const CLOSE_COL_HINT = "最后一个交易日的收盘价与涨跌幅，供复盘参考；盘中不展示。";

/** 表头说明图标（ⓘ）：悬停/聚焦时在图标上方展示深色气泡（Portal 渲染，不被表格滚动容器裁切） */
export function HeaderHint({ text, forceOpen = false }: { text: string; forceOpen?: boolean }) {
  const [hovered, setHovered] = useState(false);
  const [pos, setPos] = useState<{
    left: number;
    top: number;
    placement: "top" | "bottom";
    arrowLeft: number;
  } | null>(null);
  const iconRef = useRef<HTMLSpanElement | null>(null);
  const open = hovered || forceOpen;

  const update = useCallback(() => {
    const el = iconRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const tipWidth = 240;
    const gap = 8;
    const cx = r.left + r.width / 2;
    const left = Math.min(Math.max(8, cx - tipWidth / 2), window.innerWidth - tipWidth - 8);
    const placement: "top" | "bottom" = r.top > 72 ? "top" : "bottom";
    setPos({
      left,
      top: placement === "top" ? r.top - gap : r.bottom + gap,
      placement,
      arrowLeft: Math.min(Math.max(12, cx - left), tipWidth - 12),
    });
  }, []);

  useEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    update();
    const onViewportChange = () => update();
    window.addEventListener("scroll", onViewportChange, true);
    window.addEventListener("resize", onViewportChange);
    return () => {
      window.removeEventListener("scroll", onViewportChange, true);
      window.removeEventListener("resize", onViewportChange);
    };
  }, [open, update]);

  return (
    <>
      <span
        ref={iconRef}
        data-hint="true"
        role="img"
        aria-label={`字段说明：${text}`}
        title=""
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        className="inline-flex h-3.5 w-3.5 shrink-0 cursor-help items-center justify-center text-current transition-colors hover:text-[var(--text-primary)]"
      >
        <Info className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
      </span>
      {open && pos && typeof document !== "undefined"
        ? createPortal(
            <div
              role="tooltip"
              data-hint-tooltip="true"
              style={{
                position: "fixed",
                left: pos.left,
                top: pos.top,
                width: 240,
                transform: pos.placement === "top" ? "translateY(-100%)" : undefined,
                zIndex: 120,
              }}
              className="pointer-events-none rounded-[var(--radius-pill)] border border-[var(--tooltip-border)] bg-[var(--tooltip-bg)] px-2.5 py-1.5 text-[11px] font-normal leading-relaxed text-[var(--tooltip-text)] shadow-[var(--shadow-float)]"
            >
              {text}
              <span
                aria-hidden="true"
                style={{ left: pos.arrowLeft }}
                className={`absolute h-0 w-0 -translate-x-1/2 border-x-[6px] border-x-transparent ${
                  pos.placement === "top"
                    ? "top-full border-t-[6px] border-t-[var(--tooltip-bg)]"
                    : "bottom-full border-b-[6px] border-b-[var(--tooltip-bg)]"
                }`}
              />
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

/** 可排序表头：同一套箭头语义，避免每个表各写一遍 */
export function SortTh<K extends string>({
  field,
  label,
  align = "right",
  current,
  dir,
  onSort,
  title,
  hint,
  className = "",
}: {
  field: K;
  label: string;
  align?: "right" | "center" | "left";
  current: K;
  dir: "asc" | "desc";
  onSort: (field: K) => void;
  title?: string;
  hint?: string;
  className?: string;
}) {
  const [hintFocused, setHintFocused] = useState(false);
  const justify =
    align === "right" ? "justify-end" : align === "center" ? "justify-center" : "justify-start";
  const alignClass =
    align === "right" ? "text-right" : align === "center" ? "text-center" : "text-left";
  return (
    <th className={`pb-2 px-2 font-medium whitespace-nowrap ${alignClass} ${className}`}>
      <button
        type="button"
        title={title ?? `按${label}排序`}
        onClick={(e) => {
          if (hint && (e.target as HTMLElement).closest("[data-hint]")) return;
          onSort(field);
        }}
        onFocus={() => hint && setHintFocused(true)}
        onBlur={() => hint && setHintFocused(false)}
        className={`group inline-flex items-center gap-1 hover:text-[var(--text-primary)] transition-colors ${justify}`}
      >
        <span>{label}</span>
        {hint ? <HeaderHint text={hint} forceOpen={hintFocused} /> : null}
        {current !== field ? (
          <ArrowUpDown className="w-3 h-3 opacity-30 group-hover:opacity-70" />
        ) : dir === "desc" ? (
          <ArrowDown className="w-3 h-3 text-[var(--accent-brand)]" />
        ) : (
          <ArrowUp className="w-3 h-3 text-[var(--accent-brand)]" />
        )}
      </button>
    </th>
  );
}

/**
 * 移动端个股卡片（点位与选股 / 自选监控共用）：
 * 同一套视觉语法 —— 头部（代码/徽章/结构/量能 + 现价/涨跌/昨收）→ 30日走势 + 52W 区间 → 四步指标胶囊。
 */
export function MobileStockCard({
  item,
  session,
  onOpen,
  leading,
  badges,
  metaExtra,
}: {
  item: MobileCardItem;
  session: UsMarketSession;
  onOpen: () => void;
  /** 行首插槽（如自选星标） */
  leading?: ReactNode;
  /** 代码后的附加徽章（如自选分组、静默期） */
  badges?: ReactNode;
  /** 副标题尾部附加信息（如财报日期） */
  metaExtra?: ReactNode;
}) {
  const v = resolveQuoteSession(item, session);
  const isExt = session === "pre" || session === "post" || session === "overnight";
  return (
    // biome-ignore lint/a11y/useSemanticElements: 卡片内可嵌套星标按钮（WatchStar），原生 button 不允许嵌套 button
    <div
      role="button"
      tabIndex={0}
      data-mobile-card="true"
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen();
        }
      }}
      className="w-full cursor-pointer space-y-2.5 rounded-[var(--radius-control)] px-1 py-3.5 text-left transition-colors hover:bg-[var(--bg-hover)]/50 active:bg-[var(--bg-hover)]/70"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1 flex-wrap">
            {leading}
            <span className="font-num font-semibold text-sm">{item.symbol}</span>
            {badges}
            <span
              className={`px-1.5 py-0.5 rounded text-[10px] font-medium whitespace-nowrap ${signalBadgeClass(item.signal_kind)}`}
            >
              {item.signal_label}
            </span>
            <span
              title={volRatioLabel(item.vol_ratio)}
              className={`px-1.5 py-0.5 rounded-[var(--radius-pill)] text-[10px] font-num font-bold whitespace-nowrap ${volRatioTone(item.vol_ratio)}`}
            >
              {item.vol_ratio !== null && item.vol_ratio !== undefined
                ? `${item.vol_ratio.toFixed(2)}x`
                : "—"}
            </span>
          </div>
          <div className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
            {item.ai_chain_subsector_cn ?? item.sector_cn} · {formatCap(item.market_cap)}
            {metaExtra}
          </div>
        </div>
        <div className="text-right font-num shrink-0 space-y-1">
          {v.isCloseFallback ? (
            <ClosePriceFallback price={v.prevClosePrice} className="text-[14px] leading-none" />
          ) : (
            <div className="text-[17px] font-semibold tracking-tight leading-none">
              {formatPrice(v.displayPrice)}
              {v.hasExt && v.extSession && <ExtSessionTag session={v.extSession} />}
            </div>
          )}
          <div>
            <span
              className={`inline-block px-2 py-0.5 rounded-[var(--radius-pill)] text-[10px] font-bold tabular-nums ${pctBadgeClass(v.displayChangePct)}`}
            >
              {formatSignedPct(v.displayChangePct)}
            </span>
          </div>
          {isExt && (
            <div className="text-[10px] leading-tight whitespace-nowrap text-[var(--text-muted)]">
              昨收{" "}
              <span className="text-[var(--text-secondary)]">{formatPrice(v.prevClosePrice)}</span>{" "}
              <span className={pctTextClass(v.prevCloseChangePct)}>
                ({formatSignedPct(v.prevCloseChangePct)})
              </span>
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <SparkCell item={item} width={120} height={28} />
        <div className="flex items-center">
          <Range52Cell item={item} />
        </div>
      </div>

      <SignalQuad item={item} align="start" cols={4} />
    </div>
  );
}

/** 价格行为 + 趋势共振战术预设（点位与选股 / 我的自选共用单一真相源） */
export type PaPresetKey =
  | "all"
  | "bull_momentum"
  | "pullback_zone"
  | "choch_bull"
  | "above_poc"
  | "bear_break";

export const PA_PRESET_KEYS: PaPresetKey[] = [
  "all",
  "bull_momentum",
  "pullback_zone",
  "choch_bull",
  "above_poc",
  "bear_break",
];

export const PA_PRESETS: { key: Exclude<PaPresetKey, "all">; label: string; hint: string }[] = [
  {
    key: "bull_momentum",
    label: "强势突破",
    hint: "看涨结构 (BOS多/CHoCH多) + 站上 EMA20 + RS > +3% + ADX ≥ 20",
  },
  {
    key: "pullback_zone",
    label: "结构回踩",
    hint: "看涨结构中临近未回补看涨 OB/FVG (≤3%) 或回踩 EMA20 (0~+5% 且 RS > 0)",
  },
  {
    key: "choch_bull",
    label: "空转多反转",
    hint: "价格行为出现 CHoCH 多头结构反转信号",
  },
  {
    key: "above_poc",
    label: "站上 POC",
    hint: "现价位于 60 日筹码密集区主峰 (POC) 上方且结构偏多",
  },
  {
    key: "bear_break",
    label: "空头破位",
    hint: "价格行为出现 BOS空 或 CHoCH空 结构破坏信号",
  },
];

export interface PaPresetItem {
  pa_structure?: "bos_bull" | "choch_bull" | "bos_bear" | "choch_bear" | "ranging";
  pa_near_bull_zone?: boolean;
  pa_dist_poc_pct?: number | null;
  dist_ema20_pct?: number | null;
  rs_vs_qqq_1m?: number | null;
  adx14?: number | null;
}

export function matchesPaPreset(item: PaPresetItem, preset: PaPresetKey): boolean {
  const isBull = item.pa_structure === "bos_bull" || item.pa_structure === "choch_bull";
  const isBear = item.pa_structure === "bos_bear" || item.pa_structure === "choch_bear";
  const rs =
    item.rs_vs_qqq_1m === null || item.rs_vs_qqq_1m === undefined
      ? null
      : Number(item.rs_vs_qqq_1m);
  const e20 =
    item.dist_ema20_pct === null || item.dist_ema20_pct === undefined
      ? null
      : Number(item.dist_ema20_pct);
  const adx = item.adx14 === null || item.adx14 === undefined ? null : Number(item.adx14);

  switch (preset) {
    case "bull_momentum":
      return (
        isBull &&
        e20 !== null &&
        e20 > 0 &&
        rs !== null &&
        rs > 3 &&
        adx !== null &&
        adx >= 20
      );
    case "pullback_zone":
      return (
        isBull &&
        (item.pa_near_bull_zone === true ||
          (e20 !== null && e20 >= 0 && e20 <= 5 && rs !== null && rs > 0))
      );
    case "choch_bull":
      return item.pa_structure === "choch_bull";
    case "above_poc":
      return (
        isBull &&
        item.pa_dist_poc_pct !== null &&
        item.pa_dist_poc_pct !== undefined &&
        item.pa_dist_poc_pct <= 0
      );
    case "bear_break":
      return isBear;
    default:
      return true;
  }
}
