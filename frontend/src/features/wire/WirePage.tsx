import { OptionFlowCard, parseOptionFlowText } from "@/features/wire/OptionFlowCard";
import {
  type WireItem,
  type WireTweetItem,
  useSyncWireFeed,
  useTestWireAlert,
  useTriggerWireDigest,
  useUpdateWireAlertConfig,
  useWireAlertConfig,
  useWireAlertLogs,
  useWireFeed,
  useWireTweets,
} from "@/features/wire/api";
import { InfiniteScrollSentinel } from "@/shared/components/InfiniteScrollSentinel";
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
  Copy,
  ExternalLink,
  MessageSquareText,
  Radio,
  RefreshCw,
  Send,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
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

  const feedQuery = useWireFeed(undefined, {
    limit: 300,
    refetchIntervalMs: activeTab === "feed" && autoRefresh ? 60_000 : false,
    refresh: autoRefresh,
  });
  const tweetsQuery = useWireTweets({
    limit: 200,
    refetchIntervalMs: activeTab === "tweets" && autoRefresh ? 30_000 : false,
  });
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

  const isImportant = (item: WireItem): boolean =>
    item.symbols.some((s) => watchlistSet.has(s)) ||
    item.category === "sec_8k" ||
    item.category === "macro" ||
    item.category === "earnings";

  const scopedItems = useMemo(() => {
    return searchedItems.filter((item) => {
      if (onlyWatchlist && !item.symbols.some((s) => watchlistSet.has(s))) return false;
      if (onlyImportant && !isImportant(item)) return false;
      return true;
    });
  }, [searchedItems, onlyWatchlist, onlyImportant, watchlistSet]);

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
  }, [searchedItems, scopedItems, watchlistSet]);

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
              count: tweetsQuery.data?.total_items ?? 0,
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
              <SegmentedTabs
                size="sm"
                value={category}
                onChange={(k) => {
                  setCategory(k);
                  setVisibleCount(20);
                }}
                items={categoryTabs}
              />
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
            <SurfaceCard padding="none" className="divide-y divide-[var(--border-subtle)]" >
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={`wire-sk-${i.toString()}`} className="flex gap-4 px-4 py-3.5" aria-busy="true">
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
                  <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/45 px-4 py-2">
                    <span className="text-xs font-semibold text-[var(--text-primary)]">
                      {group.label}
                    </span>
                    <span className="font-num text-[11px] text-[var(--text-muted)]">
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
                          : CATEGORY_LABEL[item.category] ?? "快讯";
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
                                {optionFlow?.side && <Badge tone="neutral">{optionFlow.side}</Badge>}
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
          items={tweetsQuery.data?.items ?? []}
          isLoading={tweetsQuery.isLoading}
          onlyWatchlist={onlyWatchlist}
          onToggleWatchlist={() => setWlParam(onlyWatchlist ? "0" : "1")}
          searchQuery={searchQuery}
          onSearchChange={handleSearchChange}
          onRefresh={() => tweetsQuery.refetch()}
        />
      ) : (
        <AlertsConfigTab />
      )}
    </div>
  );
}

