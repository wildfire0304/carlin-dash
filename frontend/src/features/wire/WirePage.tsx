import { OptionFlowCard, parseOptionFlowText } from "@/features/wire/OptionFlowCard";
import {
  type DaviCard,
  type DaviDirection,
  type WireItem,
  useDaviCards,
  useSyncWireFeed,
  useTestWireAlert,
  useTriggerWireDigest,
  useUpdateWireAlertConfig,
  useWireAlertConfig,
  useWireAlertLogs,
  useWireFeed,
} from "@/features/wire/api";
import { InfiniteScrollSentinel } from "@/shared/components/InfiniteScrollSentinel";
import { SpotlightCard } from "@/shared/components/SpotlightCard";
import { formatTimestampInTz } from "@/shared/lib/format";
import { useUrlParam } from "@/shared/lib/urlState";
import { usePreferencesStore } from "@/shared/stores/preferences";
import { useWatchlistStore } from "@/shared/stores/watchlist";
import {
  Badge,
  Button,
  FilterPill,
  SearchInput,
  SegmentedTabs,
  Skeleton,
  SurfaceCard,
} from "@/shared/ui";
import {
  Bell,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  MessageSquareText,
  Radio,
  RefreshCw,
  Send,
  Users,
  X,
  XCircle,
  ZoomIn,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

type WireTab = "feed" | "tweets" | "alerts";
type CategoryFilter = "all" | "macro" | "earnings" | "sec_8k" | "rating_mover";

const CATEGORY_LABEL: Record<WireItem["category"], string> = {
  macro: "宏观",
  earnings: "财报",
  sec_8k: "SEC 8-K",
  mover: "异动",
  rating: "评级",
  news: "快讯",
};

function getDateGroupLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "更早";
  const now = new Date();
  const todayStr = now.toISOString().slice(0, 10);
  const yest = new Date(now.getTime() - 86_400_000).toISOString().slice(0, 10);
  const target = d.toISOString().slice(0, 10);
  if (target === todayStr) return "今天";
  if (target === yest) return "昨天";
  return target;
}

function splitHeadlineAndBody(text: string): { headline: string; body: string } {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length <= 1) {
    return { headline: text, body: "" };
  }
  return { headline: lines[0] ?? "", body: lines.slice(1).join("\n") };
}

