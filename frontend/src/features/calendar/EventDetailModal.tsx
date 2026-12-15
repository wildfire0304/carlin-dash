import type { EarningsArchiveItem } from "@/features/calendar/api";
import type { UnifiedCalendarItem } from "@/features/calendar/types";
import { formatPrice, formatSignedPct } from "@/shared/lib/format";
import { ArrowUpRight, ExternalLink, Star, X } from "lucide-react";
import { Link } from "react-router-dom";

function formatMarketCap(cap: number | null | undefined): string {
  if (cap === null || cap === undefined || cap <= 0) return "—";
  if (cap >= 1e12) return `$${(cap / 1e12).toFixed(2)}T`;
  if (cap >= 1e9) return `$${(cap / 1e9).toFixed(1)}B`;
  if (cap >= 1e6) return `$${(cap / 1e6).toFixed(0)}M`;
  return `$${cap.toFixed(0)}`;
}

export function EventDetailModal({
  item,
  archive,
  onClose,
}: {
  item: UnifiedCalendarItem;
  archive: EarningsArchiveItem[];
  onClose: () => void;
}) {
  const symbolHistory = item.symbol
    ? archive.filter((a) => a.symbol === item.symbol).slice(0, 6)
    : [];

  const kindMeta =
    item.kind === "earnings"
      ? { label: "财报事件", cls: "bg-sky-500/15 text-sky-500" }
      : item.kind === "macro"
        ? { label: "宏观经济", cls: "bg-purple-500/15 text-purple-500" }
        : { label: "SEC 8-K 公告", cls: "bg-amber-500/15 text-amber-500" };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[1px] backdrop-blur-[1px] p-4"
      onClick={onClose}
      onKeyDown={(e) => e.key === "Escape" && onClose()}
    >
      <div
        className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={() => {}}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[var(--border-subtle)] pb-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className={`rounded-md px-2 py-0.5 font-medium ${kindMeta.cls}`}>
                {kindMeta.label}
              </span>
              <span className="font-mono text-[var(--text-muted)]">
                {item.reportDate}
                {item.timeLabel && item.timeLabel !== "已披露" ? ` · ${item.timeLabel}` : ""}
              </span>
              {item.daysUntil !== undefined && (
                <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[11px]">
                  {item.daysUntil === 0
                    ? "今日"
                    : item.daysUntil > 0
                      ? `${item.daysUntil} 天后`
                      : `${Math.abs(item.daysUntil)} 天前`}
                </span>
              )}
              <span
                className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                  item.impact === "high"
                    ? "bg-rose-500/15 text-rose-500"
                    : "bg-[var(--bg-elevated)] text-[var(--text-muted)]"
                }`}
              >
                {item.impact === "high" ? "高影响" : "中等影响"}
              </span>
            </div>

            <div className="flex items-center gap-2">
              {item.isWatchlist && (
                <Star className="h-4 w-4 shrink-0 fill-amber-400 text-amber-400" />
              )}
              <h3 className="text-lg font-bold tracking-tight">{item.title}</h3>
            </div>

            {item.subtitle && item.kind !== "sec_8k" && (
              <p className="text-xs text-[var(--text-muted)]">
                {item.subtitle}
                {item.sectorCn ? ` · ${item.sectorCn}` : ""}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 hover:bg-[var(--bg-hover)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body by Event Kind */}
        {item.kind === "earnings" && (
          <div className="mt-5 space-y-5">
            {/* Three-card summary */}
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 p-3.5">
                <div className="text-[11px] text-[var(--text-muted)]">预期 / 实际 EPS</div>
                <div className="mt-1 font-mono text-base font-semibold">
                  {item.epsActual !== null && item.epsActual !== undefined
                    ? `$${item.epsActual.toFixed(2)}`
                    : item.epsForecast || "待公布"}
                </div>
                <div className="mt-1 text-[11px] text-[var(--text-muted)]">
                  {item.epsForecast ? `一致预期 ${item.epsForecast}` : "暂无预期数据"}
                  {item.surprisePct !== null &&
                    item.surprisePct !== undefined &&
                    ` (${formatSignedPct(item.surprisePct)})`}
                </div>
              </div>

              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 p-3.5">
                <div className="text-[11px] text-[var(--text-muted)]">市值 / 最新价</div>
                <div className="mt-1 font-mono text-base font-semibold">
                  {formatMarketCap(item.marketCap)}
                </div>
                <div className="mt-1 font-mono text-[11px] text-[var(--text-muted)]">
                  {item.price !== null && item.price !== undefined
                    ? `$${formatPrice(item.price)}`
                    : "—"}
                  {item.changePct !== null &&
                    item.changePct !== undefined &&
                    ` (${formatSignedPct(item.changePct)})`}
                </div>
              </div>

              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 p-3.5">
                <div className="text-[11px] text-[var(--text-muted)]">财报结果与股价反应</div>
                <div className="mt-1 font-mono text-base font-semibold">
                  {item.beatMiss === "beat"
                    ? "超预期 Beat"
                    : item.beatMiss === "miss"
                      ? "不及预期 Miss"
                      : item.beatMiss === "meet"
                        ? "符合预期"
                        : "待披露"}
                </div>
                <div className="mt-1 text-[11px] text-[var(--text-muted)]">
                  {item.postChangePct !== null && item.postChangePct !== undefined
                    ? `次日 ${formatSignedPct(item.postChangePct)}${
                        item.divergence === "beat_drop"
                          ? " · 超预期反跌"
                          : item.divergence === "miss_rally"
                            ? " · 不及预期反涨"
                            : ""
                      }`
                    : "公布后将自动归档次日反应"}
                </div>
              </div>
            </div>

            {/* Historical earnings prints for this symbol */}
            <div className="space-y-2">
              <div className="text-xs font-semibold">历史财报表现（来自背离归档）</div>
              {symbolHistory.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[var(--border-subtle)] p-4 text-center text-xs text-[var(--text-muted)]">
                  暂未收录该标的的历史归档，可点击下方进入个股详情页 Tab 2 查看完整近 10
                  期财报与三表。
                </div>
              ) : (
                <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)]">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 text-[var(--text-muted)]">
                        <th className="px-3 py-2 text-left font-medium">日期</th>
                        <th className="px-3 py-2 text-right font-medium">预期</th>
                        <th className="px-3 py-2 text-right font-medium">实际</th>
                        <th className="px-3 py-2 text-right font-medium">超预期</th>
                        <th className="px-3 py-2 text-right font-medium">次日涨跌</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)]">
                      {symbolHistory.map((h) => (
                        <tr key={`${h.symbol}-${h.report_date}`}>
                          <td className="px-3 py-2 font-mono">{h.report_date}</td>
                          <td className="px-3 py-2 text-right font-mono">
                            {h.eps_estimate !== null && h.eps_estimate !== undefined
                              ? `$${h.eps_estimate.toFixed(2)}`
                              : "—"}
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-medium">
                            {h.eps_actual !== null && h.eps_actual !== undefined
                              ? `$${h.eps_actual.toFixed(2)}`
                              : "—"}
                          </td>
                          <td
                            className={`px-3 py-2 text-right font-mono ${
                              (h.surprise_pct ?? 0) >= 0 ? "text-[var(--up)]" : "text-[var(--down)]"
                            }`}
                          >
                            {h.surprise_pct !== null && h.surprise_pct !== undefined
                              ? formatSignedPct(h.surprise_pct)
                              : "—"}
                          </td>
                          <td
                            className={`px-3 py-2 text-right font-mono ${
                              (h.post_change_pct ?? 0) >= 0
                                ? "text-[var(--up)]"
                                : "text-[var(--down)]"
                            }`}
                          >
                            {h.post_change_pct !== null && h.post_change_pct !== undefined
                              ? formatSignedPct(h.post_change_pct)
                              : "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {item.kind === "macro" && (
          <div className="mt-5 space-y-5">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 p-3.5">
                <div className="text-[11px] text-[var(--text-muted)]">实际公布 (Actual)</div>
                <div className="mt-1 font-mono text-lg font-semibold">
                  {item.actual || "待公布"}
                </div>
              </div>
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 p-3.5">
                <div className="text-[11px] text-[var(--text-muted)]">市场预期 (Consensus)</div>
                <div className="mt-1 font-mono text-lg font-semibold">{item.consensus || "—"}</div>
              </div>
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 p-3.5">
                <div className="text-[11px] text-[var(--text-muted)]">前值 (Previous)</div>
                <div className="mt-1 font-mono text-lg font-semibold">{item.previous || "—"}</div>
              </div>
            </div>

            {item.description && (
              <div className="space-y-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 p-4">
                <div className="text-xs font-semibold">指标定义与市场影响说明</div>
                <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                  {item.description}
                </p>
              </div>
            )}
          </div>
        )}

        {item.kind === "sec_8k" && (
          <div className="mt-5 space-y-4">
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 p-4">
              <div className="text-xs font-semibold text-[var(--text-muted)]">
                SEC 8-K 重大事项摘要
              </div>
              <p className="mt-2 whitespace-pre-line text-sm leading-relaxed">{item.subtitle}</p>
            </div>
          </div>
        )}

        {/* Footer Actions */}
        <div className="mt-6 flex flex-wrap items-center justify-end gap-2.5 border-t border-[var(--border-subtle)] pt-4">
          {item.url && (
            <a
              href={item.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-medium hover:bg-[var(--bg-hover)]"
            >
              <span>查看 SEC 原文</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
          {item.symbol && (
            <Link
              to={`/stock/${item.symbol}`}
              onClick={onClose}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-4 py-2 text-xs font-medium text-white shadow-sm hover:opacity-90"
            >
              <span>进入 {item.symbol} 完整个股档案</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
