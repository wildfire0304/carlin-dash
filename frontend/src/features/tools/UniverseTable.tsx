import type { ScreenerFilterOption, ScreenerItem } from "@/features/tools/api";
import {
  MaPointCell,
  MaStrip,
  PriceCell,
  Range52Cell,
  SignalQuad,
  SortTh,
  SparkCell,
  WatchStar,
  formatCap,
  pctBadgeClass,
  pctTextClass,
  signalBadgeClass,
  volRatioLabel,
  volRatioTone,
} from "@/features/tools/cells";
import { formatPrice, formatSignedPct } from "@/shared/lib/format";
import { ChevronDown, ChevronUp, RotateCcw, Search, SlidersHorizontal } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";

type PresetKey =
  | "all"
  | "pullback_e20"
  | "strong_trend"
  | "volume_surge"
  | "below_ma50"
  | "deep_oversold";

type ScopeKey = "all" | "core" | "ai_chain" | "theme";
type CapKey = "all" | "mega" | "large" | "mid" | "small";
type MaKey =
  | "all"
  | "above_ema20"
  | "below_ema20"
  | "above_ma50"
  | "below_ma50"
  | "above_ma200"
  | "below_ma200";
type DdKey = "all" | "shallow" | "moderate" | "deep" | "crushed";
type VolKey = "all" | "surge" | "mild" | "normal" | "dry";
type RangeKey = "all" | "high" | "mid" | "low";
type RsKey = "all" | "outperform" | "underperform";
type SortKey =
  | "market_cap"
  | "change_pct"
  | "ret_1m_pct"
  | "rs_vs_qqq_1m"
  | "drawdown_52w_pct"
  | "vol_ratio"
  | "dist_ema20_pct"
  | "dist_ma50_pct"
  | "dist_ma200_pct";

interface FilterState {
  preset: PresetKey;
  scope: ScopeKey;
  aiStage: string;
  sector: string;
  cap: CapKey;
  ma: MaKey;
  dd: DdKey;
  vol: VolKey;
  range: RangeKey;
  rs: RsKey;
}

const INITIAL_FILTERS: FilterState = {
  preset: "all",
  scope: "all",
  aiStage: "all",
  sector: "all",
  cap: "all",
  ma: "all",
  dd: "all",
  vol: "all",
  range: "all",
  rs: "all",
};

const PRESETS: { key: PresetKey; label: string; hint: string }[] = [
  { key: "all", label: "全部标的", hint: "不做任何战术过滤" },
  {
    key: "pullback_e20",
    label: "回踩 E20 买点",
    hint: "RS > 0 且 E20 偏离 0~+5% 且 ADX ≥ 20 且 RSI 45~65",
  },
  { key: "strong_trend", label: "强趋势龙头", hint: "RS > +5% 且站上 EMA20 与 MA50 且 ADX ≥ 25" },
  { key: "volume_surge", label: "明显放量", hint: "近期量能比 ≥ 1.5x" },
  { key: "below_ma50", label: "跌破 MA50 预警", hint: "现价低于 MA50" },
  { key: "deep_oversold", label: "深跌超卖观察", hint: "52W 回撤 ≤ -30% 且 RSI < 35" },
];

const SCOPES: { key: ScopeKey; label: string }[] = [
  { key: "all", label: "全池" },
  { key: "core", label: "核心龙头" },
  { key: "ai_chain", label: "AI 产业链" },
  { key: "theme", label: "主题赛道" },
];

// Mirrors backend `domain/taxonomy.py`: curated seed keys are bare, GICS fallbacks
// carry this prefix, and symbols with neither land in the unclassified bucket.
const GICS_PREFIX = "gics_";
const UNCLASSIFIED_SECTOR = "unclassified";

const CAP_BUCKETS: { key: CapKey; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "mega", label: "巨头 ≥$500B" },
  { key: "large", label: "大盘 $100–500B" },
  { key: "mid", label: "中盘 $20–100B" },
  { key: "small", label: "小盘 <$20B" },
];

