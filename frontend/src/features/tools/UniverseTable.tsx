import type { ScreenerFilterOption, ScreenerItem } from "@/features/tools/api";
import {
  CLOSE_COL_HINT,
  ClosePriceFallback,
  ExtSessionTag,
  MaPointCell,
  MaStrip,
  PrevCloseCell,
  PriceCell,
  Range52Cell,
  SessionChangeCell,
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
import { InfiniteScrollSentinel } from "@/shared/components/InfiniteScrollSentinel";
import {
  type UsMarketSession,
  compareNullableNumbers,
  extSessionLabel,
  formatPrice,
  formatSignedPct,
  resolveQuoteSession,
  sessionChangeSortValue,
} from "@/shared/lib/format";
import { useUrlParam } from "@/shared/lib/urlState";
import { useUsMarketSession } from "@/shared/lib/useUsMarketSession";
import { Check, ChevronDown, RotateCcw, Search, SlidersHorizontal, X } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";

type PresetKey = "all" | "pullback_e20" | "strong_trend" | "bear_trend" | "deep_oversold";

type ScopeKey = "all" | "equity" | "etf";
type LeaderKey = "all" | "only";
type CapKey = "all" | "mega" | "large" | "mid" | "small";
type MaDir = "any" | "above" | "below";
type DdKey = "all" | "shallow" | "moderate" | "deep" | "crushed";
type VolKey = "all" | "surge" | "mild" | "normal" | "dry";
type RangeKey = "all" | "high" | "mid" | "low";
type RsKey = "all" | "outperform" | "underperform";
type ChgKey = "all" | "up_5" | "up_2" | "move_3" | "down_2" | "down_5";
type SortKey =
  | "market_cap"
  | "change_pct"
  | "ext_change_pct"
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
  leader: LeaderKey;
  aiStage: string;
  sector: string;
  cap: CapKey;
  ema20: MaDir;
  ma50: MaDir;
  ma200: MaDir;
  dd: DdKey;
  vol: VolKey;
  range: RangeKey;
  rs: RsKey;
  chg: ChgKey;
}

const INITIAL_FILTERS: FilterState = {
  preset: "all",
  scope: "all",
  leader: "all",
  aiStage: "all",
  sector: "all",
  cap: "all",
  ema20: "any",
  ma50: "any",
  ma200: "any",
  dd: "all",
  vol: "all",
  range: "all",
  rs: "all",
  chg: "all",
};

const PRESETS: { key: Exclude<PresetKey, "all">; label: string; hint: string }[] = [
  {
    key: "pullback_e20",
    label: "回踩 E20",
    hint: "RS > 0 且 E20 偏离 0~+5% 且 ADX ≥ 20 且 RSI 45~65",
  },
  {
    key: "strong_trend",
    label: "多头强趋势",
    hint: "RS > +5% 且现价站上 EMA20 与 MA50 且 ADX ≥ 25",
  },
  {
    key: "bear_trend",
    label: "空头强趋势",
    hint: "RS < -5% 且现价跌破 EMA20 与 MA50 且 ADX ≥ 25",
  },
  { key: "deep_oversold", label: "深跌超卖", hint: "52W 回撤 ≤ -30% 且 RSI < 35" },
];

const SCOPES: { key: ScopeKey; label: string }[] = [
  { key: "all", label: "全池" },
  { key: "equity", label: "正股" },
  { key: "etf", label: "ETF" },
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

const CHG_BUCKETS: { key: ChgKey; label: string }[] = [
  { key: "up_5", label: "大涨 ≥ +5%" },
  { key: "up_2", label: "上涨 ≥ +2%" },
  { key: "move_3", label: "异动 |≥ 3%|" },
  { key: "down_2", label: "下跌 ≤ -2%" },
  { key: "down_5", label: "大跌 ≤ -5%" },
];

const SORT_OPTIONS: { key: SortKey; label: string; defaultDir: "asc" | "desc" }[] = [
  { key: "market_cap", label: "总市值", defaultDir: "desc" },
  { key: "change_pct", label: "今日涨跌", defaultDir: "desc" },
  { key: "ext_change_pct", label: "盘前/盘后涨跌", defaultDir: "desc" },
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
    case "bear_trend":
      return (
        rs !== null &&
        rs < -5 &&
        ema20 !== null &&
        item.price < ema20 &&
        ma50 !== null &&
        item.price < ma50 &&
        adx !== null &&
        adx >= 25
      );
    case "deep_oversold":
      return item.drawdown_52w_pct <= -30 && rsi !== null && rsi < 35;
    default:
      return true;
  }
}