function TweetsOverviewTab({
  items,
  isLoading,
  onlyWatchlist,
  onToggleWatchlist,
  searchQuery,
  onSearchChange,
  onRefresh,
}: {
  items: WireTweetItem[];
  isLoading: boolean;
  onlyWatchlist: boolean;
  onToggleWatchlist: () => void;
  searchQuery: string;
  onSearchChange: (val: string) => void;
  onRefresh: () => void;
}) {
  const timezone = usePreferencesStore((s) => s.timezone);
  const watchlistSymbols = useWatchlistStore((s) => s.symbols);
  const watchlistSet = useMemo(
    () => new Set(watchlistSymbols.map((s) => s.toUpperCase())),
    [watchlistSymbols],
  );
  const [selectedAuthor, setSelectedAuthor] = useUrlParam<string>("author", "all");
  const [copiedWebhook, setCopiedWebhook] = useState(false);

  const webhookUrl = `${window.location.origin}/api/v1/wire/webhook/tweets`;

  const authorCounts = useMemo(() => {
    const map = new Map<string, { handle: string; name: string; count: number }>();
    for (const it of items) {
      const key = it.author_handle || it.author_name;
      const cur = map.get(key);
      if (cur) cur.count += 1;
      else map.set(key, { handle: key, name: it.author_name, count: 1 });
    }
    return [...map.values()].sort((a, b) => b.count - a.count);
  }, [items]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((it) => {
      if (selectedAuthor !== "all" && (it.author_handle || it.author_name) !== selectedAuthor) {
        return false;
      }
      if (onlyWatchlist && !it.symbols.some((s) => watchlistSet.has(s))) {
        return false;
      }
      if (
        q &&
        !it.text.toLowerCase().includes(q) &&
        !it.summary_cn.toLowerCase().includes(q) &&
        !it.author_name.toLowerCase().includes(q) &&
        !it.author_handle.toLowerCase().includes(q) &&
        !it.symbols.some((s) => s.toLowerCase().includes(q))
      ) {
        return false;
      }
      return true;
    });
  }, [items, selectedAuthor, onlyWatchlist, searchQuery, watchlistSet]);

  const grouped = useMemo(() => {
    const groups: { label: string; items: WireTweetItem[] }[] = [];
    for (const it of filtered) {
      const label = getDateGroupLabel(it.published_at);
      const last = groups[groups.length - 1];
      if (last && last.label === label) last.items.push(it);
      else groups.push({ label, items: [it] });
    }
    return groups;
  }, [filtered]);

  const handleCopyWebhook = () => {
    void navigator.clipboard?.writeText(webhookUrl).catch(() => undefined);
    setCopiedWebhook(true);
    window.setTimeout(() => setCopiedWebhook(false), 1800);
  };

  return (
    <div className="space-y-4">
      {/* Compact Webhook Strip */}
      <SurfaceCard
        padding="sm"
        className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="flex flex-wrap items-center gap-2 text-xs min-w-0">
          <Badge tone="brand">Webhook</Badge>
          <span className="text-[var(--text-secondary)]">Muse 推文推送地址：</span>
          <code className="rounded bg-[var(--bg-elevated)] px-2 py-0.5 font-num text-[11px] text-[var(--text-primary)] select-all truncate max-w-full">
            POST {webhookUrl}
          </code>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <Button size="sm" variant="secondary" onClick={handleCopyWebhook}>
            {copiedWebhook ? (
              <Check className="h-3.5 w-3.5 text-[var(--status-ok)]" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
            <span>{copiedWebhook ? "已复制地址" : "复制地址"}</span>
          </Button>
          <Button size="sm" variant="ghost" onClick={onRefresh} title="刷新推文">
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
        </div>
      </SurfaceCard>

      {/* Filter Bar */}
      <SurfaceCard
        padding="sm"
        className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <FilterPill
            label="全部大V"
            count={items.length}
            active={selectedAuthor === "all"}
            onClick={() => setSelectedAuthor("all")}
          />
          {authorCounts.slice(0, 8).map((a) => (
            <FilterPill
              key={a.handle}
              label={`@${a.handle}`}
              count={a.count}
              active={selectedAuthor === a.handle}
              onClick={() => setSelectedAuthor(a.handle)}
            />
          ))}
          <span className="hidden sm:inline-block h-4 w-px bg-[var(--border-subtle)] mx-0.5" />
          <FilterPill
            mode="multi"
            label="仅自选"
            active={onlyWatchlist}
            onClick={onToggleWatchlist}
          />
        </div>
        <SearchInput
          value={searchQuery}
          onChange={onSearchChange}
          placeholder="搜索大V / 代码 / 关键词..."
          className="w-full shrink-0 lg:w-52"
        />
      </SurfaceCard>

      {/* Tweet Stream */}
      {isLoading ? (
        <SurfaceCard padding="none" className="divide-y divide-[var(--border-subtle)]">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={`tw-sk-${i.toString()}`} className="flex gap-4 px-4 py-3.5">
              <Skeleton className="h-3.5 w-11 shrink-0" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-48" />
                <Skeleton className="h-4 w-11/12" />
              </div>
            </div>
          ))}
        </SurfaceCard>
      ) : grouped.length === 0 ? (
        <SurfaceCard className="py-10 text-center space-y-2">
          <div className="text-xs font-medium text-[var(--text-primary)]">
            {items.length === 0 ? "尚未收到推文转发" : "当前筛选条件下暂无匹配推文"}
          </div>
          {items.length === 0 && (
            <p className="text-[11px] text-[var(--text-muted)] max-w-lg mx-auto leading-relaxed">
              将上方 Webhook 地址配到 Muse 后，支持推送单条 JSON 或{" "}
              <code className="font-num">{"{ items: [...] }"}</code> 批量数组（字段兼容{" "}
              <code className="font-num">author / handle / text / summary_cn / url / symbols</code>
              ），会自动提取 <code className="font-num">$NVDA</code> 代码并渲染在这里。
            </p>
          )}
        </SurfaceCard>
      ) : (
        <div className="space-y-4">
          {grouped.map((group) => (
            <SurfaceCard key={group.label} padding="none" className="overflow-hidden">
              <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/45 px-4 py-2">
                <span className="text-xs font-semibold text-[var(--text-primary)]">
                  {group.label}
                </span>
                <span className="font-num text-[11px] text-[var(--text-muted)]">
                  {group.items.length} 条
                </span>
              </div>
              <div className="divide-y divide-[var(--border-subtle)]">
                {group.items.map((tw) => {
                  const hasWatch = tw.symbols.some((s) => watchlistSet.has(s));
                  const fullTs = formatTimestampInTz(tw.published_at, timezone);
                  const hmOnly = fullTs.includes(" ") ? fullTs.split(" ").pop() : fullTs;
                  const initial = (tw.author_name || tw.author_handle || "X").slice(0, 1).toUpperCase();
                  return (
                    <article
                      key={tw.external_id}
                      className="flex flex-col gap-1.5 px-4 py-3.5 transition-colors hover:bg-[var(--bg-hover)] sm:flex-row sm:gap-4"
                    >
                      <div className="flex items-center gap-1.5 sm:w-14 sm:shrink-0 sm:pt-0.5">
                        <span
                          className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                            hasWatch ? "bg-[var(--accent-warn)]" : "bg-transparent"
                          }`}
                        />
                        <span
                          className="font-num text-[11px] text-[var(--text-muted)]"
                          title={fullTs}
                        >
                          {hmOnly}
                        </span>
                      </div>

                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                            {tw.author_avatar ? (
                              <img
                                src={tw.author_avatar}
                                alt={tw.author_name}
                                className="h-4 w-4 rounded-full object-cover shrink-0"
                              />
                            ) : (
                              <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-[var(--bg-elevated)] text-[10px] font-semibold text-[var(--text-secondary)] shrink-0">
                                {initial}
                              </span>
                            )}
                            <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                              {tw.author_name}
                            </span>
                            {tw.author_handle && tw.author_handle !== tw.author_name && (
                              <span className="font-num text-[11px] text-[var(--text-muted)]">
                                @{tw.author_handle}
                              </span>
                            )}
                            {tw.symbols.slice(0, 5).map((sym) => (
                              <Link
                                key={sym}
                                to={`/stock/${sym}?tab=news`}
                                className={`font-num text-[11px] font-semibold hover:underline ${
                                  watchlistSet.has(sym)
                                    ? "text-[var(--accent-warn)]"
                                    : "text-[var(--accent-brand)]"
                                }`}
                              >
                                ${sym}
                              </Link>
                            ))}
                            {tw.sentiment === "bullish" && (
                              <span className="text-[11px] font-medium text-[var(--up)]">偏多</span>
                            )}
                            {tw.sentiment === "bearish" && (
                              <span className="text-[11px] font-medium text-[var(--down)]">偏空</span>
                            )}
                          </div>

                          {tw.url && (
                            <a
                              href={tw.url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--accent-brand)] shrink-0"
                            >
                              原推
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>

                        {tw.summary_cn && tw.summary_cn !== tw.text && (
                          <div className="text-[13px] font-medium leading-snug text-[var(--text-primary)]">
                            {tw.summary_cn}
                          </div>
                        )}
                        <p
                          className={`whitespace-pre-line leading-relaxed ${
                            tw.summary_cn && tw.summary_cn !== tw.text
                              ? "text-xs text-[var(--text-secondary)]"
                              : "text-[13px] text-[var(--text-primary)]"
                          }`}
                        >
                          {tw.text}
                        </p>

                        {tw.media_urls.length > 0 && (
                          <div className="flex flex-wrap gap-2 pt-1">
                            {tw.media_urls.map((img) => (
                              <a
                                key={img}
                                href={img}
                                target="_blank"
                                rel="noreferrer"
                                className="block overflow-hidden rounded-[var(--radius-control)] border border-[var(--border-subtle)]"
                              >
                                <img
                                  src={img}
                                  alt="tweet media"
                                  className="h-24 w-auto object-cover"
                                  loading="lazy"
                                />
                              </a>
                            ))}
                          </div>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </SurfaceCard>
          ))}
        </div>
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
              className="mt-1.5 h-8 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 text-xs outline-none focus:border-[var(--accent-brand)]"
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
                className="mt-1.5 h-8 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 text-xs outline-none focus:border-[var(--accent-brand)]"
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
                className="mt-1.5 h-8 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 text-xs outline-none focus:border-[var(--accent-brand)]"
              />
            </div>
          </div>
        </div>

        <div className="border-t border-[var(--border-subtle)] pt-4">
          <h3 className="text-xs font-semibold text-[var(--text-secondary)]">非盘中事件规则开关</h3>
          <div className="mt-2.5 space-y-2.5">
            <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 p-3">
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

            <div className="flex items-start justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 p-3">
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

            <div className="flex items-start justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 p-3">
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
              <Skeleton key={`wlog-sk-${i.toString()}`} className="h-14 w-full rounded-lg" />
            ))}
          </div>
        ) : (logsQuery.data?.items.length ?? 0) === 0 ? (
          <div className="rounded-lg border border-dashed border-[var(--border-subtle)] py-10 text-center text-xs text-[var(--text-muted)]">
            暂无推送记录。配置通道后可点击「发送测试推送」或「立即试推」验证连通性。
          </div>
        ) : (
          <div className="max-h-[460px] space-y-2 overflow-y-auto pr-1">
            {logsQuery.data?.items.map((log, idx) => (
              <div
                key={`${log.created_at}-${log.channel}-${idx}`}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 p-3 text-xs"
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