const MA_BUCKETS: { key: MaKey; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "above_ema20", label: "站上 EMA20" },
  { key: "below_ema20", label: "跌破 EMA20" },
  { key: "above_ma50", label: "站上 MA50" },
  { key: "below_ma50", label: "跌破 MA50" },
  { key: "above_ma200", label: "站上 MA200" },
  { key: "below_ma200", label: "跌破 MA200" },
];

const DD_BUCKETS: { key: DdKey; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "shallow", label: "0~-10%" },
  { key: "moderate", label: "-10~-25%" },
  { key: "deep", label: "-25~-40%" },
  { key: "crushed", label: "深跌 <-40%" },
];

const VOL_BUCKETS: { key: VolKey; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "surge", label: "≥1.5x 明显放量" },
  { key: "mild", label: "1.2–1.5x 温和放量" },
  { key: "normal", label: "0.8–1.2x 常态" },
  { key: "dry", label: "<0.8x 缩量" },
];

const RANGE_BUCKETS: { key: RangeKey; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "high", label: "高位 ≥80%" },
  { key: "mid", label: "中位 40–80%" },
  { key: "low", label: "低位 <40%" },
];

const RS_BUCKETS: { key: RsKey; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "outperform", label: "跑赢 QQQ >+3%" },
  { key: "underperform", label: "跑输 QQQ <-3%" },
];

const SORT_OPTIONS: { key: SortKey; label: string; defaultDir: "asc" | "desc" }[] = [
  { key: "market_cap", label: "总市值", defaultDir: "desc" },
  { key: "change_pct", label: "今日涨跌", defaultDir: "desc" },
  { key: "ret_1m_pct", label: "近 1 月收益", defaultDir: "desc" },
  { key: "rs_vs_qqq_1m", label: "相对强弱 RS", defaultDir: "desc" },
  { key: "drawdown_52w_pct", label: "52W 回撤", defaultDir: "asc" },
  { key: "vol_ratio", label: "量能比", defaultDir: "desc" },
  { key: "dist_ema20_pct", label: "距 EMA20 偏离", defaultDir: "asc" },
  { key: "dist_ma50_pct", label: "距 MA50 偏离", defaultDir: "asc" },
  { key: "dist_ma200_pct", label: "距 MA200 偏离", defaultDir: "asc" },
];

function num(val: number | null | undefined): number | null {
  return val === null || val === undefined ? null : Number(val);
}

function matchesPreset(item: ScreenerItem, preset: PresetKey): boolean {
  const rs = num(item.rs_vs_qqq_1m);
  const e20 = num(item.dist_ema20_pct);
  const adx = num(item.adx14);
  const rsi = num(item.rsi14);
  const vol = num(item.vol_ratio);
  const ma50 = num(item.ma50);
  const ema20 = num(item.ema20);

  switch (preset) {
    case "pullback_e20":
      return (
        rs !== null &&
        rs > 0 &&
        e20 !== null &&
        e20 >= 0 &&
        e20 <= 5 &&
        adx !== null &&
        adx >= 20 &&
        rsi !== null &&
        rsi >= 45 &&
        rsi <= 65
      );
    case "strong_trend":
      return (
        rs !== null &&
        rs > 5 &&
        ema20 !== null &&
        item.price > ema20 &&
        ma50 !== null &&
        item.price > ma50 &&
        adx !== null &&
        adx >= 25
      );
    case "volume_surge":
      return vol !== null && vol >= 1.5;
    case "below_ma50":
      return ma50 !== null && item.price < ma50;
    case "deep_oversold":
      return item.drawdown_52w_pct <= -30 && rsi !== null && rsi < 35;
    default:
      return true;
  }
}

function matchesScope(item: ScreenerItem, f: FilterState): boolean {
  if (f.scope === "core") return item.is_core_leader;
  if (f.scope === "ai_chain") {
    if (!item.ai_chain_stage_key) return false;
    return f.aiStage === "all" || item.ai_chain_stage_key === f.aiStage;
  }
  if (f.scope === "theme") {
    if (f.sector === UNCLASSIFIED_SECTOR) return !item.sector_key;
    if (!item.sector_key) return false;
    return f.sector === "all" || item.sector_key === f.sector;
  }
  return true;
}

