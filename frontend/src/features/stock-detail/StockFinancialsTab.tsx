import { useStockFinancials } from "@/features/stock-detail/api";
import { useUrlParam } from "@/shared/lib/urlState";
import { FilterPill, SegmentedTabs, Skeleton } from "@/shared/ui";

type PeriodMode = "quarterly" | "annual";
type StatementKind = "income" | "balance" | "cashflow";

function formatMoney(val: number | null | undefined, rowKey?: string): string {
  if (val === null || val === undefined) return "—";
  if (rowKey === "Diluted EPS") {
    return `${val.toFixed(2)}`;
  }
  const abs = Math.abs(val);
  const sign = val < 0 ? "-" : "";
  if (abs >= 1e9) return `${sign}${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}${(abs / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `${sign}${(abs / 1e3).toFixed(1)}K`;
  return `${sign}${abs.toFixed(2)}`;
}

export function StockFinancialsTab({ symbol }: { symbol: string }) {
  const { data, isLoading, isError } = useStockFinancials(symbol, true);
  const [periodMode, setPeriodMode] = useUrlParam<PeriodMode>("period", "quarterly", [
    "quarterly",
    "annual",
  ]);
  const [stmtKind, setStmtKind] = useUrlParam<StatementKind>("stmt", "income", [
    "income",
    "balance",
    "cashflow",
  ]);

  if (isLoading) {
    return (
      <div className="space-y-3" aria-busy="true">
        <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <Skeleton className="h-4 w-36" />
            <Skeleton className="h-3.5 w-24" />
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {Array.from({ length: 4 }).map((_, i) => (
              <div
                key={`eps-sk-${i.toString()}`}
                className="rounded-[var(--radius-control)] border border-[var(--border-subtle)] p-3 space-y-2"
              >
                <Skeleton className="h-3 w-20" />
                <Skeleton className="h-5 w-16" />
                <Skeleton className="h-3 w-24" />
              </div>
            ))}
          </div>
        </div>
        <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-3">
          <Skeleton className="h-4 w-44" />
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton
                key={`rev-sk-${i.toString()}`}
                className="h-32 w-full rounded-[var(--radius-control)]"
              />
            ))}
          </div>
        </div>
        <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-2">
          <div className="flex items-center justify-between pb-1">
            <Skeleton className="h-7 w-48 rounded-[var(--radius-control)]" />
            <Skeleton className="h-7 w-32 rounded-[var(--radius-control)]" />
          </div>
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={`stmt-sk-${i.toString()}`} className="h-8 w-full" />
          ))}
        </div>
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-8 text-center text-xs text-[var(--text-muted)]">
        暂未获取到 {symbol} 的财报数据（部分 ETF 或未上市标的无三表数据）。
      </div>
    );
  }

  const bundle = periodMode === "quarterly" ? data.quarterly : data.annual;
  const periods =
    stmtKind === "income"
      ? bundle.income_periods
      : stmtKind === "balance"
        ? bundle.balance_periods
        : bundle.cashflow_periods;
  const rows =
    stmtKind === "income"
      ? bundle.income_rows
      : stmtKind === "balance"
        ? bundle.balance_rows
        : bundle.cashflow_rows;

  const maxRevenue = Math.max(
    1,
    ...data.revenue_trend.map((p) => (p.revenue && p.revenue > 0 ? p.revenue : 0)),
  );

  return (
    <div className="space-y-6">
      {/* 1. 近 8 季 EPS 实际 vs 预期 */}
      <section className="rounded-[var(--radius-card)] border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] p-5">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold">季度 EPS 实际 vs 华尔街预期（Beat / Miss）</h2>
            <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
              近 10 期已披露与待披露季度财报每股收益对比
            </p>
          </div>
        </div>

        {data.eps_quarters.length === 0 ? (
          <div className="py-6 text-center text-xs text-[var(--text-muted)]">
            暂无季度 EPS 预期对比数据
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                  <th className="py-2 text-left font-medium">报告日期</th>
                  <th className="py-2 text-right font-medium">一致预期 EPS</th>
                  <th className="py-2 text-right font-medium">实际 EPS</th>
                  <th className="py-2 text-right font-medium">超预期幅度</th>
                  <th className="py-2 text-right font-medium">判定</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {data.eps_quarters.map((q) => {
                  const statusBadge =
                    q.status === "beat"
                      ? { label: "超预期 Beat", cls: "bg-[var(--up-bg)] text-[var(--up)]" }
                      : q.status === "miss"
                        ? { label: "不及预期 Miss", cls: "bg-[var(--down-bg)] text-[var(--down)]" }
                        : q.status === "upcoming"
                          ? { label: "待披露", cls: "bg-amber-500/15 text-amber-500" }
                          : {
                              label: q.status === "meet" ? "符合预期" : "已披露",
                              cls: "bg-[var(--bg-elevated)] text-[var(--text-muted)]",
                            };
                  return (
                    <tr key={q.date} className="hover:bg-[var(--bg-hover)]">
                      <td className="py-2 font-mono">{q.date}</td>
                      <td className="py-2 text-right font-num">
                        {q.eps_estimate !== null && q.eps_estimate !== undefined
                          ? `${q.eps_estimate.toFixed(2)}`
                          : "—"}
                      </td>
                      <td className="py-2 text-right font-num font-medium">
                        {q.eps_actual !== null && q.eps_actual !== undefined
                          ? `${q.eps_actual.toFixed(2)}`
                          : "—"}
                      </td>
                      <td
                        className={`py-2 text-right font-num font-medium ${
                          q.surprise_pct !== null && q.surprise_pct !== undefined
                            ? q.surprise_pct >= 0
                              ? "text-[var(--up)]"
                              : "text-[var(--down)]"
                            : "text-[var(--text-muted)]"
                        }`}
                      >
                        {q.surprise_pct !== null && q.surprise_pct !== undefined
                          ? `${q.surprise_pct >= 0 ? "+" : ""}${q.surprise_pct.toFixed(2)}%`
                          : "—"}
                      </td>
                      <td className="py-2 text-right">
                        <span
                          className={`inline-block rounded px-2 py-0.5 text-[11px] font-medium ${statusBadge.cls}`}
                        >
                          {statusBadge.label}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 2. 季度营收与利润率趋势 */}
      <section className="rounded-[var(--radius-card)] border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] p-5">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold">季度营收与三大盈利能力趋势</h2>
            <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
              营业总收入柱状图 + 毛利率 / 营业利润率 / 净利率
            </p>
          </div>
        </div>

        {data.revenue_trend.length === 0 ? (
          <div className="py-6 text-center text-xs text-[var(--text-muted)]">
            暂无季度营收趋势数据
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
            {data.revenue_trend.map((pt) => {
              const heightPct =
                pt.revenue && pt.revenue > 0
                  ? Math.max(12, Math.round((pt.revenue / maxRevenue) * 100))
                  : 8;
              return (
                <div
                  key={pt.period}
                  className="flex flex-col justify-between rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3"
                >
                  <div className="text-[10px] font-mono text-[var(--text-muted)]">{pt.period}</div>
                  <div className="my-3 flex h-24 items-end">
                    <div
                      className="w-full rounded-t bg-[var(--accent-brand)]/80 transition-all"
                      style={{ height: `${heightPct}%` }}
                      title={`营收: ${formatMoney(pt.revenue)}`}
                    />
                  </div>
                  <div className="space-y-1 text-[11px]">
                    <div className="font-num font-semibold">{formatMoney(pt.revenue)}</div>
                    <div className="flex justify-between text-[10px] text-[var(--text-muted)]">
                      <span>毛利</span>
                      <span className="font-num">
                        {pt.gross_margin_pct !== null && pt.gross_margin_pct !== undefined
                          ? `${pt.gross_margin_pct.toFixed(1)}%`
                          : "—"}
                      </span>
                    </div>
                    <div className="flex justify-between text-[10px] text-[var(--text-muted)]">
                      <span>营业</span>
                      <span className="font-num">
                        {pt.operating_margin_pct !== null && pt.operating_margin_pct !== undefined
                          ? `${pt.operating_margin_pct.toFixed(1)}%`
                          : "—"}
                      </span>
                    </div>
                    <div className="flex justify-between text-[10px] text-[var(--text-muted)]">
                      <span>净利</span>
                      <span className="font-num">
                        {pt.net_margin_pct !== null && pt.net_margin_pct !== undefined
                          ? `${pt.net_margin_pct.toFixed(1)}%`
                          : "—"}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 3. 三大财务报表 */}
      <section className="rounded-[var(--radius-card)] border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] p-5">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ["income", "利润表"],
                ["balance", "资产负债表"],
                ["cashflow", "现金流量表"],
              ] as const
            ).map(([k, label]) => (
              <FilterPill
                key={k}
                label={label}
                active={stmtKind === k}
                onClick={() => setStmtKind(k)}
              />
            ))}
          </div>

          <SegmentedTabs
            size="sm"
            value={periodMode}
            onChange={setPeriodMode}
            items={[
              { key: "quarterly", label: "按季度" },
              { key: "annual", label: "按年度" },
            ]}
          />
        </div>

        {rows.length === 0 ? (
          <div className="py-8 text-center text-xs text-[var(--text-muted)]">暂无该报表数据</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                  <th className="py-2 pr-4 text-left font-medium">财务科目</th>
                  {periods.map((p) => (
                    <th key={p} className="py-2 px-2 text-right font-mono font-medium">
                      {p}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {rows.map((r) => (
                  <tr key={r.key} className="hover:bg-[var(--bg-hover)]">
                    <td className="py-2.5 pr-4 font-medium whitespace-nowrap">
                      <div>{r.label_cn}</div>
                      <div className="text-[10px] text-[var(--text-muted)]">{r.key}</div>
                    </td>
                    {r.values.map((v, idx) => (
                      <td
                        key={`${r.key}-${periods[idx] ?? idx}`}
                        className="py-2.5 px-2 text-right font-num whitespace-nowrap"
                      >
                        {formatMoney(v, r.key)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
