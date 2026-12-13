import type { ScreenerItem } from "@/features/tools/api";
import {
  MaStrip,
  PriceCell,
  Range52Cell,
  RangeBar,
  WatchStar,
  formatCap,
  pctBadgeClass,
  pctTextClass,
  signalBadgeClass,
  volRatioLabel,
  volRatioTone,
} from "@/features/tools/cells";
import { Sparkline } from "@/shared/components/Sparkline";
import { formatPrice, formatSignedPct } from "@/shared/lib/format";
import { ArrowDown, ArrowUp, ArrowUpDown, Search } from "lucide-react";
import { useMemo, useState } from "react";

type LeaderFilter = "all" | "above_ma50" | "below_ma50" | "deep_drawdown";
type LeaderSort =
  | "rank"
  | "change_pct"
  | "ma50"
  | "ma200"
  | "ema20"
  | "drawdown_52w_pct"
  | "dist_ema20_pct"
  | "dist_ma50_pct"
  | "dist_ma200_pct"
  | "ret_1m_pct"
  | "vol_ratio";

const FILTER_LABELS: { key: LeaderFilter; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "above_ma50", label: "站上 MA50" },
  { key: "below_ma50", label: "跌破 MA50" },
  { key: "deep_drawdown", label: "回撤 >25%" },
];

function matchesFilter(item: ScreenerItem, filter: LeaderFilter): boolean {
  const distMa50 = item.dist_ma50_pct;
  if (filter === "above_ma50") return distMa50 !== null && distMa50 !== undefined && distMa50 >= 0;
  if (filter === "below_ma50") return distMa50 !== null && distMa50 !== undefined && distMa50 < 0;
  if (filter === "deep_drawdown") return item.drawdown_52w_pct <= -25;
  return true;
}

function sortValue(item: ScreenerItem, sort: LeaderSort): number {
  if (sort === "rank") return item.core_leader_rank ?? 999;
  const raw = item[sort];
  return raw === null || raw === undefined ? Number.NaN : Number(raw);
}

function PointCell({ value }: { value: number | null | undefined }) {
  if (value === null || value === undefined) {
    return <span className="text-[var(--text-muted)]">—</span>;
  }
  return <span className="font-num text-[var(--text-primary)]">{value.toFixed(2)}</span>;
}

/** 均线一格两行：点位在上、偏离在下，和「市场总览 · 点位表」同一语法 */
function LevelCell({
  point,
  dist,
}: {
  point: number | null | undefined;
  dist: number | null | undefined;
}) {
  return (
    <td className="py-2.5 px-2 text-right whitespace-nowrap font-num">
      <div className="leading-tight">
        <PointCell value={point} />
      </div>
      <div className={`text-[10px] leading-tight ${pctTextClass(dist)}`}>
        {formatSignedPct(dist)}
      </div>
    </td>
  );
}