function matchesCap(item: ScreenerItem, key: CapKey): boolean {
  if (key === "all") return true;
  const cap = num(item.market_cap);
  if (cap === null || cap <= 0) return false;
  if (key === "mega") return cap >= 5e11;
  if (key === "large") return cap >= 1e11 && cap < 5e11;
  if (key === "mid") return cap >= 2e10 && cap < 1e11;
  return cap < 2e10;
}

function matchesMa(item: ScreenerItem, key: MaKey): boolean {
  if (key === "all") return true;
  const ema20 = num(item.ema20);
  const ma50 = num(item.ma50);
  const ma200 = num(item.ma200);
  if (key === "above_ema20") return ema20 !== null && item.price >= ema20;
  if (key === "below_ema20") return ema20 !== null && item.price < ema20;
  if (key === "above_ma50") return ma50 !== null && item.price >= ma50;
  if (key === "below_ma50") return ma50 !== null && item.price < ma50;
  if (key === "above_ma200") return ma200 !== null && item.price >= ma200;
  return ma200 !== null && item.price < ma200;
}

function matchesDrawdown(item: ScreenerItem, key: DdKey): boolean {
  const dd = item.drawdown_52w_pct;
  if (key === "shallow") return dd >= -10;
  if (key === "moderate") return dd >= -25 && dd < -10;
  if (key === "deep") return dd >= -40 && dd < -25;
  if (key === "crushed") return dd < -40;
  return true;
}

function matchesVol(item: ScreenerItem, key: VolKey): boolean {
  if (key === "all") return true;
  const vol = num(item.vol_ratio);
  if (vol === null) return false;
  if (key === "surge") return vol >= 1.5;
  if (key === "mild") return vol >= 1.2 && vol < 1.5;
  if (key === "normal") return vol >= 0.8 && vol < 1.2;
  return vol < 0.8;
}

function matchesRange(item: ScreenerItem, key: RangeKey): boolean {
  if (key === "all") return true;
  const pos = item.range_52w_pos_pct;
  if (key === "high") return pos >= 80;
  if (key === "mid") return pos >= 40 && pos < 80;
  return pos < 40;
}

function matchesRs(item: ScreenerItem, key: RsKey): boolean {
  if (key === "all") return true;
  const rs = num(item.rs_vs_qqq_1m);
  if (rs === null) return false;
  if (key === "outperform") return rs > 3;
  return rs < -3;
}

function matchesAll(item: ScreenerItem, f: FilterState): boolean {
  return (
    matchesPreset(item, f.preset) &&
    matchesScope(item, f) &&
    matchesCap(item, f.cap) &&
    matchesMa(item, f.ma) &&
    matchesDrawdown(item, f.dd) &&
    matchesVol(item, f.vol) &&
    matchesRange(item, f.range) &&
    matchesRs(item, f.rs)
  );
}

function sortValue(item: ScreenerItem, key: SortKey): number {
  if (key === "market_cap") return num(item.market_cap) ?? Number.NaN;
  if (key === "vol_ratio") return num(item.vol_ratio) ?? Number.NaN;
  const raw = num(item[key] as number | null | undefined);
  return raw ?? Number.NaN;
}

function Pill({
  label,
  count,
  active,
  onClick,
  title,
}: {
  label: string;
  count?: number;
  active: boolean;
  onClick: () => void;
  title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={`px-2.5 py-1 rounded-md text-[11px] whitespace-nowrap transition-colors flex items-center gap-1.5 ${
        active
          ? "bg-[var(--accent-brand)] text-white font-medium"
          : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
      }`}
    >
      <span>{label}</span>
      {count !== undefined && (
        <span
          className={`font-num text-[10px] ${active ? "text-white/80" : "text-[var(--text-muted)]"}`}
        >
          {count}
        </span>
      )}
    </button>
  );
}

function BucketRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2 py-1">
      <span className="w-16 shrink-0 text-[11px] text-[var(--text-muted)]">{label}</span>
      <div className="flex flex-wrap items-center gap-1">{children}</div>
    </div>
  );
}

