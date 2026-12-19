import type { EarningsArchiveItem } from "@/features/calendar/api";
import type { UnifiedCalendarItem } from "@/features/calendar/types";
import { formatPrice, formatSignedPct } from "@/shared/lib/format";
import { Badge } from "@/shared/ui";
import { ArrowUpRight, ExternalLink, Star, X } from "lucide-react";
import { Link } from "react-router-dom";

function formatMarketCap(cap: number | null | undefined): string {
  if (cap === null || cap === undefined || cap <= 0) return "—";
  if (cap >= 1e12) return `${(cap / 1e12).toFixed(2)}T`;
  if (cap >= 1e9) return `${(cap / 1e9).toFixed(1)}B`;
  if (cap >= 1e6) return `${(cap / 1e6).toFixed(0)}M`;
  return `${cap.toFixed(0)}`;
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

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50-[1px] p-4"
      onClick={onClose}
      onKeyDown={(e) => e.key === "Escape" && onClose()}
    >
      <div
        className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 shadow-[var(--shadow-card)]"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={() => {}}
      >
        <div className="flex items-start justify-between gap-4 border-b border-[var(--border-subtle)] pb-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Badge
                tone={
                  item.kind === "earnings" ? "brand" : item.kind === "macro" ? "secondary" : "warn"
                }
              >
                {item.kind === "earnings"
                  ? "财报事件"
                  : item.kind === "macro"
                    ? "宏观经济"
                    : "SEC 8-K 公告"}
              </Badge>
              <span className="font-num text-[var(--text-muted)]">
                {item.reportDate}
                {item.timeLabel && item.timeLabel !== "已披露" ? ` · ${item.timeLabel}` : ""}
              </span>
              {item.daysUntil !== undefined && (
                <Badge tone="neutral" className="font-num">
                  {item.daysUntil === 0
                    ? "今日"
                    : item.daysUntil > 0
                      ? `${item.daysUntil} 天后`
                      : `${Math.abs(item.daysUntil)} 天前`}
                </Badge>
              )}
              <Badge
                tone={
                  item.impact === "high" ? "danger" : item.impact === "medium" ? "warn" : "neutral"
                }
              >
                {item.impact === "high"
                  ? "高影响"
                  : item.impact === "medium"
                    ? "中等影响"
                    : "低影响"}
              </Badge>
            </div>

            <div className="flex items-center gap-2">
              {item.isWatchlist && (
                <Star className="h-4 w-4 shrink-0 fill-[var(--accent-warn)] text-[var(--accent-warn)]" />
              )}
              <h3 className="text-base font-bold tracking-tight">{item.title}</h3>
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
            className="rounded-[var(--radius-control)] p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {item.kind === "earnings" && (
          <div className="mt-4 space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5">
                <div className="text-[11px] text-[var(--text-muted)]">预期 / 实际 EPS</div>
                <div className="mt-1 font-num text-base font-semibold">
                  {item.epsActual !== null && item.epsActual !== undefined
                    ? `${item.epsActual.toFixed(2)}`
                    : item.epsForecast || "待公布"}
                </div>
                <div className="mt-1 font-num text-[11px] text-[var(--text-muted)]">
                  {item.epsForecast ? `一致预期 ${item.epsForecast}` : "暂无预期数据"}
                  {item.surprisePct !== null &&
                    item.surprisePct !== undefined &&
                    ` (${formatSignedPct(item.surprisePct)})`}
                </div>
              </div>

              <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5">
                <div className="text-[11px] text-[var(--text-muted)]">市值 / 最新价</div>
                <div className="mt-1 font-num text-base font-semibold">
                  {formatMarketCap(item.marketCap)}
                </div>
                <div className="mt-1 font-num text-[11px] text-[var(--text-muted)]">
                  {item.price !== null && item.price !== undefined
                    ? `${formatPrice(item.price)}`
                    : "—"}
                  {item.changePct !== null &&
                    item.changePct !== undefined &&
                    ` (${formatSignedPct(item.changePct)})`}
                </div>
              </div>

              <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5">
                <div className="text-[11px] text-[var(--text-muted)]">财报结果与股价反应</div>
                <div className="mt-1 font-num text-base font-semibold">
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

            <div className="space-y-2">
              <div className="text-xs font-semibold">历史财报表现（来自背离归档）</div>
              {symbolHistory.length === 0 ? (
                <div className="rounded-[var(--radius-control)] border border-dashed border-[var(--border-subtle)] p-4 text-center text-xs text-[var(--text-muted)]">
                  暂未收录该标的的历史归档，可点击下方进入个股详情页 Tab 2 查看完整近 10
                  期财报与三表。
                </div>
              ) : (
                <div className="overflow-x-auto rounded-[var(--radius-control)] border border-[var(--border-subtle)]">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-muted)]">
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
                          <td className="px-3 py-2 font-num">{h.report_date}</td>
                          <td className="px-3 py-2 text-right font-num">
                            {h.eps_estimate !== null && h.eps_estimate !== undefined
                              ? `${h.eps_estimate.toFixed(2)}`
                              : "—"}
                          </td>
                          <td className="px-3 py-2 text-right font-num font-medium">
                            {h.eps_actual !== null && h.eps_actual !== undefined
                              ? `${h.eps_actual.toFixed(2)}`
                              : "—"}
                          </td>
                          <td
                            className={`px-3 py-2 text-right font-num ${
                              (h.surprise_pct ?? 0) >= 0 ? "text-[var(--up)]" : "text-[var(--down)]"
                            }`}
                          >
                            {h.surprise_pct !== null && h.surprise_pct !== undefined
                              ? formatSignedPct(h.surprise_pct)
                              : "—"}
                          </td>
                          <td
                            className={`px-3 py-2 text-right font-num ${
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
          <div className="mt-4 space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5">
                <div className="text-[11px] text-[var(--text-muted)]">实际公布 (Actual)</div>
                <div className="mt-1 font-num text-lg font-semibold">{item.actual || "待公布"}</div>
              </div>
              <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5">
                <div className="text-[11px] text-[var(--text-muted)]">市场预期 (Consensus)</div>
                <div className="mt-1 font-num text-lg font-semibold">{item.consensus || "—"}</div>
              </div>
              <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5">
                <div className="text-[11px] text-[var(--text-muted)]">前值 (Previous)</div>
                <div className="mt-1 font-num text-lg font-semibold">{item.previous || "—"}</div>
              </div>
            </div>

            {item.description && (
              <div className="space-y-1.5 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4">
                <div className="text-xs font-semibold">指标定义与市场影响说明</div>
                <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                  {item.description}
                </p>
              </div>
            )}
          </div>
        )}

        {item.kind === "sec_8k" && (
          <div className="mt-4">
            <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4">
              <div className="text-xs font-semibold text-[var(--text-muted)]">
                SEC 8-K 重大事项摘要
              </div>
              <p className="mt-2 whitespace-pre-line text-sm leading-relaxed">{item.subtitle}</p>
            </div>
          </div>
        )}

        <div className="mt-5 flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border-subtle)] pt-4">
          {item.url && (
            <a
              href={item.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-xs font-medium hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
            >
              <span>查看 SEC 原文</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
          {item.symbol && (
            <Link
              to={`/stock/${item.symbol}${
                item.kind === "sec_8k"
                  ? "?tab=news"
                  : item.kind === "earnings"
                    ? "?tab=financials"
                    : ""
              }`}
              onClick={onClose}
              className="inline-flex h-8 items-center gap-1.5 rounded-[var(--radius-control)] border-[1.5px] border-[var(--border-frame)] bg-[var(--accent-brand)] px-3.5 text-xs font-bold text-[var(--accent-brand-ink)] shadow-[var(--shadow-control)] hover:opacity-90"
            >
              <span>
                {item.kind === "sec_8k"
                  ? `查看 ${item.symbol} 相关快讯`
                  : item.kind === "earnings"
                    ? `进入 ${item.symbol} 财报与三表`
                    : `进入 ${item.symbol} 完整个股档案`}
              </span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
