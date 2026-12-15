import type { WatchlistItem } from "@/features/watchlist/api";
import { Sparkline } from "@/shared/components/Sparkline";
import { formatPrice, formatSignedPct } from "@/shared/lib/format";
import { adxTone, ema20Tone, rsTone, rsiTone, toneTextClass } from "@/shared/lib/metricStyles";
import {
  type TradingPlan,
  WATCHLIST_GROUPS,
  type WatchlistGroup,
  useWatchlistStore,
} from "@/shared/stores/watchlist";
import { Calendar, Check, ExternalLink, PanelRight, ShieldAlert, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

interface StockDetailDrawerProps {
  item: WatchlistItem | null;
  onClose: () => void;
}

function formatCap(val: number | null | undefined): string {
  if (!val || val <= 0) return "—";
  if (val >= 1e12) return `$${(val / 1e12).toFixed(2)}T`;
  if (val >= 1e9) return `$${(val / 1e9).toFixed(1)}B`;
  if (val >= 1e6) return `$${(val / 1e6).toFixed(0)}M`;
  return `$${val.toFixed(0)}`;
}

function formatShortDate(iso: string | null | undefined): string {
  if (!iso || iso.length < 10) return "—";
  return iso.slice(5, 10).replace("-", "/");
}

function pctTextClass(val: number | null | undefined): string {
  if (val === null || val === undefined) return "text-[var(--text-muted)]";
  return val >= 0 ? "text-[var(--up)]" : "text-[var(--down)]";
}

function signalBadgeClass(kind: string | undefined): string {
  if (kind === "pullback_buy") {
    return "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30";
  }
  if (kind === "strong_trend") {
    return "bg-[var(--accent-brand-soft)] text-[var(--accent-brand)] border border-[var(--accent-brand-border)]";
  }
  if (kind === "overextended") {
    return "bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30";
  }
  if (kind === "oversold") {
    return "bg-cyan-500/15 text-cyan-600 dark:text-cyan-400 border border-cyan-500/30";
  }
  if (kind === "bear_trend") {
    return "bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30";
  }
  return "bg-[var(--bg-elevated)] text-[var(--text-muted)]";
}

function windowBadgeClass(status: string | undefined): string {
  if (status === "blackout") {
    return "bg-rose-500/15 text-rose-500 border border-rose-500/30";
  }
  if (status === "approaching") {
    return "bg-amber-500/15 text-amber-500 border border-amber-500/30";
  }
  if (status === "open") {
    return "bg-emerald-500/10 text-emerald-500 border border-emerald-500/20";
  }
  return "bg-[var(--bg-elevated)] text-[var(--text-muted)]";
}

export function StockDetailDrawer({ item, onClose }: StockDetailDrawerProps) {
  const { plans, setPlan, setGroup, clearPlan, toggleSymbol } = useWatchlistStore();
  const plan: TradingPlan = item ? (plans?.[item.symbol] ?? {}) : {};
  const activeGroup: WatchlistGroup = plan.group ?? "watch";

  const [targetBuy, setTargetBuy] = useState("");
  const [stopLoss, setStopLoss] = useState("");
  const [note, setNote] = useState("");
  const [savedToast, setSavedToast] = useState(false);

  useEffect(() => {
    if (!item) return;
    const p = plans?.[item.symbol] ?? {};
    setTargetBuy(p.targetBuy !== undefined ? String(p.targetBuy) : "");
    setStopLoss(p.stopLoss !== undefined ? String(p.stopLoss) : "");
    setNote(p.note ?? "");
    setSavedToast(false);
  }, [item, plans]);

  useEffect(() => {
    if (!item) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [item, onClose]);

  if (!item) return null;

  const effectivePrice = item.ext_price ?? item.price;
  const parsedBuy = Number.parseFloat(targetBuy);
  const parsedStop = Number.parseFloat(stopLoss);
  const distToBuyPct =
    Number.isFinite(parsedBuy) && parsedBuy > 0
      ? ((effectivePrice - parsedBuy) / parsedBuy) * 100
      : null;

  const sparkMin = item.sparkline_30d.length > 0 ? Math.min(...item.sparkline_30d) : null;
  const sparkMax = item.sparkline_30d.length > 0 ? Math.max(...item.sparkline_30d) : null;

  const handleSavePlan = () => {
    setPlan(item.symbol, {
      group: activeGroup,
      targetBuy: Number.isFinite(parsedBuy) && parsedBuy > 0 ? parsedBuy : undefined,
      stopLoss: Number.isFinite(parsedStop) && parsedStop > 0 ? parsedStop : undefined,
      note,
    });
    setSavedToast(true);
    window.setTimeout(() => setSavedToast(false), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <button
        type="button"
        aria-label="关闭抽屉"
        onClick={onClose}
        className="fixed inset-0 bg-black/45 backdrop-blur-[1px]"
      />
      <aside className="relative z-10 w-full max-w-md h-full bg-[var(--bg-surface)] border-l border-[var(--border-subtle)] shadow-2xl flex flex-col">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-[var(--border-subtle)]">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="font-num text-xl font-bold text-[var(--text-primary)]">
                {item.symbol}
              </h2>
              <span
                className={`px-2 py-0.5 rounded text-[11px] font-medium ${signalBadgeClass(item.signal_kind)}`}
              >
                {item.signal_label}
              </span>
              <span className="px-2 py-0.5 rounded text-[11px] bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
                {item.sector_cn}
              </span>
            </div>
            {item.name && item.name.trim().toUpperCase() !== item.symbol.trim().toUpperCase() && (
              <p className="mt-0.5 text-xs text-[var(--text-muted)] truncate">{item.name}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {/* Group Selector */}
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-[var(--text-muted)]">自选分组</span>
            <div className="flex items-center rounded-lg border border-[var(--border-subtle)] p-0.5 bg-[var(--bg-canvas)]/70 text-xs">
              {WATCHLIST_GROUPS.map((g) => (
                <button
                  key={g.key}
                  type="button"
                  onClick={() => setGroup(item.symbol, g.key)}
                  className={`px-2.5 py-1 rounded-md transition-colors ${
                    activeGroup === g.key
                      ? "bg-[var(--accent-brand)] text-white font-medium"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {g.label}
                </button>
              ))}
            </div>
          </div>

          {/* Price + Extended Hours + 30D Chart */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 p-4 space-y-3">
            <div className="flex items-baseline justify-between gap-2">
              <div className="flex items-baseline gap-2.5 font-num">
                <span className="text-2xl font-bold">${formatPrice(item.price)}</span>
                <span className={`text-sm font-semibold ${pctTextClass(item.change_pct)}`}>
                  {formatSignedPct(item.change_pct)}
                </span>
              </div>
              <span className="text-[11px] font-num text-[var(--text-muted)]">
                {item.as_of_date}
              </span>
            </div>

            {item.ext_price !== null && item.ext_price !== undefined && (
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-amber-500/15 border border-amber-500/30 text-amber-600 dark:text-amber-300 text-xs font-num font-medium">
                <span>{item.ext_session === "pre" ? "盘前" : "盘后"}</span>
                <span>${formatPrice(item.ext_price)}</span>
                <span>{formatSignedPct(item.ext_change_pct)}</span>
              </div>
            )}

            <div className="pt-1">
              <Sparkline
                data={item.sparkline_30d}
                positive={(item.ret_1m_pct ?? item.change_pct ?? 0) >= 0}
                width={360}
                height={76}
              />
              {sparkMin !== null && sparkMax !== null && (
                <div className="mt-1 flex justify-between text-[11px] font-num text-[var(--text-muted)]">
                  <span>30日低 ${formatPrice(sparkMin)}</span>
                  <span>30日高 ${formatPrice(sparkMax)}</span>
                </div>
              )}
            </div>
          </div>

          {/* 4-Step Decision Framework: RS -> E20 -> ADX -> RSI */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold text-[var(--text-secondary)]">
              四步信号：RS 选 → E20 跟 → ADX 滤 → RSI 调
            </h3>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="rounded-lg border border-[var(--border-subtle)] p-2.5">
                <div className="text-[11px] text-[var(--text-muted)]">1. RS 相对强度 (vs QQQ)</div>
                <div
                  className={`mt-1 font-num font-semibold text-sm ${toneTextClass(rsTone(item.rs_vs_qqq_1m))}`}
                >
                  {formatSignedPct(item.rs_vs_qqq_1m)}
                </div>
              </div>
              <div className="rounded-lg border border-[var(--border-subtle)] p-2.5">
                <div className="text-[11px] text-[var(--text-muted)]">2. EMA20 波段线 (偏离)</div>
                <div className="mt-1 font-num font-medium">
                  {item.ema20 ? `$${formatPrice(item.ema20)}` : "—"}{" "}
                  <span className={`text-[11px] ${toneTextClass(ema20Tone(item.dist_ema20_pct))}`}>
                    {formatSignedPct(item.dist_ema20_pct)}
                  </span>
                </div>
              </div>
              <div className="rounded-lg border border-[var(--border-subtle)] p-2.5">
                <div className="text-[11px] text-[var(--text-muted)]">3. ADX (14) 趋势度</div>
                <div className="mt-1 flex items-baseline gap-1.5 font-num">
                  <span
                    className={`font-semibold text-sm ${toneTextClass(adxTone(item.adx14, item.dist_ema20_pct))}`}
                  >
                    {item.adx14 !== null && item.adx14 !== undefined ? item.adx14.toFixed(1) : "—"}
                  </span>
                  <span className="text-[11px] text-[var(--text-muted)]">{item.adx14_label}</span>
                </div>
              </div>
              <div className="rounded-lg border border-[var(--border-subtle)] p-2.5">
                <div className="text-[11px] text-[var(--text-muted)]">4. RSI (14) 情绪温度</div>
                <div className="mt-1 flex items-baseline gap-1.5 font-num">
                  <span className={`font-semibold text-sm ${toneTextClass(rsiTone(item.rsi14))}`}>
                    {item.rsi14 !== null && item.rsi14 !== undefined ? item.rsi14.toFixed(1) : "—"}
                  </span>
                  <span className="text-[11px] text-[var(--text-muted)]">{item.rsi14_label}</span>
                </div>
              </div>
              <div className="rounded-lg border border-[var(--border-subtle)] p-2.5">
                <div className="text-[11px] text-[var(--text-muted)]">MA50 / MA200 偏离</div>
                <div className="mt-1 font-num font-medium">
                  <span className={pctTextClass(item.dist_ma50_pct)}>
                    {formatSignedPct(item.dist_ma50_pct)}
                  </span>
                  <span className="mx-1.5 text-[var(--text-muted)]">/</span>
                  <span className={pctTextClass(item.dist_ma200_pct)}>
                    {formatSignedPct(item.dist_ma200_pct)}
                  </span>
                </div>
              </div>
              <div className="rounded-lg border border-[var(--border-subtle)] p-2.5">
                <div className="text-[11px] text-[var(--text-muted)]">52W 回撤 / 近 1 月</div>
                <div className="mt-1 font-num font-medium">
                  <span className={pctTextClass(item.drawdown_52w_pct)}>
                    {formatSignedPct(item.drawdown_52w_pct)}
                  </span>
                  <span className="mx-1.5 text-[var(--text-muted)]">/</span>
                  <span className={pctTextClass(item.ret_1m_pct)}>
                    {formatSignedPct(item.ret_1m_pct)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Valuation & Earnings Events */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold text-[var(--text-secondary)]">
              估值快照与事件排期
            </h3>
            <div className="rounded-xl border border-[var(--border-subtle)] p-3.5 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-muted)] flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5" />
                  下一次财报
                </span>
                <span className="font-num font-medium">
                  {item.next_earnings_date
                    ? `${formatShortDate(item.next_earnings_date)} (${item.days_to_earnings !== null && item.days_to_earnings !== undefined ? `${item.days_to_earnings} 天` : "—"})`
                    : "暂未公布"}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-muted)] flex items-center gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5" />
                  内部人窗口
                </span>
                <span
                  className={`px-2 py-0.5 rounded text-[11px] font-medium ${windowBadgeClass(item.insider_window)}`}
                >
                  {item.insider_window_cn}
                </span>
              </div>
              <div className="border-t border-[var(--border-subtle)] pt-2.5 grid grid-cols-3 gap-2 font-num">
                <div>
                  <div className="text-[10px] text-[var(--text-muted)]">总市值</div>
                  <div className="mt-0.5 font-medium">{formatCap(item.market_cap)}</div>
                </div>
                <div>
                  <div className="text-[10px] text-[var(--text-muted)]">Fwd / TTM PE</div>
                  <div className="mt-0.5 font-medium">
                    {item.forward_pe ? `${item.forward_pe.toFixed(1)}x` : "—"} /{" "}
                    {item.trailing_pe ? `${item.trailing_pe.toFixed(1)}x` : "—"}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-[var(--text-muted)]">一致目标价</div>
                  <div className="mt-0.5 font-medium">
                    {item.target_mean_price ? `$${formatPrice(item.target_mean_price)}` : "—"}{" "}
                    {item.analyst_upside_pct !== null && item.analyst_upside_pct !== undefined && (
                      <span className={`text-[10px] ${pctTextClass(item.analyst_upside_pct)}`}>
                        {formatSignedPct(item.analyst_upside_pct)}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Personal Trading Plan */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-[var(--text-secondary)]">
                个人交易计划（触发将在顶部提醒）
              </h3>
              {(plan.targetBuy !== undefined || plan.stopLoss !== undefined || plan.note) && (
                <button
                  type="button"
                  onClick={() => clearPlan(item.symbol)}
                  className="text-[11px] text-[var(--text-muted)] hover:text-rose-400"
                >
                  清空计划
                </button>
              )}
            </div>
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/50 p-3.5 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="text-[11px] text-[var(--text-muted)]">目标买点 ($)</span>
                  <input
                    type="number"
                    step="0.01"
                    value={targetBuy}
                    onChange={(e) => setTargetBuy(e.target.value)}
                    placeholder="如 115.00"
                    className="w-full h-8 px-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-num text-xs focus:outline-none focus:border-[var(--accent-brand)]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-[var(--text-muted)]">止损位 ($)</span>
                  <input
                    type="number"
                    step="0.01"
                    value={stopLoss}
                    onChange={(e) => setStopLoss(e.target.value)}
                    placeholder="如 98.00"
                    className="w-full h-8 px-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-num text-xs focus:outline-none focus:border-[var(--accent-brand)]"
                  />
                </label>
              </div>
              {distToBuyPct !== null && (
                <div className="text-[11px] font-num text-[var(--text-muted)]">
                  {distToBuyPct <= 0 ? (
                    <span className="text-emerald-500 font-medium">
                      已触及目标买点（现价低于目标 {Math.abs(distToBuyPct).toFixed(1)}%）
                    </span>
                  ) : (
                    <span>距目标买点还差 +{distToBuyPct.toFixed(1)}%</span>
                  )}
                </div>
              )}
              <label className="block space-y-1">
                <span className="text-[11px] text-[var(--text-muted)]">投研逻辑 / 操作备注</span>
                <textarea
                  rows={3}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="记录建仓逻辑、关注催化剂或止盈纪律..."
                  className="w-full p-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs focus:outline-none focus:border-[var(--accent-brand)] resize-none"
                />
              </label>
              <button
                type="button"
                onClick={handleSavePlan}
                className="w-full h-8 rounded-lg bg-[var(--accent-brand)] hover:opacity-90 text-white font-medium inline-flex items-center justify-center gap-1.5 transition-opacity"
              >
                {savedToast ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>已保存</span>
                  </>
                ) : (
                  <span>保存交易计划</span>
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2">
          <div className="flex items-center gap-3 text-xs">
            <a
              href={`https://finance.yahoo.com/quote/${encodeURIComponent(item.symbol)}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-[var(--accent-brand)] hover:underline"
            >
              <span>Yahoo Finance</span>
              <ExternalLink className="w-3 h-3" />
            </a>
            <a
              href={`https://www.sec.gov/edgar/browse/?CIK=${encodeURIComponent(item.symbol)}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-[var(--accent-brand)] hover:underline"
            >
              <span>SEC EDGAR</span>
              <ExternalLink className="w-3 h-3" />
            </a>
            <Link
              to={`/stock/${encodeURIComponent(item.symbol)}`}
              onClick={onClose}
              className="inline-flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--accent-brand)] transition-colors"
            >
              <span>完整个股页</span>
              <PanelRight className="w-3 h-3" />
            </Link>
          </div>
          <button
            type="button"
            onClick={() => {
              toggleSymbol(item.symbol);
              onClose();
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-rose-500 hover:bg-rose-500/10 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>移出自选</span>
          </button>
        </div>
      </aside>
    </div>
  );
}