export function WirePage() {
  const [searchParams] = useSearchParams();

  const [activeTab, setActiveTab] = useUrlParam<WireTab>("tab", "feed", [
    "feed",
    "tweets",
    "alerts",
  ]);
  const [category, setCategory] = useUrlParam<CategoryFilter>("cat", "all", [
    "all",
    "macro",
    "earnings",
    "sec_8k",
    "rating_mover",
  ]);
  const [wlParam, setWlParam] = useUrlParam<"0" | "1">("wl", "0", ["0", "1"]);
  const [impParam, setImpParam] = useUrlParam<"0" | "1">("imp", "0", ["0", "1"]);
  const onlyWatchlist = wlParam === "1";
  const onlyImportant = impParam === "1";
  const [searchQuery, setSearchQuery] = useUrlParam<string>("symbol", "");
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [visibleCount, setVisibleCount] = useState(20);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());

  const timezone = usePreferencesStore((s) => s.timezone);
  const watchlistSymbols = useWatchlistStore((s) => s.symbols);
  const watchlistSet = useMemo(
    () => new Set(watchlistSymbols.map((s) => s.toUpperCase())),
    [watchlistSymbols],
  );

  const [dirParam, setDirParam] = useUrlParam<"all" | DaviDirection>("dir", "all", [
    "all",
    "偏多",
    "偏空",
    "中性",
  ]);
  const feedQuery = useWireFeed(undefined, {
    limit: 300,
    refetchIntervalMs: activeTab === "feed" && autoRefresh ? 60_000 : false,
    refresh: autoRefresh,
  });
  const daviQuery = useDaviCards({
    limit: 400,
    direction: dirParam === "all" ? "" : dirParam,
    refetchIntervalMs: activeTab === "tweets" && autoRefresh ? 30_000 : false,
  });
  const daviItems = useMemo(
    () => daviQuery.data?.pages.flatMap((p) => p.items) ?? [],
    [daviQuery.data],
  );
  const syncMutation = useSyncWireFeed();

  useEffect(() => {
    const sym = searchParams.get("symbol");
    if (sym !== null) {
      setVisibleCount(20);
    }
  }, [searchParams]);

  const allItems = feedQuery.data?.items ?? [];

  const searchedItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return allItems;
    return allItems.filter(
      (item) =>
        item.text.toLowerCase().includes(q) ||
        item.symbols.some((sym) => sym.toLowerCase().includes(q)),
    );
  }, [allItems, searchQuery]);

  const isImportant = useCallback(
    (item: WireItem): boolean =>
      item.symbols.some((s) => watchlistSet.has(s)) ||
      item.category === "sec_8k" ||
      item.category === "macro" ||
      item.category === "earnings",
    [watchlistSet],
  );

  const scopedItems = useMemo(() => {
    return searchedItems.filter((item) => {
      if (onlyWatchlist && !item.symbols.some((s) => watchlistSet.has(s))) return false;
      if (onlyImportant && !isImportant(item)) return false;
      return true;
    });
  }, [searchedItems, onlyWatchlist, onlyImportant, watchlistSet, isImportant]);

  const counts = useMemo(() => {
    let important = 0;
    let watchlist = 0;
    let sec8k = 0;
    let macro = 0;
    let earnings = 0;
    let ratingMover = 0;
    for (const item of searchedItems) {
      if (isImportant(item)) important += 1;
      if (item.symbols.some((s) => watchlistSet.has(s))) watchlist += 1;
    }
    for (const item of scopedItems) {
      if (item.category === "sec_8k") sec8k += 1;
      if (item.category === "macro") macro += 1;
      if (item.category === "earnings") earnings += 1;
      if (item.category === "rating" || item.category === "mover") ratingMover += 1;
    }
    return {
      all: scopedItems.length,
      important,
      watchlist,
      sec_8k: sec8k,
      macro,
      earnings,
      rating_mover: ratingMover,
    };
  }, [searchedItems, scopedItems, watchlistSet, isImportant]);

  const filteredItems = useMemo(() => {
    return scopedItems.filter((item) => {
      switch (category) {
        case "sec_8k":
          return item.category === "sec_8k";
        case "macro":
          return item.category === "macro";
        case "earnings":
          return item.category === "earnings";
        case "rating_mover":
          return item.category === "rating" || item.category === "mover";
        default:
          return true;
      }
    });
  }, [scopedItems, category]);

  const visibleItems = useMemo(
    () => filteredItems.slice(0, visibleCount),
    [filteredItems, visibleCount],
  );

  const groupedTimeline = useMemo(() => {
    const groups: { label: string; items: WireItem[] }[] = [];
    for (const item of visibleItems) {
      const label = getDateGroupLabel(item.published_at);
      const last = groups[groups.length - 1];
      if (last && last.label === label) {
        last.items.push(item);
      } else {
        groups.push({ label, items: [item] });
      }
    }
    return groups;
  }, [visibleItems]);

  const handleSearchChange = (value: string) => {
    setSearchQuery(value);
    setVisibleCount(20);
  };

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const categoryTabs: { key: CategoryFilter; label: string; count: number }[] = [
    { key: "all", label: "全部", count: counts.all },
    { key: "macro", label: "宏观", count: counts.macro },
    { key: "earnings", label: "财报", count: counts.earnings },
    { key: "sec_8k", label: "SEC 8-K", count: counts.sec_8k },
    { key: "rating_mover", label: "评级与异动", count: counts.rating_mover },
  ];

  return (
    <div className="space-y-4">
      {/* Compact High-Density Top Toolbar (no duplicate h1) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedTabs
          value={activeTab}
          onChange={setActiveTab}
          items={[
            {
              key: "feed",
              label: "实时快讯",
              count: allItems.length,
              icon: <Radio className="h-3.5 w-3.5" />,
            },
            {
              key: "tweets",
              label: "推文速览",
              count: daviItems.length,
              icon: <MessageSquareText className="h-3.5 w-3.5" />,
            },
            {
              key: "alerts",
              label: "告警与推送",
              icon: <Bell className="h-3.5 w-3.5" />,
            },
          ]}
        />

        <div className="flex flex-wrap items-center gap-2">
          {feedQuery.data?.last_synced_at && (
            <span className="font-num text-[11px] text-[var(--text-muted)]">
              同步于 {formatTimestampInTz(feedQuery.data.last_synced_at, timezone)}
            </span>
          )}
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setAutoRefresh((v) => !v)}
            className={
              autoRefresh
                ? "border-[var(--status-ok)]/40 bg-[var(--status-ok-bg)] text-[var(--status-ok)]"
                : ""
            }
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                autoRefresh ? "bg-[var(--status-ok)] animate-pulse" : "bg-[var(--text-muted)]"
              }`}
            />
            自动增量刷新 60s
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => syncMutation.mutate()}
            disabled={syncMutation.isPending}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncMutation.isPending ? "animate-spin" : ""}`} />
            {syncMutation.isPending ? "同步中..." : "立即同步"}
          </Button>
        </div>
      </div>

      {activeTab === "feed" ? (
        <div className="space-y-4">
          {/* Orthogonal Filter Toolbar: Category Tabs | Watchlist & Important Toggles | Search */}
          <SurfaceCard
            padding="sm"
            className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between"
          >
            <div className="flex flex-wrap items-center gap-2">
              <div className="-mx-1 max-w-full overflow-x-auto px-1 no-scrollbar sm:mx-0 sm:px-0 sm:overflow-visible">
                <SegmentedTabs
                  size="sm"
                  value={category}
                  onChange={(k) => {
                    setCategory(k);
                    setVisibleCount(20);
                  }}
                  items={categoryTabs}
                />
              </div>
              <span className="hidden sm:inline-block h-4 w-px bg-[var(--border-subtle)]" />
              <div className="flex items-center gap-1.5">
                <FilterPill
                  mode="multi"
                  label="仅自选"
                  count={counts.watchlist}
                  active={onlyWatchlist}
                  onClick={() => {
                    setWlParam(onlyWatchlist ? "0" : "1");
                    setVisibleCount(20);
                  }}
                />
                <FilterPill
                  mode="multi"
                  label="只看重要"
                  count={counts.important}
                  active={onlyImportant}
                  onClick={() => {
                    setImpParam(onlyImportant ? "0" : "1");
                    setVisibleCount(20);
                  }}
                />
              </div>
            </div>

            <SearchInput
              value={searchQuery}
              onChange={handleSearchChange}
              placeholder="搜索代码 / 关键词..."
              className="w-full shrink-0 lg:w-52"
            />
          </SurfaceCard>

          {/* Swiss Precision Feed List */}
          {feedQuery.isLoading ? (
            <SurfaceCard padding="none" className="divide-y divide-[var(--border-subtle)]">
              {Array.from({ length: 6 }).map((_, i) => (
                <div
                  key={`wire-sk-${i.toString()}`}
                  className="flex gap-4 px-4 py-3.5"
                  aria-busy="true"
                >
                  <Skeleton className="h-3.5 w-11 shrink-0" />
                  <div className="flex-1 space-y-2">
                    <div className="flex items-center gap-2">
                      <Skeleton className="h-3.5 w-14" />
                      <Skeleton className="h-3.5 w-12" />
                    </div>
                    <Skeleton className="h-4 w-11/12" />
                  </div>
                </div>
              ))}
            </SurfaceCard>
          ) : visibleItems.length === 0 ? (
            <SurfaceCard className="py-10 text-center text-xs text-[var(--text-muted)]">
              当前筛选条件下暂无快讯记录，可放宽筛选或点击右上角「立即同步」拉取最新数据。
            </SurfaceCard>
          ) : (
            <div className="space-y-4">
              {groupedTimeline.map((group) => (
                <SurfaceCard key={group.label} padding="none" className="overflow-hidden">
                  <div className="flex items-center justify-between border-b-2 border-[var(--border-frame)] bg-[var(--inverse-bg)] px-4 py-2 text-[var(--inverse-ink)]">
                    <span className="text-xs font-bold tracking-tight">{group.label}</span>
                    <span className="font-num text-[11px] font-bold opacity-85">
                      {group.items.length} 条
                    </span>
                  </div>

                  <div className="divide-y divide-[var(--border-subtle)]">
                    {group.items.map((item) => {
                      const isSec = item.source === "sec_8k";
                      const hasWatch = item.symbols.some((s) => watchlistSet.has(s));
                      const optionFlow = parseOptionFlowText(item.text);
                      const { headline, body } = splitHeadlineAndBody(item.text);
                      const isLong = body.length > 140 || body.split("\n").length > 3;
                      const expanded = expandedIds.has(item.external_id);
                      const fullTs = formatTimestampInTz(item.published_at, timezone);
                      const hmOnly = fullTs.includes(" ") ? fullTs.split(" ").pop() : fullTs;

                      const tagLabel = optionFlow
                        ? "期权异动"
                        : isSec
                          ? "SEC 8-K"
                          : (CATEGORY_LABEL[item.category] ?? "快讯");
                      const tagTone = isSec
                        ? "brand"
                        : item.category === "macro"
                          ? "secondary"
                          : "neutral";

                      return (
                        <article
                          key={item.external_id}
                          className="flex flex-col gap-1.5 px-4 py-3 transition-colors hover:bg-[var(--bg-hover)] sm:flex-row sm:gap-4"
                        >
                          {/* Left Time Rail */}
                          <div className="flex items-center gap-1.5 sm:w-14 sm:shrink-0 sm:pt-0.5">
                            <span
                              className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                                hasWatch ? "bg-[var(--accent-warn)]" : "bg-transparent"
                              }`}
                              title={hasWatch ? "命中自选股" : undefined}
                            />
                            <span
                              className="font-num text-[11px] text-[var(--text-muted)]"
                              title={fullTs}
                            >
                              {hmOnly}
                            </span>
                          </div>

                          {/* Main Content Column */}
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Badge tone={tagTone}>{tagLabel}</Badge>
                                {optionFlow?.side && (
                                  <Badge tone="neutral">{optionFlow.side}</Badge>
                                )}
                                {!optionFlow &&
                                  item.symbols.slice(0, 5).map((sym) => {
                                    const inWatchlist = watchlistSet.has(sym);
                                    return (
                                      <Link
                                        key={sym}
                                        to={`/stock/${sym}?tab=news`}
                                        className={`font-num text-[11px] font-semibold transition-colors hover:underline ${
                                          inWatchlist
                                            ? "text-[var(--accent-warn)]"
                                            : "text-[var(--accent-brand)]"
                                        }`}
                                      >
                                        ${sym}
                                      </Link>
                                    );
                                  })}
                                {item.sentiment === "bullish" && (
                                  <span className="text-[11px] font-medium text-[var(--up)]">
                                    偏多
                                  </span>
                                )}
                                {item.sentiment === "bearish" && (
                                  <span className="text-[11px] font-medium text-[var(--down)]">
                                    偏空
                                  </span>
                                )}
                              </div>

                              {item.url && item.source !== "bubbleseek" && (
                                <a
                                  href={item.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--accent-brand)] shrink-0"
                                >
                                  原文
                                  <ExternalLink className="h-3 w-3" />
                                </a>
                              )}
                            </div>

                            {optionFlow ? (
                              <OptionFlowCard flow={optionFlow} />
                            ) : (
                              <div className="space-y-1">
                                <div
                                  className={`text-[13px] leading-snug text-[var(--text-primary)] ${
                                    body ? "font-semibold" : "font-medium"
                                  }`}
                                >
                                  {headline}
                                </div>
                                {body && (
                                  <div>
                                    <p
                                      className={`whitespace-pre-line text-xs leading-relaxed text-[var(--text-secondary)] ${
                                        isLong && !expanded ? "line-clamp-2" : ""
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
                                        {expanded ? (
                                          <>
                                            收起 <ChevronUp className="h-3 w-3" />
                                          </>
                                        ) : (
                                          <>
                                            展开全文 <ChevronDown className="h-3 w-3" />
                                          </>
                                        )}
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </SurfaceCard>
              ))}

              <InfiniteScrollSentinel
                visibleCount={visibleItems.length}
                totalCount={filteredItems.length}
                step={20}
                onLoadMore={() => setVisibleCount((n) => n + 20)}
              />
            </div>
          )}
        </div>
      ) : activeTab === "tweets" ? (
        <TweetsOverviewTab
          items={daviItems}
          isLoading={daviQuery.isLoading}
          direction={dirParam}
          onDirectionChange={setDirParam}
          onlyWatchlist={onlyWatchlist}
          onToggleWatchlist={() => setWlParam(onlyWatchlist ? "0" : "1")}
          searchQuery={searchQuery}
          onSearchChange={handleSearchChange}
          onRefresh={() => daviQuery.refetch()}
          hasNextPage={Boolean(daviQuery.hasNextPage)}
          isFetchingNextPage={daviQuery.isFetchingNextPage}
          onLoadMore={() => void daviQuery.fetchNextPage()}
        />
      ) : (
        <AlertsConfigTab />
      )}
    </div>
  );
}

const ASCII_TICKER_RE = /^[A-Z][A-Z0-9.-]{0,5}$/;

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

/** Responsive column count matching Tailwind sm/lg/xl breakpoints (2/3/4 columns). */
function readMasonryColumnCount(): number {
  if (typeof window === "undefined") return 1;
  if (window.matchMedia("(min-width: 1280px)").matches) return 4;
  if (window.matchMedia("(min-width: 1024px)").matches) return 3;
  if (window.matchMedia("(min-width: 640px)").matches) return 2;
  return 1;
}

function useMasonryColumnCount(): number {
  const [count, setCount] = useState(readMasonryColumnCount);
  useEffect(() => {
    const mqls = ["(min-width: 640px)", "(min-width: 1024px)", "(min-width: 1280px)"].map((q) =>
      window.matchMedia(q),
    );
    const onChange = () => setCount(readMasonryColumnCount());
    for (const m of mqls) m.addEventListener("change", onChange);
    return () => {
      for (const m of mqls) m.removeEventListener("change", onChange);
    };
  }, []);
  return count;
}

function TweetsOverviewTab({
  items,
  isLoading,
  direction,
  onDirectionChange,
  onlyWatchlist,
  onToggleWatchlist,
  searchQuery,
  onSearchChange,
  onRefresh,
  hasNextPage,
  isFetchingNextPage,
  onLoadMore,
}: {
  items: DaviCard[];
  isLoading: boolean;
  direction: "all" | DaviDirection;
  onDirectionChange: (dir: "all" | DaviDirection) => void;
  onlyWatchlist: boolean;
  onToggleWatchlist: () => void;
  searchQuery: string;
  onSearchChange: (val: string) => void;
  onRefresh: () => void;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  onLoadMore: () => void;
}) {
  const watchlistSymbols = useWatchlistStore((s) => s.symbols);
  const watchlistSet = useMemo(
    () => new Set(watchlistSymbols.map((s) => s.toUpperCase())),
    [watchlistSymbols],
  );
  const [authorsParam, setAuthorsParam] = useUrlParam<string>("authors", "");
  const selectedAuthors = useMemo(
    () =>
      authorsParam
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    [authorsParam],
  );
  const selectedAuthorSet = useMemo(() => new Set(selectedAuthors), [selectedAuthors]);
  const [authorMenuOpen, setAuthorMenuOpen] = useState(false);
  const authorMenuRef = useRef<HTMLDivElement>(null);
  const [expandedOriginals, setExpandedOriginals] = useState<Set<string>>(() => new Set());
  const [previewImage, setPreviewImage] = useState<{
    url: string;
    title: string;
    sourceUrl?: string;
  } | null>(null);

  useEffect(() => {
    if (!previewImage) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPreviewImage(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [previewImage]);

  useEffect(() => {
    if (!authorMenuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (authorMenuRef.current && !authorMenuRef.current.contains(e.target as Node)) {
        setAuthorMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [authorMenuOpen]);

  const toggleAuthor = (handle: string) => {
    const next = new Set(selectedAuthorSet);
    if (next.has(handle)) next.delete(handle);
    else next.add(handle);
    setAuthorsParam([...next].join(","));
  };

  const authorCounts = useMemo(() => {
    const map = new Map<string, { handle: string; name: string; count: number }>();
    for (const it of items) {
      const key = it.handle || it.author;
      if (!key) continue;
      const cur = map.get(key);
      if (cur) cur.count += 1;
      else map.set(key, { handle: key, name: it.author || key, count: 1 });
    }
    return [...map.values()].sort((a, b) => b.count - a.count);
  }, [items]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((it) => {
      if (selectedAuthorSet.size > 0 && !selectedAuthorSet.has(it.handle || it.author)) {
        return false;
      }
      if (onlyWatchlist && !it.tickers.some((t) => watchlistSet.has(t.toUpperCase()))) {
        return false;
      }
      if (
        q &&
        !it.theme.toLowerCase().includes(q) &&
        !it.summary.toLowerCase().includes(q) &&
        !it.ai_comment.toLowerCase().includes(q) &&
        !it.original_text.toLowerCase().includes(q) &&
        !it.author.toLowerCase().includes(q) &&
        !it.handle.toLowerCase().includes(q) &&
        !it.tickers.some((t) => t.toLowerCase().includes(q))
      ) {
        return false;
      }
      return true;
    });
  }, [items, selectedAuthorSet, onlyWatchlist, searchQuery, watchlistSet]);

  // CSS multi-column fills one column top-to-bottom before moving to the next, which
  // scrambles chronological reading order (newest card's row neighbours are much older).
  // Distribute cards round-robin instead: the top row holds the newest N cards
  // left-to-right and each column still descends in time.
  const columnCount = useMasonryColumnCount();
  const cardColumns = useMemo(() => {
    const cols: DaviCard[][] = Array.from({ length: columnCount }, () => []);
    filtered.forEach((card, idx) => {
      cols[idx % columnCount]?.push(card);
    });
    return cols;
  }, [filtered, columnCount]);

  const toggleOriginal = (id: string) => {
    setExpandedOriginals((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="space-y-4">
      {/* Orthogonal Filter Bar */}
      <SurfaceCard
        padding="sm"
        className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between"
      >
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedTabs
            size="sm"
            value={direction}
            onChange={onDirectionChange}
            items={[
              { key: "all", label: "全部" },
              { key: "偏多", label: "偏多" },
              { key: "偏空", label: "偏空" },
              { key: "中性", label: "中性" },
            ]}
          />
          <span className="hidden sm:inline-block h-4 w-px bg-[var(--border-subtle)]" />

          {/* Custom Multi-Select Author Dropdown */}
          <div className="relative" ref={authorMenuRef}>
            <button
              type="button"
              onClick={() => setAuthorMenuOpen((o) => !o)}
              aria-expanded={authorMenuOpen}
              className={`inline-flex h-7 items-center gap-1.5 rounded-[var(--radius-control)] border px-2.5 text-xs font-medium transition-colors cursor-pointer ${
                selectedAuthors.length > 0
                  ? "border-[var(--accent-brand)]/50 bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              <span>
                {selectedAuthors.length === 0 ? "全部大V" : `已选 ${selectedAuthors.length} 位大V`}
              </span>
              <ChevronDown className="h-3 w-3 opacity-70" />
            </button>

            {authorMenuOpen && (
              <div className="animate-panel-enter absolute left-0 top-full z-30 mt-1.5 w-64 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5 shadow-[var(--shadow-card)]">
                <div className="flex items-center justify-between px-2 py-1 text-[11px] text-[var(--text-muted)] border-b border-[var(--border-subtle)] mb-1">
                  <span>选择大V ({authorCounts.length})</span>
                  {selectedAuthors.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setAuthorsParam("")}
                      className="inline-flex items-center gap-0.5 text-[var(--accent-brand)] hover:underline cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                      清空
                    </button>
                  )}
                </div>
                <div className="max-h-64 overflow-y-auto space-y-0.5">
                  {authorCounts.length === 0 ? (
                    <div className="px-2 py-3 text-center text-[11px] text-[var(--text-muted)]">
                      暂无大V数据
                    </div>
                  ) : (
                    authorCounts.map((a) => {
                      const checked = selectedAuthorSet.has(a.handle);
                      return (
                        <button
                          key={a.handle}
                          type="button"
                          onClick={() => toggleAuthor(a.handle)}
                          className={`flex w-full items-center justify-between gap-2 rounded-[var(--radius-control)] px-2 py-1.5 text-left text-xs transition-colors cursor-pointer ${
                            checked
                              ? "bg-[var(--accent-brand-soft)] text-[var(--text-primary)]"
                              : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border ${
                                checked
                                  ? "border-[var(--border-frame)] bg-[var(--accent-brand)] text-[var(--accent-brand-ink)] font-bold shadow-[var(--shadow-pill-active)]"
                                  : "border-[var(--border-default)] bg-[var(--bg-canvas)]"
                              }`}
                            >
                              {checked && <Check className="h-2.5 w-2.5" />}
                            </span>
                            <span className="truncate font-medium">
                              {a.name !== a.handle ? `${a.name} ` : ""}
                              <span className="font-num text-[11px] text-[var(--text-muted)]">
                                @{a.handle}
                              </span>
                            </span>
                          </div>
                          <span className="font-num text-[11px] text-[var(--text-muted)] shrink-0">
                            {a.count}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>

          <FilterPill
            mode="multi"
            label="仅自选"
            active={onlyWatchlist}
            onClick={onToggleWatchlist}
          />
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <SearchInput
            value={searchQuery}
            onChange={onSearchChange}
            placeholder="搜索大V / 标的 / 主题..."
            className="w-full lg:w-52"
          />
          <Button size="sm" variant="ghost" onClick={onRefresh} title="刷新推文卡片">
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
        </div>
      </SurfaceCard>

      {/* DaviCard 4-Column Masonry */}
      {isLoading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5 items-start">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={`dv-sk-${i.toString()}`} className="terminal-card p-3.5 space-y-2.5">
              <div className="flex items-center gap-2">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-4 w-12" />
              </div>
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-16 w-full" />
            </div>
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <SurfaceCard className="py-10 text-center space-y-2">
          <div className="text-xs font-medium text-[var(--text-primary)]">
            {items.length === 0 ? "尚未收到 Muse 推送的大V推文卡片" : "当前筛选条件下暂无匹配卡片"}
          </div>
        </SurfaceCard>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5 items-start">
            {cardColumns.map((column, colIdx) => (
              <div
                key={`davi-col-${colIdx.toString()}`}
                data-masonry-col={colIdx}
                className="flex min-w-0 flex-col gap-3.5"
              >
                {column.map((card) => {
                  const hasWatch = card.tickers.some((t) => watchlistSet.has(t.toUpperCase()));
                  const showOrig = expandedOriginals.has(card.id);
                  const initial = (card.author || card.handle || "X").slice(0, 1).toUpperCase();
                  const dirCls =
                    card.direction === "偏多"
                      ? "text-[var(--up)]"
                      : card.direction === "偏空"
                        ? "text-[var(--down)]"
                        : "text-[var(--text-muted)]";

                  return (
                    <SpotlightCard
                      key={card.id}
                      className="terminal-card relative overflow-hidden p-3.5 space-y-2.5 hover:border-[var(--border-default)]"
                    >
                      {/* Sentiment edge light: 偏多 / 偏空 / 中性 */}
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-x-0 top-0 h-[2px]"
                        style={{
                          background:
                            card.direction === "偏多"
                              ? "linear-gradient(90deg, transparent, var(--up) 18%, var(--up) 82%, transparent)"
                              : card.direction === "偏空"
                                ? "linear-gradient(90deg, transparent, var(--down) 18%, var(--down) 82%, transparent)"
                                : "linear-gradient(90deg, transparent, var(--border-strong) 25%, var(--border-strong) 75%, transparent)",
                          opacity: card.direction === "中性" ? 0.8 : 0.85,
                        }}
                      />
                      {/* Top Meta Row */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-semibold shrink-0 ${
                              hasWatch
                                ? "bg-[var(--accent-warn-soft)] text-[var(--accent-warn)]"
                                : "bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
                            }`}
                          >
                            {initial}
                          </span>
                          <div className="min-w-0 leading-tight">
                            <div className="truncate text-xs font-semibold text-[var(--text-primary)]">
                              {card.author || card.handle}
                            </div>
                            <div className="truncate font-num text-[10px] text-[var(--text-muted)]">
                              {card.handle ? `@${card.handle} · ` : ""}
                              {card.time_text}
                            </div>
                          </div>
                        </div>

                        <span className={`text-[11px] font-semibold shrink-0 ${dirCls}`}>
                          {card.direction}
                        </span>
                      </div>

                      {/* Tickers & Topics */}
                      {card.tickers.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {card.tickers.map((t) => {
                            const upper = t.toUpperCase();
                            const isTicker = ASCII_TICKER_RE.test(upper);
                            const inWatch = watchlistSet.has(upper);
                            if (isTicker) {
                              return (
                                <Link
                                  key={t}
                                  to={`/stock/${encodeURIComponent(upper)}?tab=news`}
                                  className={`font-num text-[11px] font-semibold hover:underline ${
                                    inWatch
                                      ? "text-[var(--accent-warn)]"
                                      : "text-[var(--accent-brand)]"
                                  }`}
                                >
                                  ${upper}
                                </Link>
                              );
                            }
                            return (
                              <Badge key={t} tone="neutral">
                                {t}
                              </Badge>
                            );
                          })}
                        </div>
                      )}

                      {/* Theme & Summary */}
                      <div className="space-y-1.5">
                        {card.theme && (
                          <h3 className="text-[13px] font-semibold leading-snug text-[var(--text-primary)]">
                            {card.theme}
                          </h3>
                        )}
                        {card.summary && (
                          <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                            {card.summary}
                          </p>
                        )}
                      </div>

                      {/* AI Comment Callout */}
                      {card.ai_comment && (
                        <div className="rounded-[var(--radius-control)] border-l-2 border-[var(--accent-brand)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[11px] leading-relaxed text-[var(--text-primary)]">
                          <span className="font-semibold text-[var(--accent-brand)] mr-1">
                            AI 点评
                          </span>
                          {card.ai_comment}
                        </div>
                      )}

                      {/* Risk & Target Metadata */}
                      {(card.target || card.risk) && (
                        <div className="space-y-1 text-[11px] leading-relaxed">
                          {card.target && (
                            <div className="text-[var(--text-secondary)]">
                              <span className="font-medium text-[var(--text-muted)] mr-1">
                                观察点：
                              </span>
                              {card.target}
                            </div>
                          )}
                          {card.risk && (
                            <div className="text-[var(--text-secondary)]">
                              <span className="font-medium text-[var(--accent-warn)] mr-1">
                                风险：
                              </span>
                              {card.risk}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Fixed-Height Image Thumbnail (prevents masonry layout shift) + Lightbox trigger */}
                      {card.image_url && (
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewImage({
                              url: card.image_url as string,
                              title: card.theme || card.author || "推文配图",
                              sourceUrl: card.source_url,
                            })
                          }
                          className="group relative block h-40 w-full overflow-hidden rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] cursor-zoom-in text-left"
                        >
                          <img
                            src={card.image_url}
                            alt={card.theme || "tweet image"}
                            className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                            loading="lazy"
                            onError={(e) => {
                              e.currentTarget.style.display = "none";
                            }}
                          />
                          <span className="pointer-events-none absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-medium text-white opacity-0 transition-opacity group-hover:opacity-100">
                            <ZoomIn className="h-3 w-3" />
                            预览
                          </span>
                        </button>
                      )}

                      {/* Footer: Expand Original + Source Link */}
                      <div className="flex items-center justify-between gap-2 pt-1 border-t border-[var(--border-subtle)]/60">
                        {card.original_text ? (
                          <button
                            type="button"
                            onClick={() => toggleOriginal(card.id)}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            {showOrig ? (
                              <>
                                收起原文 <ChevronUp className="h-3 w-3" />
                              </>
                            ) : (
                              <>
                                {card.kind === "quote" ? "原文与引用" : "查看原文"}
                                <ChevronDown className="h-3 w-3" />
                              </>
                            )}
                          </button>
                        ) : (
                          <span />
                        )}

                        {card.source_url && (
                          <a
                            href={card.source_url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--accent-brand)] shrink-0"
                          >
                            原推
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>

                      {/* Expanded Original + Quoted Tweet */}
                      {showOrig && (
                        <div className="space-y-2 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5 text-[11px]">
                          <p className="whitespace-pre-line leading-relaxed text-[var(--text-secondary)]">
                            {decodeHtmlEntities(card.original_text)}
                          </p>
                          {card.kind === "quote" && card.quoted_text && (
                            <div className="rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 space-y-1">
                              <div className="flex items-center justify-between gap-2 text-[10px] text-[var(--text-muted)]">
                                <span className="truncate">
                                  引用{" "}
                                  <strong className="text-[var(--text-primary)]">
                                    {card.quoted_author || card.quoted_handle}
                                  </strong>{" "}
                                  {card.quoted_handle && `@${card.quoted_handle}`}
                                </span>
                                {card.quoted_url && (
                                  <a
                                    href={card.quoted_url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="hover:text-[var(--accent-brand)] inline-flex items-center gap-0.5 shrink-0"
                                  >
                                    原文 <ExternalLink className="h-2.5 w-2.5" />
                                  </a>
                                )}
                              </div>
                              <p className="whitespace-pre-line leading-relaxed text-[var(--text-secondary)]">
                                {decodeHtmlEntities(card.quoted_text)}
                              </p>
                            </div>
                          )}
                        </div>
                      )}
                    </SpotlightCard>
                  );
                })}
              </div>
            ))}
          </div>

          {hasNextPage && (
            <div className="flex justify-center pt-1">
              <Button
                size="sm"
                variant="secondary"
                onClick={onLoadMore}
                disabled={isFetchingNextPage}
              >
                {isFetchingNextPage ? "加载中..." : "加载更多卡片"}
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Image Lightbox Modal */}
      {previewImage && (
        <dialog
          open
          aria-label="图片预览"
          onCancel={() => setPreviewImage(null)}
          onClick={(e) => {
            if (e.target === e.currentTarget) setPreviewImage(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") setPreviewImage(null);
          }}
          className="fixed inset-0 z-50 m-0 flex h-full w-full max-h-none max-w-none items-center justify-center border-0 bg-black/75 p-4"
        >
          <div className="animate-panel-enter relative flex max-h-[92vh] max-w-[92vw] flex-col overflow-hidden rounded-[var(--radius-card)] border border-white/15 bg-[var(--bg-surface)] shadow-[var(--shadow-card)]">
            <div className="flex items-center justify-between gap-4 border-b border-[var(--border-subtle)] px-3.5 py-2.5">
              <div className="truncate text-xs font-medium text-[var(--text-primary)]">
                {previewImage.title}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={previewImage.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-[var(--radius-control)] border border-[var(--border-subtle)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  新窗口打开
                  <ExternalLink className="h-3 w-3" />
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewImage(null)}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-[var(--radius-control)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
                  aria-label="关闭预览"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="flex items-center justify-center bg-black/40 p-2">
              <img
                src={previewImage.url}
                alt={previewImage.title}
                className="max-h-[82vh] max-w-[88vw] w-auto object-contain rounded"
              />
            </div>
          </div>
        </dialog>
      )}
    </div>
  );
}

function AlertsConfigTab() {
  const timezone = usePreferencesStore((s) => s.timezone);
  const watchlistSymbols = useWatchlistStore((s) => s.symbols);
  const configQuery = useWireAlertConfig();
  const updateMutation = useUpdateWireAlertConfig();
  const testMutation = useTestWireAlert();
  const digestMutation = useTriggerWireDigest();
  const logsQuery = useWireAlertLogs();

  const [feishuWebhook, setFeishuWebhook] = useState("");
  const [tgToken, setTgToken] = useState("");
  const [tgChatId, setTgChatId] = useState("");
  const [ruleSec8k, setRuleSec8k] = useState(true);
  const [ruleSec8kWatchlistOnly, setRuleSec8kWatchlistOnly] = useState(false);
  const [ruleCloseDigest, setRuleCloseDigest] = useState(false);
  const [rulePremarketDigest, setRulePremarketDigest] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!configQuery.data) return;
    setFeishuWebhook(configQuery.data.feishu_webhook ?? "");
    setTgToken(configQuery.data.telegram_bot_token ?? "");
    setTgChatId(configQuery.data.telegram_chat_id ?? "");
    setRuleSec8k(configQuery.data.rule_sec_8k_and_insider ?? true);
    setRuleSec8kWatchlistOnly(configQuery.data.rule_sec_8k_watchlist_only ?? false);
    setRuleCloseDigest(configQuery.data.rule_daily_close_digest ?? false);
    setRulePremarketDigest(configQuery.data.rule_premarket_mover_digest ?? false);
  }, [configQuery.data]);

  const handleSave = async () => {
    setStatusMessage(null);
    await updateMutation.mutateAsync({
      feishu_webhook: feishuWebhook,
      telegram_bot_token: tgToken,
      telegram_chat_id: tgChatId,
      rule_sec_8k_and_insider: ruleSec8k,
      rule_sec_8k_watchlist_only: ruleSec8kWatchlistOnly,
      rule_daily_close_digest: ruleCloseDigest,
      rule_premarket_mover_digest: rulePremarketDigest,
      watchlist_symbols: watchlistSymbols,
    });
    setStatusMessage(`告警配置已保存（已同步 ${watchlistSymbols.length} 只自选股）`);
  };

  const handleTest = async () => {
    setStatusMessage(null);
    try {
      const res = await testMutation.mutateAsync();
      const summary = res.results
        .map((r) => `${r.channel}: ${r.ok ? "成功" : `失败 (${r.detail})`}`)
        .join("；");
      setStatusMessage(summary);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : "测试推送失败");
    }
  };

  const handleDigest = async (kind: "close" | "premarket") => {
    setStatusMessage(null);
    try {
      const res = await digestMutation.mutateAsync(kind);
      const summary = res.results
        .map((r) => `${r.channel}: ${r.ok ? "摘要已发送" : `失败 (${r.detail})`}`)
        .join("；");
      setStatusMessage(summary);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : "发送摘要失败");
    }
  };

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <SurfaceCard className="space-y-4">
        <div>
          <h2 className="text-sm font-semibold">推送通道配置</h2>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            支持飞书自定义机器人 Webhook 与 Telegram
            Bot。仅触发事件与摘要，不设盘中延迟价格盯盘告警。
          </p>
        </div>

        <div className="space-y-3">
          <div>
            <label
              className="block text-xs font-medium text-[var(--text-primary)]"
              htmlFor="feishu-webhook"
            >
              飞书机器人 Webhook URL
            </label>
            <input
              id="feishu-webhook"
              type="text"
              value={feishuWebhook}
              onChange={(e) => setFeishuWebhook(e.target.value)}
              placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/..."
              className="mt-1.5 h-8 w-full rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 text-xs outline-none focus:border-[var(--accent-brand)]"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label
                className="block text-xs font-medium text-[var(--text-primary)]"
                htmlFor="tg-token"
              >
                Telegram Bot Token
              </label>
              <input
                id="tg-token"
                type="password"
                value={tgToken}
                onChange={(e) => setTgToken(e.target.value)}
                placeholder="123456:ABC-DEF..."
                className="mt-1.5 h-8 w-full rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 text-xs outline-none focus:border-[var(--accent-brand)]"
              />
            </div>
            <div>
              <label
                className="block text-xs font-medium text-[var(--text-primary)]"
                htmlFor="tg-chat-id"
              >
                Telegram Chat ID
              </label>
              <input
                id="tg-chat-id"
                type="text"
                value={tgChatId}
                onChange={(e) => setTgChatId(e.target.value)}
                placeholder="-1001234567890"
                className="mt-1.5 h-8 w-full rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 text-xs outline-none focus:border-[var(--accent-brand)]"
              />
            </div>
          </div>
        </div>

        <div className="border-t border-[var(--border-subtle)] pt-4">
          <h3 className="text-xs font-semibold text-[var(--text-secondary)]">非盘中事件规则开关</h3>
          <div className="mt-2.5 space-y-2.5">
            <div className="space-y-2 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
              <label className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-xs font-medium">SEC 8-K 重大公告即时推送</div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    同步发现全新 8-K 重大公告时立即推送（不依赖实时行情）
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={ruleSec8k}
                  onChange={(e) => setRuleSec8k(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[var(--accent-brand)]"
                />
              </label>

              {ruleSec8k && (
                <label className="flex items-center justify-between border-t border-[var(--border-subtle)] pt-2 text-[11px] text-[var(--text-muted)]">
                  <span>仅推送我的自选股 ({watchlistSymbols.length} 只)</span>
                  <input
                    type="checkbox"
                    checked={ruleSec8kWatchlistOnly}
                    onChange={(e) => setRuleSec8kWatchlistOnly(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[var(--accent-brand)]"
                  />
                </label>
              )}
            </div>

            <div className="flex items-start justify-between gap-3 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
              <div className="flex-1">
                <div className="text-xs font-medium">每日收盘自选汇总</div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  汇总自选股当日涨跌快照与近期快讯 / 8-K
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => handleDigest("close")}
                  disabled={digestMutation.isPending}
                  className="mt-2"
                >
                  <Send className="h-3 w-3" />
                  立即试推一份收盘汇总
                </Button>
              </div>
              <input
                type="checkbox"
                checked={ruleCloseDigest}
                onChange={(e) => setRuleCloseDigest(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[var(--accent-brand)]"
              />
            </div>

            <div className="flex items-start justify-between gap-3 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
              <div className="flex-1">
                <div className="text-xs font-medium">盘前异动早报</div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  盘前集中汇总自选池催化新闻与最新行情
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => handleDigest("premarket")}
                  disabled={digestMutation.isPending}
                  className="mt-2"
                >
                  <Send className="h-3 w-3" />
                  立即试推一份盘前早报
                </Button>
              </div>
              <input
                type="checkbox"
                checked={rulePremarketDigest}
                onChange={(e) => setRulePremarketDigest(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[var(--accent-brand)]"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button variant="primary" onClick={handleSave} disabled={updateMutation.isPending}>
            {updateMutation.isPending ? "保存中..." : "保存配置"}
          </Button>
          <Button variant="secondary" onClick={handleTest} disabled={testMutation.isPending}>
            <Send className="h-3.5 w-3.5" />
            {testMutation.isPending ? "发送中..." : "发送测试推送"}
          </Button>
          {statusMessage && (
            <span className="text-xs text-[var(--text-muted)]">{statusMessage}</span>
          )}
        </div>
      </SurfaceCard>

      <SurfaceCard className="space-y-4">
        <div>
          <h2 className="text-sm font-semibold">最近推送记录</h2>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            最近 50 条飞书与 Telegram 推送执行状态
          </p>
        </div>

        {logsQuery.isLoading ? (
          <div className="space-y-2 py-2" aria-busy="true">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton
                key={`wlog-sk-${i.toString()}`}
                className="h-14 w-full rounded-[var(--radius-control)]"
              />
            ))}
          </div>
        ) : (logsQuery.data?.items.length ?? 0) === 0 ? (
          <div className="rounded-[var(--radius-control)] border border-dashed border-[var(--border-subtle)] py-10 text-center text-xs text-[var(--text-muted)]">
            暂无推送记录。配置通道后可点击「发送测试推送」或「立即试推」验证连通性。
          </div>
        ) : (
          <div className="max-h-[460px] space-y-2 overflow-y-auto pr-1">
            {logsQuery.data?.items.map((log, idx) => (
              <div
                key={`${log.created_at}-${log.channel}-${idx}`}
                className="rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {log.ok ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-[var(--status-ok)]" />
                    ) : (
                      <XCircle className="h-3.5 w-3.5 text-[var(--status-danger)]" />
                    )}
                    <span className="font-semibold uppercase">{log.channel}</span>
                    <Badge tone="neutral">{log.rule}</Badge>
                  </div>
                  <span className="font-num text-[var(--text-muted)]">
                    {formatTimestampInTz(log.created_at, timezone)}
                  </span>
                </div>
                <div className="mt-1.5 font-medium text-[var(--text-primary)]">{log.title}</div>
                <div className="mt-0.5 text-[var(--text-muted)]">{log.detail}</div>
              </div>
            ))}
          </div>
        )}
      </SurfaceCard>
    </div>
  );
}