export function UniverseTable({
  items,
  aiStages,
  sectors,
  onPeek,
}: {
  items: ScreenerItem[];
  aiStages: ScreenerFilterOption[];
  sectors: ScreenerFilterOption[];
  onPeek: (symbol: string) => void;
}) {
  const [filters, setFilters] = useState<FilterState>(INITIAL_FILTERS);
  const [moreOpen, setMoreOpen] = useState(false);
  const [bucketsOpen, setBucketsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("market_cap");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [visibleCount, setVisibleCount] = useState(60);

  const curatedSectors = useMemo(
    () => sectors.filter((s) => !s.key.startsWith(GICS_PREFIX) && s.key !== UNCLASSIFIED_SECTOR),
    [sectors],
  );
  const gicsSectors = useMemo(
    () => sectors.filter((s) => s.key.startsWith(GICS_PREFIX)),
    [sectors],
  );
  const unclassifiedSector = sectors.find((s) => s.key === UNCLASSIFIED_SECTOR);

  const patch = (next: Partial<FilterState>) => {
    setFilters((prev) => ({ ...prev, ...next }));
    setVisibleCount(60);
  };

  const resetFilters = () => {
    setFilters(INITIAL_FILTERS);
    setQuery("");
    setSort("market_cap");
    setSortDir("desc");
    setVisibleCount(60);
  };

  const isDirty = useMemo(
    () => JSON.stringify(filters) !== JSON.stringify(INITIAL_FILTERS) || query.trim().length > 0,
    [filters, query],
  );

  /**
   * Faceted counts: every option is counted with all *other* dimensions still
   * applied, so each pill tells you how many rows you would actually get.
   */
  const facetCounts = useMemo(() => {
    const apply = (override: Partial<FilterState>) =>
      items.reduce(
        (acc, item) => (matchesAll(item, { ...filters, ...override }) ? acc + 1 : acc),
        0,
      );
    const bucket = <K extends string>(options: { key: K }[], dim: keyof FilterState) => {
      const out: Record<string, number> = {};
      for (const option of options) out[option.key] = apply({ [dim]: option.key });
      return out;
    };
    return {
      preset: bucket(PRESETS, "preset"),
      scope: bucket(SCOPES, "scope"),
      cap: bucket(CAP_BUCKETS, "cap"),
      ma: bucket(MA_BUCKETS, "ma"),
      dd: bucket(DD_BUCKETS, "dd"),
      vol: bucket(VOL_BUCKETS, "vol"),
      range: bucket(RANGE_BUCKETS, "range"),
      rs: bucket(RS_BUCKETS, "rs"),
    };
  }, [items, filters]);

  const presetCounts = facetCounts.preset;
  const scopeCounts = facetCounts.scope;
  const capCounts = facetCounts.cap;
  const maCounts = facetCounts.ma;
  const ddCounts = facetCounts.dd;
  const volCounts = facetCounts.vol;
  const rangeCounts = facetCounts.range;
  const rsCounts = facetCounts.rs;

  const rows = useMemo(() => {
    const q = query.trim().toUpperCase();
    const list = items.filter((item) => {
      if (!matchesAll(item, filters)) return false;
      if (!q) return true;
      return item.symbol.toUpperCase().includes(q) || item.name.toUpperCase().includes(q);
    });

    const mult = sortDir === "desc" ? -1 : 1;
    return [...list].sort((a, b) => {
      const av = sortValue(a, sort);
      const bv = sortValue(b, sort);
      if (Number.isNaN(av) && Number.isNaN(bv)) return a.symbol.localeCompare(b.symbol);
      if (Number.isNaN(av)) return 1;
      if (Number.isNaN(bv)) return -1;
      if (av === bv) return a.symbol.localeCompare(b.symbol);
      return (av - bv) * mult;
    });
  }, [items, filters, query, sort, sortDir]);

  const visibleRows = rows.slice(0, visibleCount);

  const toggleSort = (key: SortKey) => {
    if (sort === key) {
      setSortDir((d) => (d === "desc" ? "asc" : "desc"));
      return;
    }
    const option = SORT_OPTIONS.find((o) => o.key === key);
    setSort(key);
    setSortDir(option?.defaultDir ?? "desc");
  };

  const sortProps = { current: sort, dir: sortDir, onSort: toggleSort };

  const activePreset = PRESETS.find((p) => p.key === filters.preset);

  const activeBucketCount = [
    filters.scope !== "all",
    filters.aiStage !== "all",
    filters.sector !== "all",
    filters.cap !== "all",
    filters.ma !== "all",
    filters.dd !== "all",
    filters.vol !== "all",
    filters.range !== "all",
    filters.rs !== "all",
  ].filter(Boolean).length;

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 space-y-3">
        {/* 一键战术预设 */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-muted)] mr-1">
            <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--accent-brand)]" />
            战术预设
          </span>
          {PRESETS.map((p) => (
            <Pill
              key={p.key}
              label={p.label}
              count={presetCounts[p.key]}
              active={filters.preset === p.key}
              title={p.hint}
              onClick={() => patch({ preset: p.key })}
            />
          ))}
          <button
            type="button"
            onClick={() => setBucketsOpen((v) => !v)}
            className="lg:hidden ml-auto inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)]"
          >
            <SlidersHorizontal className="w-3 h-3" />
            <span>分桶筛选</span>
            {activeBucketCount > 0 && (
              <span className="font-num text-[10px] px-1 rounded bg-[var(--accent-brand)] text-white">
                {activeBucketCount}
              </span>
            )}
            {bucketsOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </button>
        </div>

        <div
          className={`${bucketsOpen ? "block" : "hidden"} lg:block pt-2.5 border-t border-[var(--border-subtle)] space-y-0.5`}
        >
          {/* 范围 */}
          <BucketRow label="范围">
            {SCOPES.map((s) => (
              <Pill
                key={s.key}
                label={s.label}
                count={scopeCounts[s.key]}
                active={filters.scope === s.key}
                onClick={() => patch({ scope: s.key, aiStage: "all", sector: "all" })}
              />
            ))}
          </BucketRow>

          {filters.scope === "ai_chain" && (
            <BucketRow label="产业链">
              <Pill
                label="全部环节"
                active={filters.aiStage === "all"}
                onClick={() => patch({ aiStage: "all" })}
              />
              {aiStages.map((stage) => (
                <Pill
                  key={stage.key}
                  label={stage.label}
                  count={stage.count}
                  active={filters.aiStage === stage.key}
                  onClick={() => patch({ aiStage: stage.key })}
                />
              ))}
            </BucketRow>
          )}

          {filters.scope === "theme" && (
            <>
              <BucketRow label="主题赛道">
                <Pill
                  label="全部赛道"
                  active={filters.sector === "all"}
                  onClick={() => patch({ sector: "all" })}
                />
                {curatedSectors.map((sec) => (
                  <Pill
                    key={sec.key}
                    label={sec.label}
                    count={sec.count}
                    active={filters.sector === sec.key}
                    onClick={() => patch({ sector: sec.key })}
                  />
                ))}
              </BucketRow>
              <BucketRow label="GICS 大类">
                {gicsSectors.map((sec) => (
                  <Pill
                    key={sec.key}
                    label={sec.label}
                    count={sec.count}
                    active={filters.sector === sec.key}
                    onClick={() => patch({ sector: sec.key })}
                  />
                ))}
                {unclassifiedSector && (
                  <Pill
                    label="未分类"
                    count={unclassifiedSector.count}
                    active={filters.sector === UNCLASSIFIED_SECTOR}
                    onClick={() => patch({ sector: UNCLASSIFIED_SECTOR })}
                  />
                )}
              </BucketRow>
            </>
          )}

          <BucketRow label="市值">
            {CAP_BUCKETS.map((b) => (
              <Pill
                key={b.key}
                label={b.label}
                count={capCounts[b.key]}
                active={filters.cap === b.key}
                onClick={() => patch({ cap: b.key })}
              />
            ))}
          </BucketRow>

          <BucketRow label="均线位置">
            {MA_BUCKETS.map((b) => (
              <Pill
                key={b.key}
                label={b.label}
                count={maCounts[b.key]}
                active={filters.ma === b.key}
                onClick={() => patch({ ma: b.key })}
              />
            ))}
          </BucketRow>

          <BucketRow label="52W 回撤">
            {DD_BUCKETS.map((b) => (
              <Pill
                key={b.key}
                label={b.label}
                count={ddCounts[b.key]}
                active={filters.dd === b.key}
                onClick={() => patch({ dd: b.key })}
              />
            ))}
          </BucketRow>

          <BucketRow label="近期量能">
            {VOL_BUCKETS.map((b) => (
              <Pill
                key={b.key}
                label={b.label}
                count={volCounts[b.key]}
                active={filters.vol === b.key}
                onClick={() => patch({ vol: b.key })}
              />
            ))}
          </BucketRow>
        </div>

        {/* 更多筛选 */}
        <div className="pt-2 border-t border-[var(--border-subtle)]">
          <button
            type="button"
            onClick={() => setMoreOpen((v) => !v)}
            className="inline-flex items-center gap-1 text-[11px] text-[var(--accent-brand)] hover:underline"
          >
            <span>{moreOpen ? "收起更多筛选" : "更多筛选（52W 区间位置 / 相对强弱）"}</span>
            {moreOpen ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>

          {moreOpen && (
            <div className="mt-1.5 space-y-0.5">
              <BucketRow label="52W 位置">
                {RANGE_BUCKETS.map((b) => (
                  <Pill
                    key={b.key}
                    label={b.label}
                    count={rangeCounts[b.key]}
                    active={filters.range === b.key}
                    onClick={() => patch({ range: b.key })}
                  />
                ))}
              </BucketRow>
              <BucketRow label="相对强弱">
                {RS_BUCKETS.map((b) => (
                  <Pill
                    key={b.key}
                    label={b.label}
                    count={rsCounts[b.key]}
                    active={filters.rs === b.key}
                    onClick={() => patch({ rs: b.key })}
                  />
                ))}
              </BucketRow>
            </div>
          )}
        </div>

        {/* 结果条 */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-[var(--border-subtle)]">
          <div className="flex items-center gap-3 text-[11px] text-[var(--text-muted)]">
            <span>
              命中{" "}
              <span className="font-num text-[var(--text-primary)] font-semibold text-sm">
                {rows.length}
              </span>{" "}
              / {items.length} 只
            </span>
            {activePreset && filters.preset !== "all" && (
              <span className="hidden sm:inline text-[var(--text-secondary)]">
                · {activePreset.hint}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto">
            <div className="flex items-center gap-2 px-3 h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 focus-within:border-[var(--accent-brand)] flex-1 sm:w-44">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
              <input
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setVisibleCount(60);
                }}
                placeholder="过滤代码 / 名称..."
                className="flex-1 bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none min-w-0"
              />
            </div>
            {isDirty && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 hover:bg-[var(--bg-hover)] text-[11px] text-[var(--text-secondary)] shrink-0 transition-colors"
              >
                <RotateCcw className="w-3 h-3" />
                <span>重置</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 结果表 */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 lg:p-4">
        {rows.length === 0 ? (
          <div className="py-14 text-center text-xs text-[var(--text-muted)]">
            没有同时满足全部条件的标的，放宽某个分桶或换一个预设试试。
          </div>
        ) : (
          <>
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-xs table-fixed">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)] text-left">
                    <th className="pb-2 pl-1 pr-2 font-medium whitespace-nowrap w-[182px]">标的</th>
                    <SortTh
                      field="change_pct"
                      label="现价"
                      title="按今日涨跌排序"
                      className="w-[104px]"
                      {...sortProps}
                    />
                    <SortTh
                      field="ret_1m_pct"
                      label="30 日走势"
                      align="center"
                      className="w-[152px]"
                      {...sortProps}
                    />
                    <SortTh
                      field="drawdown_52w_pct"
                      label="52W 区间 / 回撤"
                      align="center"
                      className="w-[184px]"
                      {...sortProps}
                    />
                    <SortTh
                      field="dist_ma50_pct"
                      label="MA50"
                      title="按偏离 50 日均线排序"
                      className="w-[94px]"
                      {...sortProps}
                    />
                    <SortTh
                      field="dist_ma200_pct"
                      label="MA200"
                      title="按偏离 200 日均线排序"
                      className="w-[98px]"
                      {...sortProps}
                    />
                    <SortTh
                      field="rs_vs_qqq_1m"
                      label="RS → E20 → ADX → RSI"
                      title="按相对强弱 RS 排序"
                      className="w-[176px]"
                      {...sortProps}
                    />
                    <SortTh
                      field="vol_ratio"
                      label="量能比"
                      align="center"
                      className="w-[90px]"
                      {...sortProps}
                    />
                    <SortTh
                      field="market_cap"
                      label="市值"
                      className="w-[94px] pl-1 pr-1"
                      {...sortProps}
                    />
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {visibleRows.map((item) => (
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
                          <span className="font-num font-semibold text-[13px] tracking-tight text-[var(--text-primary)] shrink-0">
                            {item.symbol}
                          </span>
                          {item.is_core_leader && (
                            <span className="px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-[var(--accent-brand)]/15 text-[var(--accent-brand)] shrink-0">
                              龙头
                            </span>
                          )}
                          <span
                            className={`px-1.5 py-0.5 rounded-full text-[10px] font-medium truncate ${signalBadgeClass(item.signal_kind)}`}
                          >
                            {item.signal_label}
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
                        <SparkCell item={item} stretch />
                      </td>

                      <td className="py-2.5 px-3">
                        <Range52Cell item={item} />
                      </td>

                      <MaPointCell point={item.ma50} dist={item.dist_ma50_pct} />
                      <MaPointCell point={item.ma200} dist={item.dist_ma200_pct} />

                      <td className="py-2.5 px-2 text-right">
                        <SignalQuad item={item} />
                      </td>

                      <td className="py-2.5 px-2 text-center">
                        <span
                          title={volRatioLabel(item.vol_ratio)}
                          className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-num font-medium tabular-nums ${volRatioTone(item.vol_ratio)}`}
                        >
                          {item.vol_ratio !== null && item.vol_ratio !== undefined
                            ? `${item.vol_ratio.toFixed(2)}x`
                            : "—"}
                        </span>
                      </td>

                      <td className="py-2.5 pl-2 pr-1 text-right font-num text-[var(--text-secondary)]">
                        {formatCap(item.market_cap)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile */}
            <div className="lg:hidden divide-y divide-[var(--border-subtle)]">
              {visibleRows.map((item) => (
                <button
                  key={item.symbol}
                  type="button"
                  onClick={() => onPeek(item.symbol)}
                  className="w-full text-left py-3 px-1 space-y-2 hover:bg-[var(--bg-hover)]/50 transition-colors rounded-lg"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-num font-semibold text-sm">{item.symbol}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${signalBadgeClass(item.signal_kind)}`}
                        >
                          {item.signal_label}
                        </span>
                        <span
                          title={volRatioLabel(item.vol_ratio)}
                          className={`px-2 py-0.5 rounded-full text-[10px] font-num font-medium ${volRatioTone(item.vol_ratio)}`}
                        >
                          {item.vol_ratio !== null && item.vol_ratio !== undefined
                            ? `${item.vol_ratio.toFixed(2)}x`
                            : "—"}
                        </span>
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                        {item.ai_chain_subsector_cn ?? item.sector_cn} ·{" "}
                        {formatCap(item.market_cap)}
                      </div>
                    </div>
                    <div className="text-right font-num shrink-0 space-y-1">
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

                  <div className="grid grid-cols-2 gap-4">
                    <SparkCell item={item} width={120} height={28} />
                    <div className="flex items-center">
                      <Range52Cell item={item} />
                    </div>
                  </div>

                  <MaStrip item={item} />

                  <SignalQuad item={item} align="start" cols={4} />
                </button>
              ))}
            </div>

            {visibleCount < rows.length && (
              <div className="pt-3 flex justify-center">
                <button
                  type="button"
                  onClick={() => setVisibleCount((c) => c + 80)}
                  className="px-4 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 hover:bg-[var(--bg-hover)] text-xs text-[var(--text-secondary)] transition-colors"
                >
                  再显示 {Math.min(80, rows.length - visibleCount)} 只（剩余{" "}
                  {rows.length - visibleCount} 只）
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
