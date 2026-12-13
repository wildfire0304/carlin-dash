import type { ScreenerItem } from "@/features/tools/api";
import {
  formatCap,
  pctBadgeClass,
  pctTextClass,
  signalBadgeClass,
  volRatioLabel,
  volRatioTone,
} from "@/features/tools/cells";
import { Sparkline } from "@/shared/components/Sparkline";
import { formatPrice, formatSignedPct } from "@/shared/lib/format";
import { adxTone, ema20Tone, rsTone, rsiTone, toneTextClass } from "@/shared/lib/metricStyles";
import { useWatchlistStore } from "@/shared/stores/watchlist";
import { ExternalLink, PanelRight, Star, X } from "lucide-react";
import { useEffect } from "react";
import { Link } from "react-router-dom";

export function StockQuickPeek({
  item,
  onClose,
}: {
  item: ScreenerItem | null;
  onClose: () => void;
}) {
  const { symbols, toggleSymbol } = useWatchlistStore();
  const inWatchlist = item ? symbols.includes(item.symbol) : false;

  useEffect(() => {
    if (!item) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [item, onClose]);

  if (!item) return null;

  const sparkMin = item.sparkline_30d.length > 0 ? Math.min(...item.sparkline_30d) : null;
  const sparkMax = item.sparkline_30d.length > 0 ? Math.max(...item.sparkline_30d) : null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <button
        type="button"
        aria-label="关闭速览"
        onClick={onClose}
        className="fixed inset-0 bg-black/45 backdrop-blur-[1px]"
      />
      <aside className="relative z-10 w-full max-w-md h-full bg-[var(--bg-surface)] border-l border-[var(--border-subtle)] shadow-2xl flex flex-col">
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
              {item.is_core_leader && (
                <span className="px-2 py-0.5 rounded text-[11px] bg-[var(--accent-brand)]/15 text-[var(--accent-brand)]">
                  核心龙头
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-[var(--text-muted)] truncate">
              {item.name} · {item.ai_chain_subsector_cn ?? item.sector_cn}
            </p>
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

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {/* Price + 30D */}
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
                height={72}
              />
              {sparkMin !== null && sparkMax !== null && (
                <div className="mt-1 flex justify-between text-[11px] font-num text-[var(--text-muted)]">
                  <span>30日低 ${formatPrice(sparkMin)}</span>
                  <span>30日高 ${formatPrice(sparkMax)}</span>
                </div>
              )}
            </div>
          </div>

          {/* 均线点位 */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold text-[var(--text-secondary)]">
              关键均线点位（现价 vs 均线）
            </h3>
            <div className="grid grid-cols-3 gap-2 text-xs">
              {[
                {
                  label: "EMA20",
                  point: item.ema20,
                  dist: item.dist_ema20_pct,
                  tone: "ema" as const,
                },
                { label: "MA50", point: item.ma50, dist: item.dist_ma50_pct, tone: "ma" as const },
                {
                  label: "MA200",
                  point: item.ma200,
                  dist: item.dist_ma200_pct,
                  tone: "ma" as const,
                },
              ].map((lv) => (
                <div
                  key={lv.label}
                  className="rounded-lg border border-[var(--border-subtle)] p-2.5 space-y-1"
                >
                  <div className="text-[10px] text-[var(--text-muted)]">{lv.label}</div>
                  <div className="font-num font-semibold">
                    {lv.point ? `$${formatPrice(lv.point)}` : "—"}
                  </div>
                  <div
                    className={`font-num text-[11px] ${
                      lv.tone === "ema" ? toneTextClass(ema20Tone(lv.dist)) : pctTextClass(lv.dist)
                    }`}
                  >
                    {formatSignedPct(lv.dist)}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 52W */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold text-[var(--text-secondary)]">52W 区间与回撤</h3>
            <div className="rounded-xl border border-[var(--border-subtle)] p-3.5 space-y-2">
              <div className="relative h-2 rounded-full bg-[var(--bg-elevated)]">
                <div
                  className="absolute inset-y-0 left-0 rounded-full bg-[var(--accent-brand)]/35"
                  style={{ width: `${Math.max(2, Math.min(100, item.range_52w_pos_pct))}%` }}
                />
                <div
                  className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full bg-[var(--accent-brand)] border-2 border-[var(--bg-surface)]"
                  style={{ left: `${Math.max(2, Math.min(100, item.range_52w_pos_pct))}%` }}
                />
              </div>
              <div className="flex justify-between text-[11px] font-num text-[var(--text-muted)]">
                <span>低 ${formatPrice(item.low_52w)}</span>
                <span className={pctTextClass(item.drawdown_52w_pct)}>
                  距高点 {formatSignedPct(item.drawdown_52w_pct)}
                </span>
                <span>高 ${formatPrice(item.high_52w)}</span>
              </div>
              <div className="pt-1 text-[11px] text-[var(--text-muted)]">
                当前位于 52W 区间的{" "}
                <span className="font-num text-[var(--text-primary)]">
                  {item.range_52w_pos_pct.toFixed(0)}%
                </span>{" "}
                分位
              </div>
            </div>
          </div>

          {/* 四步信号 */}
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
                <div className="text-[11px] text-[var(--text-muted)]">2. EMA20 偏离</div>
                <div className="mt-1 flex items-baseline gap-1.5 font-num">
                  <span className="font-medium">
                    {item.ema20 ? `$${formatPrice(item.ema20)}` : "—"}
                  </span>
                  <span className={`text-[11px] ${toneTextClass(ema20Tone(item.dist_ema20_pct))}`}>
                    {formatSignedPct(item.dist_ema20_pct)}
                  </span>
                </div>
              </div>
              <div className="rounded-lg border border-[var(--border-subtle)] p-2.5">
                <div className="text-[11px] text-[var(--text-muted)]">3. ADX (14) 趋势度</div>
                <div className="mt-1 font-num font-semibold text-sm">
                  <span className={toneTextClass(adxTone(item.adx14, item.dist_ema20_pct))}>
                    {item.adx14 !== null && item.adx14 !== undefined ? item.adx14.toFixed(1) : "—"}
                  </span>
                </div>
              </div>
              <div className="rounded-lg border border-[var(--border-subtle)] p-2.5">
                <div className="text-[11px] text-[var(--text-muted)]">4. RSI (14) 情绪温度</div>
                <div className="mt-1 font-num font-semibold text-sm">
                  <span className={toneTextClass(rsiTone(item.rsi14))}>
                    {item.rsi14 !== null && item.rsi14 !== undefined ? item.rsi14.toFixed(1) : "—"}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* 量能与估值 */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold text-[var(--text-secondary)]">量能与估值</h3>
            <div className="rounded-xl border border-[var(--border-subtle)] p-3.5 grid grid-cols-3 gap-2 font-num text-xs">
              <div>
                <div className="text-[10px] text-[var(--text-muted)]">近期量能比</div>
                <div className="mt-1">
                  <span
                    className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-medium ${volRatioTone(item.vol_ratio)}`}
                  >
                    {item.vol_ratio !== null && item.vol_ratio !== undefined
                      ? `${item.vol_ratio.toFixed(2)}x · ${volRatioLabel(item.vol_ratio)}`
                      : "—"}
                  </span>
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[var(--text-muted)]">总市值</div>
                <div className="mt-1 font-medium">{formatCap(item.market_cap)}</div>
              </div>
              <div>
                <div className="text-[10px] text-[var(--text-muted)]">今日涨跌</div>
                <div className="mt-1">
                  <span
                    className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-medium ${pctBadgeClass(item.change_pct)}`}
                  >
                    {formatSignedPct(item.change_pct)}
                  </span>
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[var(--text-muted)]">近 1 周</div>
                <div className={`mt-1 ${pctTextClass(item.ret_1w_pct)}`}>
                  {formatSignedPct(item.ret_1w_pct)}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[var(--text-muted)]">近 1 月</div>
                <div className={`mt-1 ${pctTextClass(item.ret_1m_pct)}`}>
                  {formatSignedPct(item.ret_1m_pct)}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[var(--text-muted)]">近 3 月</div>
                <div className={`mt-1 ${pctTextClass(item.ret_3m_pct)}`}>
                  {formatSignedPct(item.ret_3m_pct)}
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="px-5 py-3 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2">
          <div className="flex items-center gap-3 text-xs">
            <a
              href={`https://finance.yahoo.com/quote/${encodeURIComponent(item.symbol)}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-[var(--accent-brand)] hover:underline"
            >
              <span>Yahoo</span>
              <ExternalLink className="w-3 h-3" />
            </a>
            <Link
              to={`/stock/${encodeURIComponent(item.symbol)}`}
              className="inline-flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--accent-brand)] transition-colors"
            >
              <span>完整个股页</span>
              <PanelRight className="w-3 h-3" />
            </Link>
          </div>
          <button
            type="button"
            onClick={() => toggleSymbol(item.symbol)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
              inWatchlist
                ? "text-amber-500 bg-amber-500/10 hover:bg-amber-500/15"
                : "text-white bg-[var(--accent-brand)] hover:opacity-90"
            }`}
          >
            <Star className="w-3.5 h-3.5" fill={inWatchlist ? "currentColor" : "none"} />
            <span>{inWatchlist ? "已加自选" : "加入自选"}</span>
          </button>
        </div>
      </aside>
    </div>
  );
}
