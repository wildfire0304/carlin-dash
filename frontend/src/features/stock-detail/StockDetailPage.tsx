import { SupplyRelationsPanel, hasAnyRelations } from "@/features/chain/SupplyRelationsPanel";
import { useSymbolSupplyRelations } from "@/features/chain/api";
import { useStockChips } from "@/features/chips/api";
import { OrderFlowPanel } from "@/features/stock-detail/OrderFlowPanel";
import { PriceActionPanel } from "@/features/stock-detail/PriceActionPanel";
import { PriceChart } from "@/features/stock-detail/PriceChart";
import { StockFinancialsTab } from "@/features/stock-detail/StockFinancialsTab";
import { type StockDetail, useStockDetail, useStockMtf } from "@/features/stock-detail/api";
import { useStockLiveStream } from "@/features/stock-detail/useStockLiveStream";
import {
  ClosePriceFallback,
  formatCap,
  pctBadgeClass,
  pctTextClass,
  signalBadgeClass,
} from "@/features/tools/cells";
import { OptionFlowCard, parseOptionFlowText } from "@/features/wire/OptionFlowCard";
import { useWireFeed } from "@/features/wire/api";
import {
  formatPrice,
  formatSignedPct,
  formatTimestampInTz,
  resolveBatchSession,
  resolveQuoteSession,
} from "@/shared/lib/format";
import { useUrlParam } from "@/shared/lib/urlState";
import { useUsMarketSession } from "@/shared/lib/useUsMarketSession";
import { usePreferencesStore } from "@/shared/stores/preferences";
import { useWatchlistStore } from "@/shared/stores/watchlist";
import { Badge, Skeleton } from "@/shared/ui";
import {
  ArrowLeft,
  Building2,
  CalendarClock,
  Check,
  ChevronRight,
  ExternalLink,
  Star,
  Target,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";

type TabKey = "overview" | "financials" | "chips" | "news";

const TABS: { key: TabKey; label: string; ready: boolean }[] = [
  { key: "overview", label: "盘面与概况", ready: true },
  { key: "financials", label: "财报与三表", ready: true },
  { key: "chips", label: "筹码与内部人", ready: true },
  { key: "news", label: "相关快讯", ready: true },
];

const KNOWN_ETFS = new Set([
  "SPY", "QQQ", "QQQM", "IWM", "DIA", "VOO", "VTI", "IVV",
  "SOXL", "SOXS", "TQQQ", "SQQQ", "SPXL", "SPXS", "UPRO", "UVXY", "VXX",
  "LABU", "LABD", "TSLL", "NVDL", "CONL", "MSTU", "MSTX", "SMH", "SOXX",
  "XLK", "XLF", "XLE", "XLV", "XLI", "XLP", "XLY", "XLU", "XLB", "XLRE", "XLC",
  "GLD", "SLV", "GDX", "USO", "UNG", "TLT", "TMF", "SHY", "IEF", "HYG", "LQD",
  "ARKK", "IBIT", "FBTC", "ETHA", "KWEB", "FXI", "YINN", "YANG", "EEM", "EWJ",
]);

function isEtfSecurity(data: StockDetail | undefined): boolean {
  if (!data) return false;
  if (KNOWN_ETFS.has(data.symbol.toUpperCase())) return true;
  const sectorBlob = `${data.sector_cn ?? ""} ${data.gics_sector_cn ?? ""} ${data.profile?.industry ?? ""}`;
  if (/etf|指数基金|杠杆|反向/i.test(sectorBlob)) return true;
  const nameBlob = data.name ?? "";
  if (
    /\b(etf|proshares|direxion|ishares|spdr|invesco qqq|vanguard .* fund|wisdomtree|ark .* etf)\b/i.test(
      nameBlob,
    )
  ) {
    return true;
  }
  return false;
}

function Metric({
  label,
  value,
  tone,
  hint,
}: {
  label: string;
  value: string;
  tone?: string;
  hint?: string;
}) {
  return (
    <div className="flex items-baseline justify-between gap-2 py-1.5">
      <span className="text-[11px] text-[var(--text-muted)] shrink-0" title={hint}>
        {label}
      </span>
      <span className={`font-num text-[12px] font-medium ${tone ?? "text-[var(--text-primary)]"}`}>
        {value}
      </span>
    </div>
  );
}

function Card({
  title,
  action,
  children,
  className = "",
}: {
  title?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`rounded-[var(--radius-card)] border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] ${className}`}
    >
      {title && (
        <div className="flex items-center justify-between gap-2 px-4 pt-3.5 pb-2">
          <h2 className="text-xs font-semibold text-[var(--text-secondary)]">{title}</h2>
          {action}
        </div>
      )}
      <div className={title ? "px-4 pb-3.5" : "p-4"}>{children}</div>
    </section>
  );
}

/** 四步体检：RS 选 → E20 跟 → ADX 滤 → RSI 调，横向带箭头 */
function QuadStrip({
  rs,
  ema20,
  distEma20,
  adx,
  adxLabel,
  rsi,
  rsiLabel,
}: {
  rs: number | null | undefined;
  ema20: number | null | undefined;
  distEma20: number | null | undefined;
  adx: number | null | undefined;
  adxLabel: string;
  rsi: number | null | undefined;
  rsiLabel: string;
}) {
  const steps = [
    {
      step: "1",
      name: "RS 相对强度",
      sub: "vs QQQ 1M",
      value: formatSignedPct(rs),
      tone: pctTextClass(rs),
    },
    {
      step: "2",
      name: "EMA20 跟随",
      sub: ema20 ? `${formatPrice(ema20)}` : "—",
      value: formatSignedPct(distEma20),
      tone: pctTextClass(distEma20),
    },
    {
      step: "3",
      name: "ADX 趋势过滤",
      sub: adxLabel,
      value: adx !== null && adx !== undefined ? adx.toFixed(1) : "—",
      tone: "text-[var(--text-primary)]",
    },
    {
      step: "4",
      name: "RSI 情绪调节",
      sub: rsiLabel,
      value: rsi !== null && rsi !== undefined ? rsi.toFixed(1) : "—",
      tone: "text-[var(--text-primary)]",
    },
  ];

  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
      {steps.map((s, i) => (
        <div key={s.step} className="relative">
          <div className="rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2.5">
            <div className="flex items-center gap-1.5 text-[10px] text-[var(--text-muted)]">
              <span className="w-3.5 h-3.5 rounded-full bg-[var(--bg-elevated)] text-[9px] font-num flex items-center justify-center border border-[var(--border-subtle)]">
                {s.step}
              </span>
              <span className="truncate">{s.name}</span>
            </div>
            <div className={`mt-1.5 font-num text-[15px] font-semibold ${s.tone}`}>{s.value}</div>
            <div className="text-[10px] text-[var(--text-muted)] font-num truncate">{s.sub}</div>
          </div>
          {i < steps.length - 1 && (
            <ChevronRight className="hidden lg:block absolute -right-[9px] top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--border-strong)] z-10" />
          )}
        </div>
      ))}
    </div>
  );
}