function matchesScope(item: ScreenerItem, f: FilterState): boolean {
  if (f.scope === "etf" && !item.is_etf) return false;
  if (f.scope === "equity" && item.is_etf) return false;
  if (f.leader === "only" && !item.is_core_leader) return false;
  if (f.aiStage !== "all") {
    if (!item.ai_chain_stage_key) return false;
    if (f.aiStage !== "any_ai" && item.ai_chain_stage_key !== f.aiStage) return false;
  }
  if (f.sector !== "all") {
    if (f.sector === UNCLASSIFIED_SECTOR) {
      if (item.sector_key) return false;
    } else if (item.sector_key !== f.sector) {
      return false;
    }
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

function matchesMa(item: ScreenerItem, f: FilterState): boolean {
  if (f.ema20 !== "any") {
    const ema20 = num(item.ema20);
    if (ema20 === null) return false;
    if (f.ema20 === "above" ? item.price < ema20 : item.price >= ema20) return false;
  }
  if (f.ma50 !== "any") {
    const ma50 = num(item.ma50);
    if (ma50 === null) return false;
    if (f.ma50 === "above" ? item.price < ma50 : item.price >= ma50) return false;
  }
  if (f.ma200 !== "any") {
    const ma200 = num(item.ma200);
    if (ma200 === null) return false;
    if (f.ma200 === "above" ? item.price < ma200 : item.price >= ma200) return false;
  }
  return true;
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

function matchesChg(item: ScreenerItem, chg: ChgKey): boolean {
  if (chg === "all") return true;
  if (item.change_pct === null || item.change_pct === undefined) return false;
  if (chg === "up_5") return item.change_pct >= 5;
  if (chg === "up_2") return item.change_pct >= 2;
  if (chg === "move_3") return Math.abs(item.change_pct) >= 3;
  if (chg === "down_2") return item.change_pct <= -2;
  return item.change_pct <= -5;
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
    matchesMa(item, f) &&
    matchesDrawdown(item, f.dd) &&
    matchesVol(item, f.vol) &&
    matchesRange(item, f.range) &&
    matchesRs(item, f.rs) &&
    matchesChg(item, f.chg)
  );
}

function sortValue(item: ScreenerItem, key: SortKey, session: UsMarketSession): number | null {
  if (key === "ext_change_pct") return sessionChangeSortValue(item, session);
  if (key === "market_cap") return num(item.market_cap);
  if (key === "vol_ratio") return num(item.vol_ratio);
  return num(item[key as Exclude<SortKey, "ext_change_pct">] as number | null | undefined);
}

function FilterDropdown({
  label,
  activeLabel,
  isOpen,
  onToggle,
  onClear,
  children,
}: {
  label: string;
  activeLabel?: string;
  isOpen: boolean;
  onToggle: () => void;
  onClear?: () => void;
  children: ReactNode;
}) {
  const active = Boolean(activeLabel);
  return (
    <div className="relative shrink-0">
      <div
        className={`inline-flex items-center rounded-lg border text-[11px] transition-colors ${
          active
            ? "border-[var(--accent-brand)]/40 bg-[var(--accent-brand)]/10 text-[var(--accent-brand)] font-medium"
            : "border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
        }`}
      >
        <button
          type="button"
          onClick={onToggle}
          className="inline-flex items-center gap-1 px-2.5 h-7 whitespace-nowrap"
        >
          <span>{active ? `${label}: ${activeLabel}` : label}</span>
          <ChevronDown className="w-3 h-3 opacity-70" />
        </button>
        {active && onClear && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onClear();
            }}
            aria-label={`清除${label}`}
            className="pr-2 pl-0.5 h-7 inline-flex items-center hover:opacity-75"
          >
            <X className="w-3 h-3" />
          </button>
        )}
      </div>
      {isOpen && (
        <div className="absolute left-0 top-full mt-1.5 z-30 min-w-[200px] max-w-[280px] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-xl p-1.5 space-y-0.5">
          {children}
        </div>
      )}
    </div>
  );
}