function SortTh({
  field,
  label,
  align = "right",
  current,
  dir,
  onSort,
  title,
  className = "",
}: {
  field: LeaderSort;
  label: string;
  align?: "right" | "center" | "left";
  current: LeaderSort;
  dir: "asc" | "desc";
  onSort: (field: LeaderSort) => void;
  title?: string;
  className?: string;
}) {
  return (
    <th
      className={`pb-2 px-1.5 font-medium whitespace-nowrap ${align === "right" ? "text-right" : align === "center" ? "text-center" : "text-left"} ${className}`}
    >
      <button
        type="button"
        title={title ?? `按${label}排序`}
        onClick={() => onSort(field)}
        className={`group inline-flex items-center gap-1 hover:text-[var(--text-primary)] transition-colors ${
          align === "right" ? "justify-end" : "justify-center"
        }`}
      >
        <span>{label}</span>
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

export function KeyLevelsTab({
  leaders,
  onPeek,
}: {
  leaders: ScreenerItem[];
  onPeek: (symbol: string) => void;
}) {
  const [filter, setFilter] = useState<LeaderFilter>("all");
  const [sort, setSort] = useState<LeaderSort>("rank");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [query, setQuery] = useState("");

  const filterCounts = useMemo(() => {
    const counts: Record<LeaderFilter, number> = {
      all: leaders.length,
      above_ma50: 0,
      below_ma50: 0,
      deep_drawdown: 0,
    };
    for (const item of leaders) {
      if (matchesFilter(item, "above_ma50")) counts.above_ma50 += 1;
      if (matchesFilter(item, "below_ma50")) counts.below_ma50 += 1;
      if (matchesFilter(item, "deep_drawdown")) counts.deep_drawdown += 1;
    }
    return counts;
  }, [leaders]);

  const rows = useMemo(() => {
    const q = query.trim().toUpperCase();
    const list = leaders.filter((item) => {
      if (!matchesFilter(item, filter)) return false;
      if (!q) return true;
      return item.symbol.toUpperCase().includes(q) || item.name.toUpperCase().includes(q);
    });

    const mult = sortDir === "desc" ? -1 : 1;
    return [...list].sort((a, b) => {
      const av = sortValue(a, sort);
      const bv = sortValue(b, sort);
      // Nulls always sink to the bottom regardless of direction.
      if (Number.isNaN(av) && Number.isNaN(bv)) return 0;
      if (Number.isNaN(av)) return 1;
      if (Number.isNaN(bv)) return -1;
      if (av === bv) return (a.core_leader_rank ?? 999) - (b.core_leader_rank ?? 999);
      return (av - bv) * mult;
    });
  }, [leaders, filter, query, sort, sortDir]);

  const stats = useMemo(() => {
    if (!rows.length) return { aboveE20: 0, aboveMa50: 0, avgDrawdown: 0 };
    const aboveE20 = rows.filter(
      (i) => i.dist_ema20_pct !== null && i.dist_ema20_pct !== undefined && i.dist_ema20_pct >= 0,
    ).length;
    const aboveMa50 = rows.filter(
      (i) => i.dist_ma50_pct !== null && i.dist_ma50_pct !== undefined && i.dist_ma50_pct >= 0,
    ).length;
    const avgDrawdown = rows.reduce((acc, i) => acc + i.drawdown_52w_pct, 0) / rows.length;
    return { aboveE20, aboveMa50, avgDrawdown };
  }, [rows]);

  const toggleSort = (next: LeaderSort) => {
    if (sort === next) {
      setSortDir((d) => (d === "desc" ? "asc" : "desc"));
      return;
    }
    setSort(next);
    // 点位类默认「谁最高」在前；偏离/回撤类默认「谁最惨」在前
    const worstFirst: LeaderSort[] = [
      "drawdown_52w_pct",
      "dist_ema20_pct",
      "dist_ma50_pct",
      "dist_ma200_pct",
    ];
    setSortDir(worstFirst.includes(next) ? "asc" : "desc");
  };

  const sortProps = { current: sort, dir: sortDir, onSort: toggleSort };

  return (
    <div className="space-y-3">
      {/* Toolbar: 4 极简过滤 + 搜索 */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 rounded-lg border border-[var(--border-subtle)] p-0.5 bg-[var(--bg-canvas)]/70 text-xs lg:flex-nowrap">
            {FILTER_LABELS.map(({ key, label }) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`px-3 py-1.5 rounded-md whitespace-nowrap transition-colors flex items-center gap-1.5 ${
                  filter === key
                    ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] font-medium shadow-sm"
                    : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                }`}
              >
                <span>{label}</span>
                <span className="font-num text-[10px] opacity-70">{filterCounts[key]}</span>
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 px-3 h-9 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 focus-within:border-[var(--accent-brand)] w-full sm:w-56">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="过滤代码 / 名称..."
              className="flex-1 bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none min-w-0"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-2.5 border-t border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)] font-num">
          <span className="text-[var(--text-secondary)]">
            命中 <span className="text-[var(--text-primary)] font-medium">{rows.length}</span> /{" "}
            {leaders.length} 只风向标
          </span>
          <span>
            站上 EMA20{" "}
            <span className="text-[var(--text-primary)]">
              {stats.aboveE20}/{rows.length}
            </span>
          </span>
          <span>
            站上 MA50{" "}
            <span className="text-[var(--text-primary)]">
              {stats.aboveMa50}/{rows.length}
            </span>
          </span>
          <span>
            距 52W 高点均回撤{" "}
            <span className={pctTextClass(stats.avgDrawdown)}>
              {formatSignedPct(stats.avgDrawdown)}
            </span>
          </span>
          <span className="ml-auto hidden lg:inline">点击表头排序 · 点击整行看点位速览</span>
        </div>
      </div>

      {/* Table */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 lg:p-4">
        {rows.length === 0 ? (
          <div className="py-14 text-center text-xs text-[var(--text-muted)]">
            当前过滤条件下没有命中的核心龙头，换个过滤条件试试。
          </div>
        ) : (
          <>
            {/* Desktop: flat columnar level sheet */}
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-xs table-fixed">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)] text-left">
                    <SortTh
                      field="rank"
                      label="标的"
                      align="left"
                      className="w-[198px] pl-1"
                      {...sortProps}
                    />
                    <SortTh
                      field="change_pct"
                      label="现价"
                      title="按今日涨跌排序"
                      className="w-[102px] px-2"
                      {...sortProps}
                    />
                    <SortTh
                      field="ret_1m_pct"
                      label="近 30 日走势"
                      align="center"
                      className="w-[150px] px-2"
                      {...sortProps}
                    />
                    <SortTh
                      field="drawdown_52w_pct"
                      label="52W 区间 / 回撤"
                      align="center"
                      className="w-[180px] px-3"
                      {...sortProps}
                    />
                    <SortTh
                      field="dist_ema20_pct"
                      label="EMA20"
                      title="按偏离 EMA20 排序"
                      className="w-[84px] px-2"
                      {...sortProps}
                    />
                    <SortTh
                      field="dist_ma50_pct"
                      label="MA50"
                      title="按偏离 50 日均线排序"
                      className="w-[88px] px-2"
                      {...sortProps}
                    />
                    <SortTh
                      field="dist_ma200_pct"
                      label="MA200"
                      title="按偏离 200 日均线排序"
                      className="w-[92px] px-2"
                      {...sortProps}
                    />
                    <SortTh
                      field="vol_ratio"
                      label="量能比"
                      align="center"
                      className="w-[86px] px-2"
                      {...sortProps}
                    />
                    <th className="pb-2 pl-2 pr-1 font-medium text-right whitespace-nowrap w-[92px]">
                      市值
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {rows.map((item) => (
                    <tr
                      key={item.symbol}
                      tabIndex={0}
                      onClick={() => onPeek(item.symbol)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") onPeek(item.symbol);
                      }}
                      className="hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
                    >
                      <td className="py-2.5 pl-1 pr-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <WatchStar symbol={item.symbol} />
                          <span className="font-num font-semibold text-[13px] text-[var(--text-primary)] tracking-tight">
                            {item.symbol}
                          </span>
                        </div>
                        <div className="text-[10px] text-[var(--text-muted)] truncate mt-0.5">
                          {item.ai_chain_subsector_cn ?? item.sector_cn}
                        </div>
                      </td>

                      <td className="py-2.5 px-2">
                        <PriceCell item={item} />
                      </td>

                      <td className="py-2.5 px-2">
                        <div className="flex flex-col items-center gap-0.5 w-full">
                          <Sparkline
                            data={item.sparkline_30d}
                            positive={(item.ret_1m_pct ?? item.change_pct ?? 0) >= 0}
                            width={140}
                            height={24}
                            className="w-full h-[24px]"
                          />
                          <span className={`text-[10px] font-num ${pctTextClass(item.ret_1m_pct)}`}>
                            {formatSignedPct(item.ret_1m_pct)}
                          </span>
                        </div>
                      </td>

                      <td className="py-2.5 px-3">
                        <Range52Cell item={item} />
                      </td>
                      <LevelCell point={item.ema20} dist={item.dist_ema20_pct} />
                      <LevelCell point={item.ma50} dist={item.dist_ma50_pct} />
                      <LevelCell point={item.ma200} dist={item.dist_ma200_pct} />

                      <td className="py-2.5 px-2 text-center">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-num font-medium ${volRatioTone(item.vol_ratio)}`}
                          title={volRatioLabel(item.vol_ratio)}
                        >
                          {item.vol_ratio !== null && item.vol_ratio !== undefined
                            ? `${item.vol_ratio.toFixed(2)}x`
                            : "—"}
                        </span>
                      </td>

                      <td className="py-2.5 pl-2 pr-1 text-right">
                        <span className="text-[var(--text-secondary)] font-num">
                          {formatCap(item.market_cap)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile: editorial level card */}
            <div className="lg:hidden divide-y divide-[var(--border-subtle)]/70">
              {rows.map((item) => (
                <button
                  key={item.symbol}
                  type="button"
                  onClick={() => onPeek(item.symbol)}
                  className="w-full text-left py-4 px-1 space-y-3.5 active:opacity-80 transition-opacity"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-num text-[15px] font-semibold tracking-tight text-[var(--text-primary)]">
                          {item.symbol}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${signalBadgeClass(item.signal_kind)}`}
                        >
                          {item.signal_label}
                        </span>
                        {item.vol_ratio !== null && item.vol_ratio !== undefined && (
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-num font-medium ${volRatioTone(item.vol_ratio)}`}
                          >
                            {item.vol_ratio.toFixed(2)}x
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] truncate">
                        {item.ai_chain_subsector_cn ?? item.sector_cn} ·{" "}
                        {formatCap(item.market_cap)}
                      </div>
                    </div>

                    <div className="text-right shrink-0 space-y-1">
                      <div className="text-[17px] font-semibold tracking-tight leading-none">
                        ${formatPrice(item.price)}
                      </div>
                      <div>
                        <span
                          className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-medium tabular-nums ${pctBadgeClass(item.change_pct)}`}
                        >
                          {formatSignedPct(item.change_pct)}
                        </span>
                      </div>
                      {item.ext_price !== null && item.ext_price !== undefined && (
                        <div className="text-[10px] leading-tight whitespace-nowrap">
                          <span className="text-amber-600 dark:text-amber-400">
                            {item.ext_session === "pre" ? "盘前" : "盘后"}
                          </span>{" "}
                          <span className="text-[var(--text-secondary)]">
                            {formatPrice(item.ext_price)}
                          </span>{" "}
                          <span className={pctTextClass(item.ext_change_pct)}>
                            {formatSignedPct(item.ext_change_pct)}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* 走势与 52W 滑轨等长并排，滑轨不再横贯整行 */}
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-1">
                      <Sparkline
                        data={item.sparkline_30d}
                        positive={(item.ret_1m_pct ?? item.change_pct ?? 0) >= 0}
                        width={140}
                        height={32}
                        className="w-full h-[32px]"
                      />
                      <div className="text-[10px] font-num text-[var(--text-muted)] text-center">
                        30日{" "}
                        <span className={pctTextClass(item.ret_1m_pct)}>
                          {formatSignedPct(item.ret_1m_pct)}
                        </span>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="flex h-[32px] items-center">
                        <RangeBar
                          pos={item.range_52w_pos_pct}
                          className="h-1.5 w-full"
                          dotClass="w-3 h-3"
                        />
                      </div>
                      <div className="flex items-baseline justify-between gap-2 text-[10px] font-num">
                        <span className="text-[var(--text-muted)]">
                          {formatPrice(item.low_52w)}–{formatPrice(item.high_52w)}
                        </span>
                        <span className={`font-medium ${pctTextClass(item.drawdown_52w_pct)}`}>
                          {formatSignedPct(item.drawdown_52w_pct)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <MaStrip item={item} />
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