export function StockDetailPage() {
  const { symbol = "" } = useParams();
  const navigate = useNavigate();
  const [tab, setTab] = useUrlParam<TabKey>("tab", "overview", [
    "overview",
    "financials",
    "chips",
    "news",
  ]);
  const { symbols, toggleSymbol, plans, setPlan } = useWatchlistStore();
  const clientSession = useUsMarketSession();

  const { data, isLoading, isError, error, dataUpdatedAt } = useStockDetail(symbol);
  const session = data ? resolveBatchSession([data], clientSession) : clientSession;
  const [chartRange, setChartRange] = useUrlParam<string>("range", "3M", [
    "1m",
    "1D",
    "15m",
    "1H",
    "3M",
    "6M",
    "1Y",
  ]);
  const wsInterval =
    chartRange === "1m"
      ? "1m"
      : chartRange === "15m"
        ? "15m"
        : chartRange === "1H"
          ? "60m"
          : "5m";
  const liveStream = useStockLiveStream(symbol, wsInterval, Boolean(symbol) && session !== "closed");
  const { data: mtfData } = useStockMtf(symbol, Boolean(symbol));
  const { data: supplyRelations } = useSymbolSupplyRelations(symbol);
  const upper = symbol.toUpperCase();
  const inWatchlist = symbols.includes(upper);
  const plan = plans?.[upper] ?? {};

  const [targetBuy, setTargetBuy] = useState<string>(
    plan.targetBuy !== undefined ? String(plan.targetBuy) : "",
  );
  const [stopLoss, setStopLoss] = useState<string>(
    plan.stopLoss !== undefined ? String(plan.stopLoss) : "",
  );
  const [note, setNote] = useState<string>(plan.note ?? "");
  const [saved, setSaved] = useState(false);

  const effectivePrice = liveStream.quote?.price ?? data?.price ?? 0;
  const effectiveDistEma20 =
    data?.ema20 && data.ema20 > 0 && effectivePrice > 0
      ? ((effectivePrice - data.ema20) / data.ema20) * 100
      : data?.dist_ema20_pct;

  const distToBuyPct = useMemo(() => {
    const t = Number(targetBuy);
    if (!effectivePrice || !Number.isFinite(t) || t <= 0) return null;
    return ((t - effectivePrice) / effectivePrice) * 100;
  }, [targetBuy, effectivePrice]);

  const handleSavePlan = () => {
    setPlan(upper, {
      group: plan.group,
      targetBuy: targetBuy ? Number(targetBuy) : undefined,
      stopLoss: stopLoss ? Number(stopLoss) : undefined,
      note: note || undefined,
    });
    setSaved(true);
    window.setTimeout(() => setSaved(false), 1800);
  };

  if (isLoading) {
    return (
      <div className="space-y-3" aria-busy="true" aria-label={`正在加载 ${upper} 详情`}>
        {/* Header skeleton */}
        <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3.5 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-2">
              <Skeleton className="h-3.5 w-28" />
              <div className="flex items-center gap-2">
                <Skeleton className="h-6 w-20" />
                <Skeleton className="h-4 w-36" />
                <Skeleton className="h-5 w-16 rounded-full" />
              </div>
              <Skeleton className="h-3 w-52" />
            </div>
            <div className="flex flex-col items-end gap-2">
              <Skeleton className="h-7 w-28" />
              <Skeleton className="h-4 w-24" />
            </div>
          </div>
          <div className="flex gap-2 pt-2 border-t border-[var(--border-subtle)]">
            <Skeleton className="h-7 w-24 rounded-[var(--radius-control)]" />
            <Skeleton className="h-7 w-24 rounded-[var(--radius-control)]" />
            <Skeleton className="h-7 w-28 rounded-[var(--radius-control)]" />
            <Skeleton className="h-7 w-20 rounded-[var(--radius-control)]" />
          </div>
        </div>
        {/* 4-step quad strip skeleton */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={`qd-sk-${i.toString()}`}
              className="rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5 space-y-2"
            >
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-5 w-16" />
              <Skeleton className="h-2.5 w-14" />
            </div>
          ))}
        </div>
        {/* Main content: chart + right sidebar */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
          <div className="xl:col-span-8 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-6 w-40" />
            </div>
            <Skeleton className="h-[320px] w-full rounded-[var(--radius-control)]" />
          </div>
          <div className="xl:col-span-4 space-y-3">
            <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-2.5">
              <Skeleton className="h-4 w-24" />
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={`m-sk-${i.toString()}`} className="flex justify-between">
                  <Skeleton className="h-3.5 w-20" />
                  <Skeleton className="h-3.5 w-16" />
                </div>
              ))}
            </div>
            <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-2.5">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-16 w-full rounded-[var(--radius-control)]" />
              <Skeleton className="h-8 w-full rounded-[var(--radius-control)]" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 space-y-2">
        <h1 className="text-sm font-semibold">无法加载 {upper}</h1>
        <p className="text-xs text-[var(--text-muted)]">
          {error instanceof Error ? error.message : "该标的不在快照池中，且上游未返回行情。"}
        </p>
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="mt-1 inline-flex items-center gap-1.5 text-xs text-[var(--accent-brand)] hover:underline"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> 返回上一页
        </button>
      </div>
    );
  }

  const profile = data.profile;
  const analyst = data.analyst;
  const isEtf = isEtfSecurity(data);
  const visibleTabs = isEtf
    ? TABS.filter((t) => t.key !== "financials" && t.key !== "chips")
    : TABS;
  const activeTab: TabKey =
    isEtf && (tab === "financials" || tab === "chips") ? "overview" : tab;
  const targetSpan =
    analyst.target_high && analyst.target_low ? analyst.target_high - analyst.target_low : 0;
  const posOf = (v: number | null | undefined) =>
    targetSpan > 0 && analyst.target_low && v !== null && v !== undefined
      ? Math.max(0, Math.min(100, ((v - analyst.target_low) / targetSpan) * 100))
      : null;

  return (
    <div className="space-y-3 min-w-0">
      {/* ── Header ─────────────────────────────────────────────── */}
      <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 sm:px-4 py-3 sm:py-3.5">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 sm:gap-4">
          <div className="min-w-0 space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
              <Link to="/tools" className="hover:text-[var(--text-secondary)] transition-colors">
                点位与选股
              </Link>
              <ChevronRight className="w-3 h-3" />
              <span className="font-num text-[var(--text-secondary)]">{upper}</span>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => toggleSymbol(upper)}
                aria-label={inWatchlist ? "移出自选" : "加入自选"}
                className={`p-0.5 transition-colors ${
                  inWatchlist ? "text-amber-500" : "text-[var(--text-muted)] hover:text-amber-500"
                }`}
              >
                <Star className="w-4 h-4" fill={inWatchlist ? "currentColor" : "none"} />
              </button>
              <h1 className="font-num text-[22px] leading-none font-bold tracking-tight">
                {data.symbol}
              </h1>
              <span className="text-sm text-[var(--text-secondary)] truncate max-w-[240px]">
                {data.name}
              </span>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${signalBadgeClass(data.signal_kind)}`}
              >
                {data.signal_label}
              </span>
              {data.is_core_leader && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-[var(--accent-brand)]/15 text-[var(--accent-brand)]">
                  核心龙头
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 flex-wrap text-[11px] text-[var(--text-muted)]">
              <span className="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)]">
                {data.ai_chain_subsector_cn ?? data.sector_cn}
              </span>
              {data.ai_chain_stage_cn && <span>{data.ai_chain_stage_cn}</span>}
              <span className="font-num">
                {formatCap(data.market_cap)} · 截至 {data.as_of_date}
              </span>
            </div>
          </div>

          <div className="flex items-end justify-between sm:justify-end gap-4 sm:gap-6 w-full sm:w-auto pt-1 sm:pt-0 border-t sm:border-t-0 border-[var(--border-subtle)]/60">
            <div className="text-left sm:text-right">
              {(() => {
                const q = resolveQuoteSession(data, session);
                let liveDisplayPrice = q.displayPrice;
                let liveDisplayChangePct = q.displayChangePct;
                let liveIsCloseFallback = q.isCloseFallback;
                if (liveStream.quote) {
                  if (q.isRegular && liveStream.quote.price > 0) {
                    liveDisplayPrice = liveStream.quote.price;
                    if (liveStream.quote.change_pct !== null) {
                      liveDisplayChangePct = liveStream.quote.change_pct;
                    }
                    liveIsCloseFallback = false;
                  } else if (q.session === "pre" && liveStream.quote.pre_price) {
                    liveDisplayPrice = liveStream.quote.pre_price;
                    const basePrev = liveStream.quote.prev_close ?? q.prevClosePrice;
                    if (basePrev && basePrev > 0) {
                      liveDisplayChangePct = ((liveDisplayPrice - basePrev) / basePrev) * 100;
                    }
                    liveIsCloseFallback = false;
                  } else if (q.session === "post" && liveStream.quote.post_price) {
                    liveDisplayPrice = liveStream.quote.post_price;
                    const baseClose = liveStream.quote.price || q.prevClosePrice;
                    if (baseClose && baseClose > 0) {
                      liveDisplayChangePct = ((liveDisplayPrice - baseClose) / baseClose) * 100;
                    }
                    liveIsCloseFallback = false;
                  } else if (q.session === "overnight" && liveStream.quote.overnight_price) {
                    liveDisplayPrice = liveStream.quote.overnight_price;
                    const baseClose = liveStream.quote.price || q.prevClosePrice;
                    if (baseClose && baseClose > 0) {
                      liveDisplayChangePct = ((liveDisplayPrice - baseClose) / baseClose) * 100;
                    }
                    liveIsCloseFallback = false;
                  }
                }
                return (
                  <>
                    {liveIsCloseFallback ? (
                      <>
                        <ClosePriceFallback price={q.prevClosePrice} className="text-[22px]" />
                        <div className="mt-1.5 flex items-center justify-end gap-1.5">
                          <span className="text-[11px] font-num text-[var(--text-muted)]">
                            — {q.extLabel ?? "盘后"}暂无成交
                          </span>
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="font-num text-[22px] sm:text-[26px] leading-none font-bold">
                          {formatPrice(liveDisplayPrice)}
                          {q.hasExt && q.extSession && (
                            <span className="ml-1 align-middle text-[11px] font-normal text-[var(--text-muted)]">
                              {q.extLabel}
                            </span>
                          )}
                        </div>
                        <div className="mt-1.5 flex items-center justify-start sm:justify-end gap-1.5">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[11px] font-num font-medium ${pctBadgeClass(liveDisplayChangePct)}`}
                          >
                            {formatSignedPct(liveDisplayChangePct)}
                          </span>
                          <span className="text-[10px] text-[var(--text-muted)]">
                            {q.isRegular ? "今日" : q.session === "closed" ? "收盘" : (q.extLabel ?? "盘后")}
                          </span>
                        </div>
                      </>
                    )}
                    {!q.isRegular && q.session !== "closed" && (
                      <div className="mt-1 text-[10px] font-num text-[var(--text-muted)]">
                        昨收 {formatPrice(q.prevClosePrice)}{" "}
                        <span className={pctTextClass(q.prevCloseChangePct)}>
                          ({formatSignedPct(q.prevCloseChangePct)})
                        </span>
                      </div>
                    )}
                  </>
                );
              })()}
            </div>
            <div className="w-[132px] sm:w-[150px] shrink-0 space-y-1.5">
              <div className="flex items-baseline justify-between text-[10px] font-num text-[var(--text-muted)]">
                <span>52W 分位</span>
                <span className="text-[var(--text-primary)]">
                  {data.range_52w_pos_pct.toFixed(0)}%
                </span>
              </div>
              <div className="relative h-1.5 w-full rounded-full bg-[var(--border-strong)]">
                <div
                  className="absolute inset-y-0 left-0 rounded-full bg-[var(--accent-brand)]/25"
                  style={{ width: `${Math.max(2, Math.min(100, data.range_52w_pos_pct))}%` }}
                />
                <div
                  className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full bg-[var(--accent-brand)] ring-2 ring-[var(--bg-surface)]"
                  style={{ left: `${Math.max(2, Math.min(100, data.range_52w_pos_pct))}%` }}
                />
              </div>
              <div className="flex items-baseline justify-between text-[10px] font-num text-[var(--text-muted)]">
                <span>{formatPrice(data.low_52w)}</span>
                <span className={pctTextClass(data.drawdown_52w_pct)}>
                  {formatSignedPct(data.drawdown_52w_pct)}
                </span>
                <span>{formatPrice(data.high_52w)}</span>
              </div>
            </div>
          </div>
        </div>

        {/* ── All-Session Relay Strip (strictly ordered by real timeline) ── */}
        {liveStream.quote &&
          (liveStream.quote.overnight || liveStream.quote.pre_market || liveStream.quote.after_market) && (() => {
            const lq = liveStream.quote;
            const prevClose = lq.prev_close ?? data.price;
            const regPrice = lq.price;
            const calcPct = (p: number, base: number | null | undefined) =>
              base && base > 0 ? ((p - base) / base) * 100 : null;
            const fmtVol = (v: number | null | undefined) => {
              if (!v || v <= 0) return "";
              if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
              if (v >= 1e3) return `${(v / 1e3).toFixed(0)}K`;
              return String(Math.round(v));
            };
            const isPriorPost = session === "pre" || session === "regular";
            const pills: {
              key: string;
              label: string;
              active: boolean;
              price: number;
              pct: number | null;
              vol: string;
              sortTs: number;
              hiLo?: string;
            }[] = [];
            if (lq.after_market) {
              pills.push({
                key: "post",
                label: isPriorPost ? "昨盘后" : "盘后",
                active: session === "post",
                price: lq.after_market.price,
                pct: calcPct(lq.after_market.price, isPriorPost ? prevClose : regPrice),
                vol: fmtVol(lq.after_market.volume),
                sortTs: lq.after_market.data_time_ms ?? (isPriorPost ? 1 : 4),
                hiLo:
                  lq.after_market.high && lq.after_market.low
                    ? `高 ${formatPrice(lq.after_market.high)} / 低 ${formatPrice(lq.after_market.low)}`
                    : undefined,
              });
            }
            if (lq.overnight) {
              const isNewOvernight = session === "overnight";
              pills.push({
                key: "overnight",
                label: "夜盘",
                active: isNewOvernight,
                price: lq.overnight.price,
                pct: calcPct(lq.overnight.price, isNewOvernight ? regPrice : prevClose),
                vol: fmtVol(lq.overnight.volume),
                sortTs: lq.overnight.data_time_ms ?? (isNewOvernight ? 5 : 2),
                hiLo:
                  lq.overnight.high && lq.overnight.low
                    ? `高 ${formatPrice(lq.overnight.high)} / 低 ${formatPrice(lq.overnight.low)}`
                    : undefined,
              });
            }
            if (lq.pre_market) {
              pills.push({
                key: "pre",
                label: "盘前",
                active: session === "pre",
                price: lq.pre_market.price,
                pct: calcPct(lq.pre_market.price, prevClose),
                vol: fmtVol(lq.pre_market.volume),
                sortTs: lq.pre_market.data_time_ms ?? 3,
                hiLo:
                  lq.pre_market.high && lq.pre_market.low
                    ? `高 ${formatPrice(lq.pre_market.high)} / 低 ${formatPrice(lq.pre_market.low)}`
                    : undefined,
              });
            }
            pills.push({
              key: "regular",
              label: "正盘",
              active: session === "regular",
              price: regPrice,
              pct: lq.change_pct ?? calcPct(regPrice, prevClose),
              vol: fmtVol(lq.volume),
              sortTs: lq.ts || 4,
              hiLo:
                lq.high && lq.low
                  ? `高 ${formatPrice(lq.high)} / 低 ${formatPrice(lq.low)}`
                  : undefined,
            });
            pills.sort((a, b) => a.sortTs - b.sortTs);
            return (
              <div className="mt-3 pt-2.5 border-t border-[var(--border-subtle)] flex items-center gap-1.5 sm:gap-2 overflow-x-auto flex-nowrap sm:flex-wrap pb-0.5">
                <span className="text-[10px] font-medium text-[var(--text-muted)] shrink-0">
                  全时段
                </span>
                {pills.map((p) => (
                  <div
                    key={p.key}
                    title={p.hiLo ? `${p.label} ${p.hiLo}` : p.label}
                    className={`shrink-0 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[var(--radius-pill)] border text-[11px] font-num ${
                      p.active
                        ? "bg-[var(--bg-elevated)] border-[var(--accent-brand-border)] text-[var(--text-primary)]"
                        : "bg-[var(--bg-elevated)]/50 border-[var(--border-subtle)] text-[var(--text-secondary)]"
                    }`}
                  >
                    {p.active && (
                      <span
                        className={`w-1.5 h-1.5 rounded-full animate-pulse ${
                          p.key === "regular" ? "bg-[var(--status-ok)]" : "bg-[var(--accent-warn)]"
                        }`}
                      />
                    )}
                    <span className="text-[10px] text-[var(--text-muted)]">{p.label}</span>
                    <span className="font-semibold text-[var(--text-primary)]">
                      {formatPrice(p.price)}
                    </span>
                    {p.pct !== null && (
                      <span className={`text-[10px] ${pctTextClass(p.pct)}`}>
                        {formatSignedPct(p.pct)}
                      </span>
                    )}
                    {p.vol && (
                      <span className="text-[10px] text-[var(--text-muted)] hidden sm:inline">
                        · {p.vol}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            );
          })()}
      </div>

      {/* ── Tabs ───────────────────────────────────────────────── */}
      <div className="flex items-center gap-1 border-b border-[var(--border-subtle)] overflow-x-auto">
        {visibleTabs.map((t) => {
          const active = activeTab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => t.ready && setTab(t.key)}
              disabled={!t.ready}
              title={t.ready ? undefined : "数据源尚未接入（P1-12c / P3-02）"}
              className={`relative shrink-0 whitespace-nowrap px-3 py-2 text-[13px] transition-colors ${
                active
                  ? "text-[var(--text-primary)] font-medium"
                  : t.ready
                    ? "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                    : "text-[var(--text-muted)]/50 cursor-not-allowed"
              }`}
            >
              {t.label}
              {!t.ready && (
                <span className="ml-1.5 text-[9px] px-1 py-0.5 rounded bg-[var(--bg-elevated)] text-[var(--text-muted)]">
                  待接入
                </span>
              )}
              {active && (
                <span className="absolute inset-x-2 -bottom-px h-[2px] rounded-full bg-[var(--accent-brand)]" />
              )}
            </button>
          );
        })}
      </div>

      {/* ── Tab 1 ──────────────────────────────────────────────── */}
      {activeTab === "overview" && (
        <>
          <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_330px] gap-3 items-start">
            <div className="space-y-3 min-w-0">
              <Card
                title="K 线与均线结构"
                action={
                  <div className="flex items-center gap-2 text-[10px] font-num text-[var(--text-muted)]">
                    {liveStream.quote?.volume ? (
                      <span>
                        今日量 {(liveStream.quote.volume / 1e6).toFixed(2)}M
                      </span>
                    ) : null}
                    {liveStream.connected ? (
                      <span className="inline-flex items-center gap-1 text-[var(--status-ok)] font-medium">
                        <span className="w-1.5 h-1.5 rounded-full bg-[var(--status-ok)] animate-pulse" />
                        Moomoo WS 实时
                      </span>
                    ) : (
                      <span>
                        {data.bars.length} 根日线 ·{" "}
                        {data.bars_source === "cache" ? "本地缓存" : "上游实时"}
                      </span>
                    )}
                  </div>
                }
              >
                {/* MTF Multi-Timeframe Resonance Bar */}
                {mtfData && mtfData.items.length > 0 && (
                  <div className="mb-2.5 pb-2 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 overflow-x-auto flex-nowrap sm:flex-wrap">
                    <div className="flex items-center gap-1.5 flex-nowrap sm:flex-wrap shrink-0">
                      <span className="text-[10px] font-medium text-[var(--text-muted)] shrink-0">
                        多周期共振
                      </span>
                      {mtfData.items.map((item) => {
                        const targetRange =
                          item.tf === "1D" ? "3M" : item.tf === "5m" ? "1D" : item.tf;
                        const isSelected =
                          (item.tf === "1D" &&
                            (chartRange === "3M" || chartRange === "6M" || chartRange === "1Y")) ||
                          (item.tf === "5m" && chartRange === "1D") ||
                          chartRange === item.tf;
                        const dotCls =
                          item.bias === "bull"
                            ? "bg-[var(--up)]"
                            : item.bias === "bear"
                              ? "bg-[var(--down)]"
                              : "bg-[var(--accent-warn)]";
                        return (
                          <button
                            key={item.tf}
                            type="button"
                            onClick={() => setChartRange(targetRange)}
                            title={`点击切换到 ${item.tf} 周期 · 距 EMA20 ${formatSignedPct(item.dist_ema20_pct)}`}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[var(--radius-pill)] border text-[10px] font-num transition-colors cursor-pointer ${
                              isSelected
                                ? "bg-[var(--bg-elevated)] border-[var(--accent-brand-border)] text-[var(--text-primary)]"
                                : "bg-[var(--bg-elevated)]/40 border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
                            }`}
                          >
                            <span className={`w-1.5 h-1.5 rounded-full ${dotCls}`} />
                            <span className="font-semibold">{item.tf}</span>
                            <span>{item.label}</span>
                            {item.dist_ema20_pct !== null && (
                              <span className={pctTextClass(item.dist_ema20_pct)}>
                                {formatSignedPct(item.dist_ema20_pct)}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                    <span
                      className={`shrink-0 px-2 py-0.5 rounded-[var(--radius-pill)] text-[10px] font-medium ${
                        mtfData.alignment === "bull"
                          ? "bg-[var(--up)]/15 text-[var(--up)]"
                          : mtfData.alignment === "bear"
                            ? "bg-[var(--down)]/15 text-[var(--down)]"
                            : "bg-[var(--bg-elevated)] text-[var(--text-muted)]"
                      }`}
                    >
                      {mtfData.summary}
                    </span>
                  </div>
                )}

                <PriceChart
                  symbol={data.symbol}
                  bars={data.bars}
                  barsPending={data.bars_pending}
                  livePrice={effectivePrice}
                  liveQuote={liveStream.quote}
                  wsConnected={liveStream.connected}
                  wsBars={liveStream.bars}
                  wsUpdatedAt={liveStream.lastMessageAt}
                  detailUpdatedAt={dataUpdatedAt}
                  targetBuy={plan.targetBuy}
                  stopLoss={plan.stopLoss}
                  priceAction={data.price_action}
                  height={330}
                />
              </Card>

              <Card title="四步体检：RS 选 → E20 跟 → ADX 滤 → RSI 调">
                <QuadStrip
                  rs={data.rs_vs_qqq_1m}
                  ema20={data.ema20}
                  distEma20={effectiveDistEma20}
                  adx={data.adx14}
                  adxLabel={data.adx14_label}
                  rsi={data.rsi14}
                  rsiLabel={data.rsi14_label}
                />
              </Card>

              <Card title="价格行为与股性画像">
                <PriceActionPanel priceAction={data.price_action} currentPrice={effectivePrice} />
              </Card>

              {!isEtf && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <Card title="估值">
                  <div className="divide-y divide-[var(--border-subtle)]">
                    <Metric
                      label="Fwd PE"
                      value={profile.forward_pe ? `${profile.forward_pe}x` : "—"}
                    />
                    <Metric
                      label="TTM PE"
                      value={profile.trailing_pe ? `${profile.trailing_pe}x` : "—"}
                    />
                    <Metric
                      label="PS (TTM)"
                      value={profile.price_to_sales ? `${profile.price_to_sales}x` : "—"}
                    />
                    <Metric
                      label="EPS (TTM)"
                      value={profile.trailing_eps ? `${profile.trailing_eps}` : "—"}
                    />
                    <Metric
                      label="一致目标价"
                      value={analyst.target_mean ? `${formatPrice(analyst.target_mean)}` : "—"}
                      tone={pctTextClass(analyst.upside_pct)}
                      hint="分析师目标价均值"
                    />
                  </div>
                </Card>

                <Card title="盈利与成长">
                  <div className="divide-y divide-[var(--border-subtle)]">
                    <Metric
                      label="营收增速 YoY"
                      value={formatSignedPct(profile.revenue_growth_pct)}
                      tone={pctTextClass(profile.revenue_growth_pct)}
                    />
                    <Metric
                      label="利润增速 YoY"
                      value={formatSignedPct(profile.earnings_growth_pct)}
                      tone={pctTextClass(profile.earnings_growth_pct)}
                    />
                    <Metric
                      label="净利率"
                      value={formatSignedPct(profile.profit_margin_pct)}
                      tone="text-[var(--text-primary)]"
                    />
                    <Metric
                      label="ROE"
                      value={formatSignedPct(profile.roe_pct)}
                      tone="text-[var(--text-primary)]"
                    />
                    <Metric
                      label="负债权益比"
                      value={profile.debt_to_equity ? profile.debt_to_equity.toFixed(1) : "—"}
                    />
                  </div>
                </Card>

                <Card title="交易与筹码">
                  <div className="divide-y divide-[var(--border-subtle)]">
                    <Metric label="Beta" value={profile.beta ? profile.beta.toFixed(2) : "—"} />
                    <Metric
                      label="股息率"
                      value={profile.dividend_yield_pct ? `${profile.dividend_yield_pct}%` : "—"}
                    />
                    <Metric
                      label="短仓占流通"
                      value={profile.short_pct_float ? `${profile.short_pct_float}%` : "—"}
                    />
                    <Metric
                      label="回补天数"
                      value={profile.short_ratio ? profile.short_ratio.toFixed(1) : "—"}
                    />
                    <Metric
                      label="均量 (3M)"
                      value={profile.avg_volume ? `${(profile.avg_volume / 1e6).toFixed(1)}M` : "—"}
                    />
                  </div>
                </Card>
              </div>
              )}

              {hasAnyRelations(supplyRelations) && (
                <Card title="产业关联与竞品">
                  <SupplyRelationsPanel relations={supplyRelations} compact />
                </Card>
              )}
            </div>

            {/* ── Right rail ───────────────────────────────────────── */}
            <div className="space-y-3">
              {(liveStream.connected || liveStream.orderbook || liveStream.trades.length > 0) && (
                <Card
                  title="实时盘口与逐笔大单"
                  action={
                    <span className="inline-flex items-center gap-1 text-[10px] font-num text-[var(--status-ok)]">
                      <span className="w-1.5 h-1.5 rounded-full bg-[var(--status-ok)] animate-pulse" />
                      LV2
                    </span>
                  }
                >
                  <OrderFlowPanel
                    orderbook={liveStream.orderbook}
                    trades={liveStream.trades}
                    wsConnected={liveStream.connected}
                  />
                </Card>
              )}

              <Card
                title="个人交易计划"
                action={
                  <button
                    type="button"
                    onClick={() => {
                      setTargetBuy("");
                      setStopLoss("");
                      setNote("");
                      setPlan(upper, { group: plan.group });
                    }}
                    className="text-[10px] text-[var(--text-muted)] hover:text-rose-400"
                  >
                    清空
                  </button>
                }
              >
                <div className="space-y-2.5">
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="text-[10px] text-[var(--text-muted)]">目标买点</span>
                      <input
                        type="number"
                        step="0.01"
                        value={targetBuy}
                        onChange={(e) => setTargetBuy(e.target.value)}
                        placeholder="如 115.00"
                        className="w-full h-8 px-2 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] font-num text-xs focus:outline-none focus:border-[var(--accent-brand)]"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10px] text-[var(--text-muted)]">止损位</span>
                      <input
                        type="number"
                        step="0.01"
                        value={stopLoss}
                        onChange={(e) => setStopLoss(e.target.value)}
                        placeholder="如 98.00"
                        className="w-full h-8 px-2 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] font-num text-xs focus:outline-none focus:border-[var(--accent-brand)]"
                      />
                    </label>
                  </div>
                  {distToBuyPct !== null && (
                    <div className="text-[10px] font-num text-[var(--text-muted)]">
                      {distToBuyPct >= 0 ? (
                        <span>距目标买点还差 +{distToBuyPct.toFixed(1)}%</span>
                      ) : (
                        <span className="text-[var(--accent-brand)] font-medium">
                          已跌破目标买点 {Math.abs(distToBuyPct).toFixed(1)}%
                        </span>
                      )}
                    </div>
                  )}
                  <label className="block space-y-1">
                    <span className="text-[10px] text-[var(--text-muted)]">投研逻辑 / 备注</span>
                    <textarea
                      rows={3}
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="建仓逻辑、催化剂、止盈纪律…"
                      className="w-full p-2 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-xs focus:outline-none focus:border-[var(--accent-brand)] resize-none"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={handleSavePlan}
                    className="w-full h-8 rounded-[var(--radius-control)] border-[1.5px] border-[var(--border-frame)] bg-[var(--accent-brand)] hover:opacity-90 text-[var(--accent-brand-ink)] text-xs font-bold shadow-[var(--shadow-control)] inline-flex items-center justify-center gap-1.5 transition-opacity"
                  >
                    {saved ? (
                      <>
                        <Check className="w-3.5 h-3.5" /> 已保存
                      </>
                    ) : (
                      "保存交易计划"
                    )}
                  </button>
                  <p className="text-[10px] text-[var(--text-muted)] leading-relaxed">
                    与「我的自选」共享同一份本地存储，计划线会画在 K 线上。
                  </p>
                </div>
              </Card>

              <Card title="华尔街一致预期">
                <div className="space-y-2.5">
                  <div className="flex items-baseline justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
                      <Target className="w-3.5 h-3.5 text-[var(--accent-brand)]" />
                      {analyst.recommendation_cn === "无覆盖" &&
                      (analyst.target_mean || targetSpan > 0)
                        ? "目标价覆盖"
                        : analyst.recommendation_cn}
                    </span>
                    <span className="text-[10px] font-num text-[var(--text-muted)]">
                      {analyst.num_analysts ? `${analyst.num_analysts} 位分析师` : "—"}
                    </span>
                  </div>

                  {targetSpan > 0 ? (
                    <div className="space-y-1.5">
                      <div className="relative h-1.5 rounded-full bg-[var(--border-strong)]">
                        {posOf(analyst.target_median) !== null && (
                          <div
                            className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2 h-2 rounded-full bg-[var(--text-secondary)]"
                            style={{ left: `${posOf(analyst.target_median)}%` }}
                            title={`中位 ${formatPrice(analyst.target_median ?? 0)}`}
                          />
                        )}
                        {posOf(effectivePrice) !== null && (
                          <div
                            className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full bg-[var(--accent-brand)] ring-2 ring-[var(--bg-surface)]"
                            style={{ left: `${posOf(effectivePrice)}%` }}
                            title={`现价 ${formatPrice(effectivePrice)}`}
                          />
                        )}
                      </div>
                      {effectivePrice < (analyst.target_low ?? 0) && (
                        <div className="text-[10px] text-[var(--accent-brand)]">
                          现价已低于最低目标价，蓝点为现价（超出区间左端）
                        </div>
                      )}
                      <div className="flex justify-between text-[10px] font-num text-[var(--text-muted)]">
                        <span>低 {formatPrice(analyst.target_low ?? 0)}</span>
                        <span className="text-[var(--text-secondary)]">
                          均 {formatPrice(analyst.target_mean ?? 0)}
                        </span>
                        <span>高 {formatPrice(analyst.target_high ?? 0)}</span>
                      </div>
                    </div>
                  ) : analyst.target_mean ? (
                    <div className="flex items-baseline justify-between text-[11px]">
                      <span className="text-[var(--text-muted)]">一致目标均价</span>
                      <span className="font-num font-medium text-[var(--text-primary)]">
                        {formatPrice(analyst.target_mean)}
                      </span>
                    </div>
                  ) : (
                    <p className="text-[11px] text-[var(--text-muted)]">暂无分析师目标价覆盖。</p>
                  )}

                  {analyst.upside_pct !== null && analyst.upside_pct !== undefined && (
                    <div className="flex items-baseline justify-between text-[11px]">
                      <span className="text-[var(--text-muted)]">相对一致目标</span>
                      <span className={`font-num font-medium ${pctTextClass(analyst.upside_pct)}`}>
                        {formatSignedPct(analyst.upside_pct)}
                      </span>
                    </div>
                  )}
                  <div className="pt-2 border-t border-[var(--border-subtle)] text-[10px] text-[var(--text-muted)] leading-relaxed">
                    评级分布直方图需接入评级明细源，当前仅展示一致评级与目标价区间。
                  </div>
                </div>
              </Card>

              <Card title="事件与静默期">
                <div className="space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-[var(--text-muted)] inline-flex items-center gap-1.5">
                      <CalendarClock className="w-3.5 h-3.5" /> 下次财报
                    </span>
                    <span className="font-num font-medium">
                      {data.next_earnings_date ?? "暂未公布"}
                      {data.days_to_earnings !== null && data.days_to_earnings !== undefined && (
                        <span className="ml-1 text-[10px] text-[var(--text-muted)]">
                          {data.days_to_earnings} 天
                        </span>
                      )}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[var(--text-muted)]">内部人窗口</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                        data.insider_window === "blackout"
                          ? "bg-rose-500/12 text-rose-500"
                          : data.insider_window === "approaching"
                            ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                            : "bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
                      }`}
                    >
                      {data.insider_window_cn}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[var(--text-muted)]">价格结构</span>
                    <span className="text-[11px] text-[var(--text-secondary)]">
                      {data.price_action?.structure_cn ?? data.signal_label}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[var(--text-muted)]">量能比 (5D/20D)</span>
                    <span className="font-num text-[11px]">
                      {data.vol_ratio !== null && data.vol_ratio !== undefined
                        ? `${data.vol_ratio.toFixed(2)}x`
                        : "—"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[var(--text-muted)]">区间收益 W/M/3M</span>
                    <span className="font-num text-[11px] flex items-center gap-1.5">
                      <span className={pctTextClass(data.ret_1w_pct)}>
                        {formatSignedPct(data.ret_1w_pct)}
                      </span>
                      <span className={pctTextClass(data.ret_1m_pct)}>
                        {formatSignedPct(data.ret_1m_pct)}
                      </span>
                      <span className={pctTextClass(data.ret_3m_pct)}>
                        {formatSignedPct(data.ret_3m_pct)}
                      </span>
                    </span>
                  </div>
                </div>
              </Card>

              <Card title="业务定位">
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                    <Building2 className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                    {profile.sector ?? "—"}
                    {profile.industry && (
                      <>
                        <span className="text-[var(--text-muted)]">·</span>
                        <span>{profile.industry}</span>
                      </>
                    )}
                  </div>
                  {profile.summary ? (
                    <details className="group">
                      <summary className="text-[11px] text-[var(--text-muted)] cursor-pointer hover:text-[var(--text-secondary)]">
                        公司简介（英文原文，点击展开）
                      </summary>
                      <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                        {profile.summary}
                      </p>
                    </details>
                  ) : (
                    <p className="text-[11px] text-[var(--text-muted)]">上游未提供公司简介。</p>
                  )}
                  <div className="pt-1 flex items-center gap-3 text-[10px]">
                    <a
                      href={`https://finance.yahoo.com/quote/${encodeURIComponent(upper)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[var(--accent-brand)] hover:underline"
                    >
                      Yahoo Finance <ExternalLink className="w-3 h-3" />
                    </a>
                    <a
                      href={`https://www.sec.gov/edgar/browse/?CIK=${encodeURIComponent(upper)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[var(--accent-brand)] hover:underline"
                    >
                      SEC EDGAR <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>
              </Card>
            </div>
          </div>

          {/* Full-width comparison table so the wide right rail gap is used well */}
          <div className="space-y-3">
            <Card
              title={`同赛道对比 · ${data.ai_chain_subsector_cn ?? data.sector_cn}`}
              action={<span className="text-[10px] text-[var(--text-muted)]">按市值取前 8 名</span>}
            >
              {data.peers.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)] py-2">
                  该标的属于指数或暂无同赛道成分股。
                </p>
              ) : (
                <div className="overflow-x-auto -mx-1">
                  <table className="w-full text-xs table-fixed">
                    <thead>
                      <tr className="text-[10px] text-[var(--text-muted)] border-b border-[var(--border-subtle)]">
                        <th className="text-left font-medium pb-1.5 px-1 w-[24%]">标的</th>
                        <th className="text-right font-medium pb-1.5 px-1 w-[12%]">现价</th>
                        <th className="text-right font-medium pb-1.5 px-1 w-[11%]">今日</th>
                        <th className="text-right font-medium pb-1.5 px-1 w-[11%]">1 月</th>
                        <th className="text-right font-medium pb-1.5 px-1 w-[13%]">距 EMA20</th>
                        <th className="text-right font-medium pb-1.5 px-1 w-[14%]">距 52W 高</th>
                        <th className="text-right font-medium pb-1.5 px-1 w-[15%]">市值</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.peers.map((p) => (
                        <tr
                          key={p.symbol}
                          tabIndex={0}
                          onClick={() => navigate(`/stock/${p.symbol}`)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") navigate(`/stock/${p.symbol}`);
                          }}
                          className="border-b border-[var(--border-subtle)]/60 last:border-0 hover:bg-[var(--bg-hover)] cursor-pointer transition-colors focus:outline-none focus:bg-[var(--bg-hover)]"
                        >
                          <td className="py-1.5 px-1">
                            <div className="flex items-baseline gap-1.5 min-w-0">
                              <span className="font-num font-medium text-[var(--text-primary)] shrink-0">
                                {p.symbol}
                              </span>
                              <span className="text-[10px] text-[var(--text-muted)] truncate min-w-0 block">
                                {p.name}
                              </span>
                            </div>
                          </td>
                          <td className="py-1.5 px-1 text-right font-num">
                            {formatPrice(p.price)}
                          </td>
                          <td
                            className={`py-1.5 px-1 text-right font-num ${pctTextClass(p.change_pct)}`}
                          >
                            {formatSignedPct(p.change_pct)}
                          </td>
                          <td
                            className={`py-1.5 px-1 text-right font-num ${pctTextClass(p.ret_1m_pct)}`}
                          >
                            {formatSignedPct(p.ret_1m_pct)}
                          </td>
                          <td
                            className={`py-1.5 px-1 text-right font-num ${pctTextClass(p.dist_ema20_pct)}`}
                          >
                            {formatSignedPct(p.dist_ema20_pct)}
                          </td>
                          <td
                            className={`py-1.5 px-1 text-right font-num ${pctTextClass(p.drawdown_52w_pct)}`}
                          >
                            {formatSignedPct(p.drawdown_52w_pct)}
                          </td>
                          <td className="py-1.5 px-1 text-right font-num text-[var(--text-secondary)]">
                            {formatCap(p.market_cap)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </div>
        </>
      )}

      {/* ── Tab 2: 财报与三表 ────────────────────────────────── */}
      {activeTab === "financials" && <StockFinancialsTab symbol={data.symbol} />}

      {/* ── Tab 3: 筹码与内部人 ────────────────────────────────── */}
      {activeTab === "chips" && <StockChipsTab symbol={data.symbol} />}

      {/* ── Tab 4: 相关快讯 ────────────────────────────────────── */}
      {activeTab === "news" && <StockNewsTab symbol={data.symbol} />}
    </div>
  );
}

function splitHeadlineAndBody(text: string): { headline: string; body: string } {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length <= 1) {
    return { headline: lines[0] ?? text, body: "" };
  }
  return { headline: lines[0] ?? "", body: lines.slice(1).join("\n") };
}

function StockNewsTab({ symbol }: { symbol: string }) {
  const timezone = usePreferencesStore((s) => s.timezone);
  const { data, isLoading } = useWireFeed(symbol, { limit: 50 });
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  if (isLoading) {
    return (
      <div className="space-y-3" aria-busy="true">
        <div className="flex items-center justify-between">
          <Skeleton className="h-4 w-48" />
          <Skeleton className="h-4 w-28" />
        </div>
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={`sn-sk-${i.toString()}`}
            className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-2.5"
          >
            <div className="flex items-center gap-2">
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="h-4 w-14" />
              <Skeleton className="h-4 w-10" />
            </div>
            <Skeleton className="h-4 w-11/12" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        ))}
      </div>
    );
  }

  const items = data?.items ?? [];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="text-xs text-[var(--text-muted)]">
          共 {items.length} 条涉及 {symbol} 的去噪快讯与 SEC 8-K 公告
        </div>
        <Link
          to={`/wire?symbol=${encodeURIComponent(symbol)}`}
          className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent-brand)] hover:underline"
        >
          在实时快讯中查看全部
          <ChevronRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      {items.length === 0 ? (
        <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-8 text-center text-xs text-[var(--text-muted)]">
          暂无 {symbol} 相关快讯，可前往「实时快讯与告警」页面点击立即同步。
        </div>
      ) : (
        <div className="space-y-2.5">
          {items.map((item) => {
            const optionFlow = parseOptionFlowText(item.text);
            const isSec = item.source === "sec_8k";
            const { headline, body } = splitHeadlineAndBody(item.text);
            const isLong = body.length > 130 || body.split("\n").length > 3;
            const expanded = expandedIds.has(item.external_id);

            return (
              <article
                key={item.external_id}
                className="rounded-[var(--radius-card)] border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] p-3.5 transition-colors hover:border-[var(--border-strong)]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-num text-[11px] text-[var(--text-muted)]">
                      {formatTimestampInTz(item.published_at, timezone)}
                    </span>
                    <Badge tone={isSec ? "brand" : "neutral"}>
                      {optionFlow
                        ? "期权异动"
                        : isSec
                          ? "SEC 8-K"
                          : item.source === "yfinance"
                            ? "个股资讯"
                            : "市场快讯"}
                    </Badge>
                    {optionFlow?.side && <Badge tone="neutral">{optionFlow.side}</Badge>}
                    {item.sentiment === "bullish" && <Badge tone="up">偏多</Badge>}
                    {item.sentiment === "bearish" && <Badge tone="down">偏空</Badge>}
                  </div>
                  {item.url && item.source !== "bubbleseek" && (
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--accent-brand)]"
                    >
                      原文
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>

                {optionFlow ? (
                  <OptionFlowCard flow={optionFlow} />
                ) : (
                  <div className="mt-2 space-y-1">
                    <div
                      className={`text-sm leading-snug text-[var(--text-primary)] ${
                        body ? "font-semibold" : ""
                      }`}
                    >
                      {headline}
                    </div>
                    {body && (
                      <div>
                        <p
                          className={`whitespace-pre-line text-xs leading-relaxed text-[var(--text-muted)] ${
                            isLong && !expanded ? "line-clamp-3" : ""
                          }`}
                        >
                          {body}
                        </p>
                        {isLong && (
                          <button
                            type="button"
                            onClick={() => toggleExpand(item.external_id)}
                            className="mt-1 inline-flex items-center gap-0.5 text-[11px] font-medium text-[var(--accent-brand)] hover:underline cursor-pointer"
                          >
                            {expanded ? "收起" : "展开全文"}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

function StockChipsTab({ symbol }: { symbol: string }) {
  const { data, isLoading } = useStockChips(symbol);

  if (isLoading) {
    return (
      <div className="space-y-3" aria-busy="true">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {Array.from({ length: 2 }).map((_, idx) => (
            <div
              key={`sc-card-sk-${idx.toString()}`}
              className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-2.5"
            >
              <Skeleton className="h-4 w-24" />
              {Array.from({ length: 4 }).map((__, r) => (
                <div key={`sc-row-${r.toString()}`} className="flex justify-between py-1">
                  <Skeleton className="h-3.5 w-24" />
                  <Skeleton className="h-3.5 w-16" />
                </div>
              ))}
            </div>
          ))}
        </div>
        <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-2.5">
          <Skeleton className="h-4 w-32" />
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={`sc-tr-${i.toString()}`} className="h-9 w-full" />
          ))}
        </div>
      </div>
    );
  }

  const si = data?.short_interest;
  const own = data?.ownership;
  const trades = data?.insider_trades ?? [];

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <Card title="做空数据">
          {si ? (
            <div className="divide-y divide-[var(--border-subtle)]">
              <Metric
                label="做空占流通股"
                value={
                  si.short_pct_float !== null && si.short_pct_float !== undefined
                    ? `${si.short_pct_float.toFixed(2)}%`
                    : "—"
                }
              />
              <Metric
                label="回补天数"
                value={
                  si.short_ratio !== null && si.short_ratio !== undefined
                    ? `${si.short_ratio.toFixed(1)} 天`
                    : "—"
                }
              />
              <Metric
                label="较上月变化"
                value={
                  si.short_delta_pp !== null && si.short_delta_pp !== undefined
                    ? `${si.short_delta_pp > 0 ? "+" : ""}${si.short_delta_pp.toFixed(2)} pp`
                    : formatSignedPct(si.short_delta_pct)
                }
                tone={
                  (si.short_delta_pp ?? 0) > 0
                    ? "text-amber-500"
                    : (si.short_delta_pp ?? 0) < 0
                      ? "text-emerald-500"
                      : undefined
                }
              />
              <Metric label="结算日期" value={si.short_date ?? "—"} />
            </div>
          ) : (
            <div className="py-4 text-xs text-[var(--text-muted)]">暂无做空快照</div>
          )}
        </Card>

        <Card title="机构持股 (13F Top 5)">
          {own ? (
            <div className="space-y-2.5">
              <div className="grid grid-cols-3 gap-2 text-center pb-2 border-b border-[var(--border-subtle)]">
                <div>
                  <div className="text-[10px] text-[var(--text-muted)]">机构总占比</div>
                  <div className="font-num text-sm font-semibold">
                    {own.inst_own_pct !== null && own.inst_own_pct !== undefined
                      ? `${own.inst_own_pct.toFixed(2)}%`
                      : "—"}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-[var(--text-muted)]">前三大合计</div>
                  <div className="font-num text-sm font-semibold">
                    {own.top3_pct !== null && own.top3_pct !== undefined
                      ? `${own.top3_pct.toFixed(2)}%`
                      : "—"}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-[var(--text-muted)]">内部人占比</div>
                  <div className="font-num text-sm font-semibold">
                    {own.insider_own_pct !== null && own.insider_own_pct !== undefined
                      ? `${own.insider_own_pct.toFixed(2)}%`
                      : "—"}
                  </div>
                </div>
              </div>
              <div className="space-y-1">
                {own.top_holders.map((h, i) => (
                  <div
                    key={`${h.holder}-${i.toString()}`}
                    className="flex items-center justify-between text-xs py-0.5"
                  >
                    <span className="text-[var(--text-secondary)] truncate pr-2">
                      #{i + 1} {h.holder}
                    </span>
                    <span className="font-num font-medium shrink-0">
                      {h.pct_held !== null && h.pct_held !== undefined
                        ? `${h.pct_held.toFixed(2)}%`
                        : "—"}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="py-4 text-xs text-[var(--text-muted)]">暂无机构持仓快照</div>
          )}
        </Card>
      </div>

      <Card title={`内部人买卖与政客披露 (${trades.length})`}>
        {trades.length === 0 ? (
          <div className="py-6 text-center text-xs text-[var(--text-muted)]">
            近 60 天暂无该标的公开市场 Form 4 或国会披露记录
          </div>
        ) : (
          <div className="divide-y divide-[var(--border-subtle)]">
            {trades.map((it) => (
              <div
                key={it.external_id}
                className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-num text-[var(--text-muted)] shrink-0">
                    {it.transaction_date}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-medium shrink-0 ${
                      it.transaction_code === "P"
                        ? "bg-[var(--up-bg)] text-[var(--up)]"
                        : "bg-[var(--down-bg)] text-[var(--down)]"
                    }`}
                  >
                    {it.transaction_code === "P" ? "买入" : "卖出"}
                  </span>
                  {it.source_type === "congress" && (
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-indigo-500/15 text-indigo-500 shrink-0">
                      政客
                    </span>
                  )}
                  <span className="font-medium text-[var(--text-primary)] truncate">
                    {it.insider_name}
                  </span>
                  <span className="text-[11px] text-[var(--text-muted)] truncate hidden sm:inline">
                    · {it.insider_title}
                  </span>
                </div>
                <div className="flex items-center gap-3 font-num shrink-0">
                  <span className="font-medium">
                    {it.amount_label
                      ? it.amount_label
                      : it.value_usd >= 1e6
                        ? `${(it.value_usd / 1e6).toFixed(2)}M`
                        : it.value_usd >= 1e3
                          ? `${(it.value_usd / 1e3).toFixed(1)}K`
                          : `${Math.round(it.value_usd)}`}
                  </span>
                  {it.sec_url && (
                    <a
                      href={it.sec_url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[11px] text-[var(--accent-brand)] hover:underline inline-flex items-center gap-0.5"
                    >
                      <span>原文</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