function DropdownOption({
  label,
  count,
  selected,
  onClick,
}: {
  label: string;
  count?: number;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-full flex items-center justify-between gap-3 px-2.5 py-1.5 rounded-lg text-[11px] text-left transition-colors ${
        selected
          ? "bg-[var(--accent-brand)]/12 text-[var(--accent-brand)] font-medium"
          : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
      }`}
    >
      <span className="truncate">{label}</span>
      <span className="flex items-center gap-1.5 shrink-0">
        {count !== undefined && (
          <span className="font-num text-[10px] text-[var(--text-muted)]">{count}</span>
        )}
        {selected && <Check className="w-3 h-3" />}
      </span>
    </button>
  );
}

export function UniverseTable({
  items,
  aiStages: _aiStages,
  sectors,
  onPeek,
}: {
  items: ScreenerItem[];
  aiStages: ScreenerFilterOption[];
  sectors: ScreenerFilterOption[];
  onPeek: (symbol: string) => void;
}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const filters: FilterState = useMemo(
    () => ({
      preset: ["all", "pullback_e20", "strong_trend", "bear_trend", "deep_oversold"].includes(
        searchParams.get("preset") ?? "",
      )
        ? (searchParams.get("preset") as PresetKey)
        : INITIAL_FILTERS.preset,
      scope: ["all", "equity", "etf"].includes(searchParams.get("scope") ?? "")
        ? (searchParams.get("scope") as ScopeKey)
        : INITIAL_FILTERS.scope,
      leader: (searchParams.get("leader") as LeaderKey) ?? INITIAL_FILTERS.leader,
      aiStage: searchParams.get("aiStage") ?? INITIAL_FILTERS.aiStage,
      sector: searchParams.get("sector") ?? INITIAL_FILTERS.sector,
      cap: (searchParams.get("cap") as CapKey) ?? INITIAL_FILTERS.cap,
      ema20: (searchParams.get("ema20") as MaDir) ?? INITIAL_FILTERS.ema20,
      ma50: (searchParams.get("ma50") as MaDir) ?? INITIAL_FILTERS.ma50,
      ma200: (searchParams.get("ma200") as MaDir) ?? INITIAL_FILTERS.ma200,
      dd: (searchParams.get("dd") as DdKey) ?? INITIAL_FILTERS.dd,
      vol: (searchParams.get("vol") as VolKey) ?? INITIAL_FILTERS.vol,
      range: (searchParams.get("range") as RangeKey) ?? INITIAL_FILTERS.range,
      rs: (searchParams.get("rs") as RsKey) ?? INITIAL_FILTERS.rs,
      chg: (searchParams.get("chg") as ChgKey) ?? INITIAL_FILTERS.chg,
    }),
    [searchParams],
  );
  const setFilters = useCallback(
    (updater: FilterState | ((prev: FilterState) => FilterState)) => {
      const next = typeof updater === "function" ? updater(filters) : updater;
      setSearchParams(
        (prev) => {
          const p = new URLSearchParams(prev);
          for (const k of Object.keys(INITIAL_FILTERS) as (keyof FilterState)[]) {
            if (!next[k] || next[k] === INITIAL_FILTERS[k]) {
              p.delete(k);
            } else {
              p.set(k, next[k]);
            }
          }
          return p;
        },
        { replace: true },
      );
    },
    [filters, setSearchParams],
  );
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const session = useUsMarketSession();
  const isExt = session !== "regular";
  const extLabel = extSessionLabel(session);
  const [query, setQuery] = useUrlParam<string>("q", "");
  const [sort, setSort] = useUrlParam<SortKey>("sort", "market_cap");
  const [sortDir, setSortDir] = useUrlParam<"asc" | "desc">("dir", "desc", ["asc", "desc"]);
  const [visibleCount, setVisibleCount] = useState(20);
  const toolbarRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      if (toolbarRef.current && !toolbarRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenMenu(null);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [openMenu]);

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
    setVisibleCount(20);
  };

  const resetFilters = () => {
    setFilters(INITIAL_FILTERS);
    setQuery("");
    setSort("market_cap");
    setSortDir("desc");
    setVisibleCount(20);
    setOpenMenu(null);
  };

  const isDirty = useMemo(
    () => JSON.stringify(filters) !== JSON.stringify(INITIAL_FILTERS) || query.trim().length > 0,
    [filters, query],
  );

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
      leaderOnly: apply({ leader: "only" }),
      anyAi: apply({ aiStage: "any_ai" }),
      cap: bucket(CAP_BUCKETS, "cap"),
      dd: bucket(DD_BUCKETS, "dd"),
      vol: bucket(VOL_BUCKETS, "vol"),
      range: bucket(RANGE_BUCKETS, "range"),
      rs: bucket(RS_BUCKETS, "rs"),
      chg: bucket(CHG_BUCKETS, "chg"),
    };
  }, [items, filters]);

  const presetCounts = facetCounts.preset;
  const scopeCounts = facetCounts.scope;
  const capCounts = facetCounts.cap;
  const ddCounts = facetCounts.dd;
  const volCounts = facetCounts.vol;
  const rangeCounts = facetCounts.range;
  const rsCounts = facetCounts.rs;
  const chgCounts = facetCounts.chg;

  const rows = useMemo(() => {
    const q = query.trim().toUpperCase();
    const list = items.filter((item) => {
      if (!matchesAll(item, filters)) return false;
      if (!q) return true;
      return (
        item.symbol.toUpperCase().includes(q) ||
        item.name.toUpperCase().includes(q) ||
        item.sector_cn.toUpperCase().includes(q) ||
        (item.ai_chain_stage_cn?.toUpperCase().includes(q) ?? false) ||
        (item.ai_chain_subsector_cn?.toUpperCase().includes(q) ?? false)
      );
    });

    return [...list].sort((a, b) => {
      const av = sortValue(a, sort, session);
      const bv = sortValue(b, sort, session);
      return compareNullableNumbers(av, bv, sortDir, () => a.symbol.localeCompare(b.symbol));
    });
  }, [items, filters, query, sort, sortDir, session]);

  const visibleRows = rows.slice(0, visibleCount);

  const toggleSort = (key: SortKey) => {
    const option = SORT_OPTIONS.find((o) => o.key === key);
    const nextDir: "asc" | "desc" =
      sort === key ? (sortDir === "desc" ? "asc" : "desc") : (option?.defaultDir ?? "desc");
    setSearchParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        if (key === "market_cap") p.delete("sort");
        else p.set("sort", key);
        if (nextDir === "desc") p.delete("dir");
        else p.set("dir", nextDir);
        return p;
      },
      { replace: true },
    );
  };

  const sortProps = { current: sort, dir: sortDir, onSort: toggleSort };

  const maSummary = [
    filters.ema20 !== "any" ? `E20${filters.ema20 === "above" ? "↑" : "↓"}` : null,
    filters.ma50 !== "any" ? `MA50${filters.ma50 === "above" ? "↑" : "↓"}` : null,
    filters.ma200 !== "any" ? `MA200${filters.ma200 === "above" ? "↑" : "↓"}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const capActiveLabel =
    filters.cap === "all" ? undefined : CAP_BUCKETS.find((b) => b.key === filters.cap)?.label;
  const ddActiveLabel =
    filters.dd === "all" ? undefined : DD_BUCKETS.find((b) => b.key === filters.dd)?.label;
  const volActiveLabel =
    filters.vol === "all" ? undefined : VOL_BUCKETS.find((b) => b.key === filters.vol)?.label;
  const rangeActiveLabel =
    filters.range === "all" ? undefined : RANGE_BUCKETS.find((b) => b.key === filters.range)?.label;
  const rsActiveLabel =
    filters.rs === "all" ? undefined : RS_BUCKETS.find((b) => b.key === filters.rs)?.label;
  const chgActiveLabel =
    filters.chg === "all" ? undefined : CHG_BUCKETS.find((b) => b.key === filters.chg)?.label;
  const sectorActiveLabel =
    filters.sector === "all" ? undefined : sectors.find((s) => s.key === filters.sector)?.label;

  return (
    <div className="space-y-3">
      <div
        ref={toolbarRef}
        className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 space-y-2.5"
      >
        {/* Row 1: 范围切换 + 一键战术预设（默认低调灰，激活才高亮） + 搜索 */}
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div className="flex w-full min-w-0 flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center">
            {/* Scope segmented control */}
            <div className="inline-flex w-full items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-0.5 sm:w-auto">
              {SCOPES.map((s) => {
                const active = filters.scope === s.key;
                return (
                  <button
                    key={s.key}
                    type="button"
                    onClick={() =>
                      patch({
                        scope: s.key,
                        ...(s.key === "etf"
                          ? { leader: "all", aiStage: "all", sector: "all" }
                          : {}),
                      })
                    }
                    className={`flex flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-md px-2.5 py-1.5 text-[11px] transition-colors sm:flex-none sm:justify-start sm:py-1 ${
                      active
                        ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] font-medium border border-[var(--border-subtle)]"
                        : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                    }`}
                  >
                    <span>{s.label}</span>
                    <span className="font-num text-[10px] opacity-70">{scopeCounts[s.key]}</span>
                  </button>
                );
              })}
            </div>

            <div className="hidden sm:block h-4 w-px bg-[var(--border-subtle)]" />

            {/* Tactical Presets — quiet until toggled */}
            <div className="-mx-1 flex flex-nowrap items-center gap-1 overflow-x-auto px-1 no-scrollbar sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
              <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--text-muted)] mr-0.5 hidden md:inline" />
              {PRESETS.map((p) => {
                const active = filters.preset === p.key;
                return (
                  <button
                    key={p.key}
                    type="button"
                    title={p.hint}
                    onClick={() => patch({ preset: active ? "all" : p.key })}
                    className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 py-1.5 text-[11px] transition-colors sm:py-1 ${
                      active
                        ? "border-[var(--accent-brand)] bg-[var(--accent-brand)] text-white font-medium"
                        : "border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <span>{p.label}</span>
                    <span
                      className={`font-num text-[10px] ${active ? "text-white/80" : "text-[var(--text-muted)]"}`}
                    >
                      {presetCounts[p.key]}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-2 px-2.5 h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 focus-within:border-[var(--accent-brand)] w-full sm:w-52">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
            <input
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setVisibleCount(20);
              }}
              placeholder="代码 / 名称 / 赛道..."
              className="flex-1 bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none min-w-0"
            />
          </div>
        </div>

        {/* Row 2: Linear-style compact dropdown filters + match count */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]">
          <div className="-mx-1 flex flex-nowrap items-center gap-1.5 overflow-x-auto px-1 no-scrollbar sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
            {filters.scope !== "etf" && (
              <>
                <button
                  type="button"
                  onClick={() => patch({ leader: filters.leader === "only" ? "all" : "only" })}
                  className={`inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-[11px] transition-colors ${
                    filters.leader === "only"
                      ? "border-[var(--accent-brand)]/40 bg-[var(--accent-brand)]/10 text-[var(--accent-brand)] font-medium"
                      : "border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                  }`}
                >
                  <span>核心龙头</span>
                  <span className="font-num text-[10px] opacity-75">{facetCounts.leaderOnly}</span>
                </button>

                <FilterDropdown
                  label="赛道"
                  activeLabel={sectorActiveLabel}
                  isOpen={openMenu === "sector"}
                  onToggle={() => setOpenMenu((m) => (m === "sector" ? null : "sector"))}
                  onClear={() => patch({ sector: "all" })}
                >
                  <div className="max-h-72 overflow-y-auto space-y-0.5">
                    <DropdownOption
                      label="全部赛道"
                      selected={filters.sector === "all"}
                      onClick={() => {
                        patch({ sector: "all" });
                        setOpenMenu(null);
                      }}
                    />
                    {curatedSectors.map((sec) => (
                      <DropdownOption
                        key={sec.key}
                        label={sec.label}
                        count={sec.count}
                        selected={filters.sector === sec.key}
                        onClick={() => {
                          patch({ sector: sec.key });
                          setOpenMenu(null);
                        }}
                      />
                    ))}
                    {gicsSectors.length > 0 && (
                      <div className="pt-1 mt-1 border-t border-[var(--border-subtle)]">
                        <div className="px-2.5 py-1 text-[10px] text-[var(--text-muted)]">
                          GICS 大类
                        </div>
                        {gicsSectors.map((sec) => (
                          <DropdownOption
                            key={sec.key}
                            label={sec.label}
                            count={sec.count}
                            selected={filters.sector === sec.key}
                            onClick={() => {
                              patch({ sector: sec.key });
                              setOpenMenu(null);
                            }}
                          />
                        ))}
                        {unclassifiedSector && (
                          <DropdownOption
                            label="未分类"
                            count={unclassifiedSector.count}
                            selected={filters.sector === UNCLASSIFIED_SECTOR}
                            onClick={() => {
                              patch({ sector: UNCLASSIFIED_SECTOR });
                              setOpenMenu(null);
                            }}
                          />
                        )}
                      </div>
                    )}
                  </div>
                </FilterDropdown>
              </>
            )}

            <FilterDropdown
              label="市值"
              activeLabel={capActiveLabel}
              isOpen={openMenu === "cap"}
              onToggle={() => setOpenMenu((m) => (m === "cap" ? null : "cap"))}
              onClear={() => patch({ cap: "all" })}
            >
              {CAP_BUCKETS.map((b) => (
                <DropdownOption
                  key={b.key}
                  label={b.label}
                  count={capCounts[b.key]}
                  selected={filters.cap === b.key}
                  onClick={() => {
                    patch({ cap: b.key });
                    setOpenMenu(null);
                  }}
                />
              ))}
            </FilterDropdown>

            <FilterDropdown
              label="均线"
              activeLabel={maSummary || undefined}
              isOpen={openMenu === "ma"}
              onToggle={() => setOpenMenu((m) => (m === "ma" ? null : "ma"))}
              onClear={() => patch({ ema20: "any", ma50: "any", ma200: "any" })}
            >
              <div className="p-1.5 space-y-2 w-[220px]">
                {(
                  [
                    { key: "ema20", label: "EMA20" },
                    { key: "ma50", label: "MA50" },
                    { key: "ma200", label: "MA200" },
                  ] as const
                ).map((ma) => (
                  <div key={ma.key} className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-num text-[var(--text-secondary)] w-12">
                      {ma.label}
                    </span>
                    <div className="inline-flex rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5 text-[10px]">
                      {(
                        [
                          { dir: "any", text: "不限" },
                          { dir: "above", text: "站上" },
                          { dir: "below", text: "跌破" },
                        ] as const
                      ).map((opt) => {
                        const active = filters[ma.key] === opt.dir;
                        return (
                          <button
                            key={opt.dir}
                            type="button"
                            onClick={() => patch({ [ma.key]: opt.dir })}
                            className={`px-2 py-0.5 rounded transition-colors ${
                              active
                                ? "bg-[var(--accent-brand)] text-white font-medium"
                                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                            }`}
                          >
                            {opt.text}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </FilterDropdown>

            <FilterDropdown
              label="回撤"
              activeLabel={ddActiveLabel}
              isOpen={openMenu === "dd"}
              onToggle={() => setOpenMenu((m) => (m === "dd" ? null : "dd"))}
              onClear={() => patch({ dd: "all" })}
            >
              {DD_BUCKETS.map((b) => (
                <DropdownOption
                  key={b.key}
                  label={b.label}
                  count={ddCounts[b.key]}
                  selected={filters.dd === b.key}
                  onClick={() => {
                    patch({ dd: b.key });
                    setOpenMenu(null);
                  }}
                />
              ))}
            </FilterDropdown>

            <FilterDropdown
              label="量能"
              activeLabel={volActiveLabel}
              isOpen={openMenu === "vol"}
              onToggle={() => setOpenMenu((m) => (m === "vol" ? null : "vol"))}
              onClear={() => patch({ vol: "all" })}
            >
              {VOL_BUCKETS.map((b) => (
                <DropdownOption
                  key={b.key}
                  label={b.label}
                  count={volCounts[b.key]}
                  selected={filters.vol === b.key}
                  onClick={() => {
                    patch({ vol: b.key });
                    setOpenMenu(null);
                  }}
                />
              ))}
            </FilterDropdown>

            <FilterDropdown
              label="RS 强弱"
              activeLabel={rsActiveLabel}
              isOpen={openMenu === "rs"}
              onToggle={() => setOpenMenu((m) => (m === "rs" ? null : "rs"))}
              onClear={() => patch({ rs: "all" })}
            >
              {RS_BUCKETS.map((b) => (
                <DropdownOption
                  key={b.key}
                  label={b.label}
                  count={rsCounts[b.key]}
                  selected={filters.rs === b.key}
                  onClick={() => {
                    patch({ rs: b.key });
                    setOpenMenu(null);
                  }}
                />
              ))}
            </FilterDropdown>

            <FilterDropdown
              label="52W 位置"
              activeLabel={rangeActiveLabel}
              isOpen={openMenu === "range"}
              onToggle={() => setOpenMenu((m) => (m === "range" ? null : "range"))}
              onClear={() => patch({ range: "all" })}
            >
              {RANGE_BUCKETS.map((b) => (
                <DropdownOption
                  key={b.key}
                  label={b.label}
                  count={rangeCounts[b.key]}
                  selected={filters.range === b.key}
                  onClick={() => {
                    patch({ range: b.key });
                    setOpenMenu(null);
                  }}
                />
              ))}
            </FilterDropdown>

            <FilterDropdown
              label="涨跌幅"
              activeLabel={chgActiveLabel}
              isOpen={openMenu === "chg"}
              onToggle={() => setOpenMenu((m) => (m === "chg" ? null : "chg"))}
              onClear={() => patch({ chg: "all" })}
            >
              {CHG_BUCKETS.map((b) => (
                <DropdownOption
                  key={b.key}
                  label={b.label}
                  count={chgCounts[b.key]}
                  selected={filters.chg === b.key}
                  onClick={() => {
                    patch({ chg: b.key });
                    setOpenMenu(null);
                  }}
                />
              ))}
            </FilterDropdown>
          </div>

          <div className="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
            <span>
              命中{" "}
              <span className="font-num text-[var(--text-primary)] font-semibold">
                {rows.length}
              </span>{" "}
              / {items.length} 只
            </span>
            {isDirty && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 hover:bg-[var(--bg-hover)] text-[11px] text-[var(--text-secondary)] transition-colors"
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
                    <th className="pb-2 pl-1 pr-2 font-medium whitespace-nowrap w-[148px]">标的</th>
                    <th className="pb-2 px-2 font-medium text-right whitespace-nowrap w-[96px]">
                      现价
                    </th>
                    {isExt ? (
                      <>
                        <SortTh
                          field="ext_change_pct"
                          label={`${extLabel}涨跌`}
                          title={`按${extLabel}涨跌排序（暂无成交沉底）`}
                          className="w-[88px]"
                          {...sortProps}
                        />
                        <SortTh
                          field="change_pct"
                          label="收盘"
                          title="按收盘涨跌幅排序"
                          hint={CLOSE_COL_HINT}
                          className="w-[90px]"
                          {...sortProps}
                        />
                      </>
                    ) : (
                      <SortTh
                        field="change_pct"
                        label="今日涨跌"
                        title="按今日涨跌排序"
                        className="w-[88px]"
                        {...sortProps}
                      />
                    )}
                    <SortTh
                      field="ret_1m_pct"
                      label="30 日走势"
                      align="center"
                      className="w-[100px]"
                      {...sortProps}
                    />
                    <SortTh
                      field="drawdown_52w_pct"
                      label="52W 区间 / 回撤"
                      align="center"
                      className="w-[124px]"
                      {...sortProps}
                    />
                    <th
                      className="pb-2 px-2 font-medium text-right whitespace-nowrap w-[78px]"
                      title="50 日均线与偏离度"
                    >
                      MA50
                    </th>
                    <th
                      className="pb-2 px-2 font-medium text-right whitespace-nowrap w-[78px]"
                      title="200 日均线与偏离度"
                    >
                      MA200
                    </th>
                    <th
                      className="pb-2 px-2 font-medium text-right whitespace-nowrap w-[144px]"
                      title="相对强弱 RS · EMA20 偏离 · ADX · RSI"
                    >
                      RS → E20 → ADX → RSI
                    </th>
                    <SortTh
                      field="vol_ratio"
                      label="量能比"
                      align="center"
                      className="w-[74px]"
                      {...sortProps}
                    />
                    <SortTh
                      field="market_cap"
                      label="市值"
                      className="w-[78px] pl-1 pr-1"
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
                        <PriceCell item={item} session={session} />
                      </td>

                      <td className="py-2.5 px-2">
                        <SessionChangeCell item={item} session={session} />
                      </td>

                      {isExt && (
                        <td className="py-2.5 px-2">
                          <PrevCloseCell item={item} session={session} />
                        </td>
                      )}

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
                <div
                  key={item.symbol}
                  role="button"
                  tabIndex={0}
                  onClick={() => onPeek(item.symbol)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onPeek(item.symbol);
                    }
                  }}
                  className="w-full cursor-pointer space-y-2.5 rounded-lg px-1 py-3.5 text-left transition-colors hover:bg-[var(--bg-hover)]/50 active:bg-[var(--bg-hover)]/70"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <WatchStar symbol={item.symbol} />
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
                      {(() => {
                        const v = resolveQuoteSession(item, session);
                        return (
                          <>
                            {v.isCloseFallback ? (
                              <ClosePriceFallback
                                price={v.prevClosePrice}
                                className="text-[14px] leading-none"
                              />
                            ) : (
                              <div className="text-[17px] font-semibold tracking-tight leading-none">
                                ${formatPrice(v.displayPrice)}
                                {v.hasExt && v.extSession && (
                                  <ExtSessionTag session={v.extSession} />
                                )}
                              </div>
                            )}
                            <div>
                              <span
                                className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-medium tabular-nums ${pctBadgeClass(v.displayChangePct)}`}
                              >
                                {formatSignedPct(v.displayChangePct)}
                              </span>
                            </div>
                            {isExt && (
                              <div className="text-[10px] leading-tight whitespace-nowrap text-[var(--text-muted)]">
                                昨收{" "}
                                <span className="text-[var(--text-secondary)]">
                                  ${formatPrice(v.prevClosePrice)}
                                </span>{" "}
                                <span className={pctTextClass(v.prevCloseChangePct)}>
                                  ({formatSignedPct(v.prevCloseChangePct)})
                                </span>
                              </div>
                            )}
                          </>
                        );
                      })()}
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
                </div>
              ))}
            </div>

            <InfiniteScrollSentinel
              visibleCount={visibleCount}
              totalCount={rows.length}
              step={20}
              onLoadMore={() => setVisibleCount((c) => c + 20)}
            />
          </>
        )}
      </div>
    </div>
  );
}
