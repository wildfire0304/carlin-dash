import { OptionFlowCard, parseOptionFlowText } from "@/features/wire/OptionFlowCard";
import {
  type WireItem,
  useSyncWireFeed,
  useTestWireAlert,
  useTriggerWireDigest,
  useUpdateWireAlertConfig,
  useWireAlertConfig,
  useWireAlertLogs,
  useWireFeed,
} from "@/features/wire/api";
import { InfiniteScrollSentinel } from "@/shared/components/InfiniteScrollSentinel";
import { formatTimestampInTz } from "@/shared/lib/format";
import { usePreferencesStore } from "@/shared/stores/preferences";
import { useWatchlistStore } from "@/shared/stores/watchlist";
import {
  Bell,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Radio,
  RefreshCw,
  Search,
  Send,
  X,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

type WireTab = "feed" | "alerts";
type FeedFilter =
  | "all"
  | "important"
  | "watchlist"
  | "sec_8k"
  | "macro"
  | "earnings"
  | "rating"
  | "mover"
  | "bullish"
  | "bearish";

const CATEGORY_LABEL: Record<WireItem["category"], string> = {
  macro: "宏观",
  earnings: "财报",
  sec_8k: "SEC 8-K",
  mover: "异动",
  rating: "评级",
  news: "快讯",
};

const SENTIMENT_META: Record<WireItem["sentiment"], { label: string; badgeClass: string }> = {
  bullish: {
    label: "偏多",
    badgeClass: "bg-[var(--up-bg)] text-[var(--up)]",
  },
  bearish: {
    label: "偏空",
    badgeClass: "bg-[var(--down-bg)] text-[var(--down)]",
  },
  neutral: {
    label: "中性",
    badgeClass: "bg-[var(--bg-elevated)] text-[var(--text-muted)]",
  },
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
  const [searchParams, setSearchParams] = useSearchParams();
  const initialSymbol = searchParams.get("symbol")?.trim().toUpperCase() ?? "";

  const [activeTab, setActiveTab] = useState<WireTab>("feed");
  const [filter, setFilter] = useState<FeedFilter>("all");
  const [searchQuery, setSearchQuery] = useState(initialSymbol);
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
  const syncMutation = useSyncWireFeed();

  useEffect(() => {
    const sym = searchParams.get("symbol")?.trim().toUpperCase() ?? "";
    if (sym && sym !== searchQuery) {
      setSearchQuery(sym);
      setVisibleCount(20);
    }
  }, [searchParams, searchQuery]);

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

  const counts = useMemo(() => {
    let important = 0;
    let watchlist = 0;
    let sec8k = 0;
    let macro = 0;
    let earnings = 0;
    let rating = 0;
    let mover = 0;
    let bullish = 0;
    let bearish = 0;
    for (const item of searchedItems) {
      if (
        item.symbols.some((s) => watchlistSet.has(s)) ||
        item.category === "sec_8k" ||
        item.category === "macro" ||
        item.category === "earnings"
      ) {
        important += 1;
      }
      if (item.symbols.some((s) => watchlistSet.has(s))) watchlist += 1;
      if (item.category === "sec_8k") sec8k += 1;
      if (item.category === "macro") macro += 1;
      if (item.category === "earnings") earnings += 1;
      if (item.category === "rating") rating += 1;
      if (item.category === "mover") mover += 1;
      if (item.sentiment === "bullish") bullish += 1;
      if (item.sentiment === "bearish") bearish += 1;
    }
    return {
      all: searchedItems.length,
      important,
      watchlist,
      sec_8k: sec8k,
      macro,
      earnings,
      rating,
      mover,
      bullish,
      bearish,
    };
  }, [searchedItems, watchlistSet]);

  const filteredItems = useMemo(() => {
    return searchedItems.filter((item) => {
      switch (filter) {
        case "important":
          return (
            item.symbols.some((s) => watchlistSet.has(s)) ||
            item.category === "sec_8k" ||
            item.category === "macro" ||
            item.category === "earnings"
          );
        case "watchlist":
          return item.symbols.some((s) => watchlistSet.has(s));
        case "sec_8k":
          return item.category === "sec_8k";
        case "macro":
          return item.category === "macro";
        case "earnings":
          return item.category === "earnings";
        case "rating":
          return item.category === "rating";
        case "mover":
          return item.category === "mover";
        case "bullish":
          return item.sentiment === "bullish";
        case "bearish":
          return item.sentiment === "bearish";
        default:
          return true;
      }
    });
  }, [searchedItems, filter, watchlistSet]);

  const visibleItems = useMemo(
    () => filteredItems.slice(0, visibleCount),
    [filteredItems, visibleCount],
  );

  // Group visible items by date for timeline rendering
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
    if (!value.trim() && searchParams.has("symbol")) {
      searchParams.delete("symbol");
      setSearchParams(searchParams, { replace: true });
    }
  };

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const filterPills: { key: FeedFilter; label: string; count: number }[] = [
    { key: "all", label: "全部", count: counts.all },
    { key: "important", label: "重要精选", count: counts.important },
    { key: "watchlist", label: "仅自选", count: counts.watchlist },
    { key: "sec_8k", label: "SEC 8-K", count: counts.sec_8k },
    { key: "macro", label: "宏观", count: counts.macro },
    { key: "earnings", label: "财报", count: counts.earnings },
    { key: "rating", label: "评级", count: counts.rating },
    { key: "mover", label: "异动", count: counts.mover },
    { key: "bullish", label: "偏多", count: counts.bullish },
    { key: "bearish", label: "偏空", count: counts.bearish },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Radio className="h-5 w-5 text-sky-500" />
            <h1 className="text-2xl font-bold tracking-tight">实时快讯与告警</h1>
          </div>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            实时财经电报时间轴 + SEC EDGAR 8-K 重大公告 · 支持飞书 / Telegram 事件推送与盘前盘后摘要
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {feedQuery.data?.last_synced_at && (
            <span className="text-xs text-[var(--text-muted)]">
              同步于 {formatTimestampInTz(feedQuery.data.last_synced_at, timezone)}
            </span>
          )}
          <button
            type="button"
            onClick={() => setAutoRefresh((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
              autoRefresh
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                autoRefresh ? "bg-emerald-500 animate-pulse" : "bg-slate-400"
              }`}
            />
            自动增量刷新 60s
          </button>
          <button
            type="button"
            onClick={() => syncMutation.mutate()}
            disabled={syncMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] shadow-sm transition hover:bg-[var(--bg-hover)] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncMutation.isPending ? "animate-spin" : ""}`} />
            {syncMutation.isPending ? "同步中..." : "立即同步"}
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="inline-flex rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 p-1">
        <button
          type="button"
          onClick={() => setActiveTab("feed")}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-1.5 text-sm font-medium transition ${
            activeTab === "feed"
              ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm"
              : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          }`}
        >
          <Radio className="h-4 w-4" />
          实时快讯
          <span className="rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 text-xs tabular-nums">
            {allItems.length}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("alerts")}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-1.5 text-sm font-medium transition ${
            activeTab === "alerts"
              ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm"
              : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          }`}
        >
          <Bell className="h-4 w-4" />
          告警与推送
        </button>
      </div>

      {activeTab === "feed" ? (
        <div className="space-y-4">
          {/* Search + Filter Pills */}
          <div className="flex flex-col gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 shadow-sm lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-1.5">
              {filterPills.map((pill) => {
                const active = filter === pill.key;
                return (
                  <button
                    key={pill.key}
                    type="button"
                    onClick={() => {
                      setFilter(pill.key);
                      setVisibleCount(20);
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                      active
                        ? "bg-sky-500 text-white shadow-sm"
                        : "bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <span>{pill.label}</span>
                    <span className="tabular-nums opacity-80">{pill.count}</span>
                  </button>
                );
              })}
            </div>

            <div className="relative w-full lg:w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => handleSearchChange(e.target.value)}
                placeholder="搜索代码或关键词 (如 NVDA)..."
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] py-1.5 pl-9 pr-8 text-sm outline-none transition focus:border-sky-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => handleSearchChange("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Timeline Feed */}
          {feedQuery.isLoading ? (
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-8 text-center text-sm text-[var(--text-muted)]">
              正在加载最新快讯与 SEC 8-K 公告...
            </div>
          ) : visibleItems.length === 0 ? (
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-8 text-center text-sm text-[var(--text-muted)]">
              当前筛选条件下暂无快讯记录，可点击右上角「立即同步」拉取最新数据。
            </div>
          ) : (
            <div className="space-y-6">
              {groupedTimeline.map((group) => (
                <section key={group.label} className="space-y-2.5">
                  <div className="sticky top-0 z-10 flex items-center gap-2 bg-[var(--bg-canvas)]/90 py-1 backdrop-blur-sm">
                    <span className="rounded-md bg-[var(--bg-elevated)] px-2.5 py-0.5 font-mono text-xs font-semibold text-[var(--text-primary)]">
                      {group.label}
                    </span>
                    <span className="text-[11px] text-[var(--text-muted)]">
                      {group.items.length} 条
                    </span>
                  </div>

                  <div className="relative space-y-2.5 pl-4 before:absolute before:bottom-2 before:left-1.5 before:top-2 before:w-px before:bg-[var(--border-subtle)]">
                    {group.items.map((item) => {
                      const sentMeta = SENTIMENT_META[item.sentiment];
                      const isSec = item.source === "sec_8k";
                      const hasWatch = item.symbols.some((s) => watchlistSet.has(s));
                      const highlightBorder = hasWatch
                        ? "border-l-2 border-l-amber-400"
                        : isSec
                          ? "border-l-2 border-l-sky-500"
                          : item.category === "macro"
                            ? "border-l-2 border-l-purple-500"
                            : "";

                      const optionFlow = parseOptionFlowText(item.text);
                      const { headline, body } = splitHeadlineAndBody(item.text);
                      const isLong = body.length > 130 || body.split("\n").length > 3;
                      const expanded = expandedIds.has(item.external_id);
                      const imp = isImportant(item);

                      return (
                        <article
                          key={item.external_id}
                          className={`relative rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 shadow-sm transition hover:border-[var(--border-subtle)] ${highlightBorder}`}
                        >
                          <span
                            className={`absolute -left-[13px] top-5 h-2 w-2 rounded-full ring-2 ring-[var(--bg-canvas)] ${
                              hasWatch
                                ? "bg-amber-400"
                                : imp
                                  ? "bg-sky-500"
                                  : "bg-[var(--text-muted)]/50"
                            }`}
                          />

                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono text-[11px] text-[var(--text-muted)]">
                                {formatTimestampInTz(item.published_at, timezone)}
                              </span>
                              <span
                                className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                                  optionFlow
                                    ? "bg-orange-500/15 text-orange-500"
                                    : isSec
                                      ? "bg-amber-500/15 text-amber-500"
                                      : "bg-sky-500/10 text-sky-500"
                                }`}
                              >
                                {optionFlow ? "期权异动" : isSec ? "SEC 8-K" : "市场快讯"}
                              </span>
                              {!optionFlow && (
                                <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[11px] text-[var(--text-muted)]">
                                  {CATEGORY_LABEL[item.category]}
                                </span>
                              )}
                              {optionFlow?.side && (
                                <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-primary)]">
                                  {optionFlow.side}
                                </span>
                              )}
                              {item.sentiment !== "neutral" && (
                                <span
                                  className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${sentMeta.badgeClass}`}
                                >
                                  {sentMeta.label}
                                </span>
                              )}
                            </div>

                            {item.url && item.source !== "bubbleseek" && (
                              <a
                                href={item.url}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-sky-500"
                              >
                                原文
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            )}
                          </div>

                          {optionFlow ? (
                            <OptionFlowCard flow={optionFlow} />
                          ) : (
                            <div className="mt-2 space-y-1">
                              <div
                                className={`text-sm leading-snug text-[var(--text-primary)] ${
                                  body ? "font-semibold" : ""
                                }`}
                              >
                                {headline}
                              </div>
                              {body && (
                                <div>
                                  <p
                                    className={`whitespace-pre-line text-xs leading-relaxed text-[var(--text-muted)] ${
                                      isLong && !expanded ? "line-clamp-3" : ""
                                    }`}
                                  >
                                    {body}
                                  </p>
                                  {isLong && (
                                    <button
                                      type="button"
                                      onClick={() => toggleExpand(item.external_id)}
                                      className="mt-1 inline-flex items-center gap-0.5 text-[11px] font-medium text-sky-500 hover:underline"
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

                          {!optionFlow && item.symbols.length > 0 && (
                            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                              {item.symbols.map((sym) => {
                                const inWatchlist = watchlistSet.has(sym);
                                return (
                                  <Link
                                    key={sym}
                                    to={`/stock/${sym}`}
                                    className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium transition hover:border-sky-500 hover:text-sky-500 ${
                                      inWatchlist
                                        ? "border-amber-500/40 bg-amber-500/10 text-amber-500"
                                        : "border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 text-[var(--text-primary)]"
                                    }`}
                                  >
                                    ${sym}
                                    {inWatchlist && <span className="ml-1 text-[10px]">★</span>}
                                  </Link>
                                );
                              })}
                            </div>
                          )}
                        </article>
                      );
                    })}
                  </div>
                </section>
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
      ) : (
        <AlertsConfigTab />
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
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="space-y-5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 shadow-sm">
        <div>
          <h2 className="text-base font-semibold">推送通道配置</h2>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            支持飞书自定义机器人 Webhook 与 Telegram
            Bot。仅触发事件与摘要，不设盘中延迟价格盯盘告警。
          </p>
        </div>

        <div className="space-y-4">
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
              className="mt-1.5 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm outline-none focus:border-sky-500"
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
                className="mt-1.5 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm outline-none focus:border-sky-500"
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
                className="mt-1.5 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm outline-none focus:border-sky-500"
              />
            </div>
          </div>
        </div>

        <div className="border-t border-[var(--border-subtle)] pt-4">
          <h3 className="text-sm font-semibold">非盘中事件规则开关</h3>
          <div className="mt-3 space-y-3">
            <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 p-3">
              <label className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-sm font-medium">SEC 8-K 重大公告即时推送</div>
                  <div className="text-xs text-[var(--text-muted)]">
                    同步发现全新 8-K 重大公告时立即推送（不依赖实时行情）
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={ruleSec8k}
                  onChange={(e) => setRuleSec8k(e.target.checked)}
                  className="mt-1 h-4 w-4 accent-sky-500"
                />
              </label>

              {ruleSec8k && (
                <label className="flex items-center justify-between border-t border-[var(--border-subtle)] pt-2 text-xs text-[var(--text-muted)]">
                  <span>仅推送我的自选股 ({watchlistSymbols.length} 只)</span>
                  <input
                    type="checkbox"
                    checked={ruleSec8kWatchlistOnly}
                    onChange={(e) => setRuleSec8kWatchlistOnly(e.target.checked)}
                    className="h-3.5 w-3.5 accent-sky-500"
                  />
                </label>
              )}
            </div>

            <div className="flex items-start justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 p-3">
              <div className="flex-1">
                <div className="text-sm font-medium">每日收盘自选汇总</div>
                <div className="text-xs text-[var(--text-muted)]">
                  汇总自选股当日涨跌快照与近期快讯 / 8-K
                </div>
                <button
                  type="button"
                  onClick={() => handleDigest("close")}
                  disabled={digestMutation.isPending}
                  className="mt-2 inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-medium hover:bg-[var(--bg-hover)] disabled:opacity-50"
                >
                  <Send className="h-3 w-3" />
                  立即试推一份收盘汇总
                </button>
              </div>
              <input
                type="checkbox"
                checked={ruleCloseDigest}
                onChange={(e) => setRuleCloseDigest(e.target.checked)}
                className="mt-1 h-4 w-4 accent-sky-500"
              />
            </div>

            <div className="flex items-start justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 p-3">
              <div className="flex-1">
                <div className="text-sm font-medium">盘前异动早报</div>
                <div className="text-xs text-[var(--text-muted)]">
                  盘前集中汇总自选池催化新闻与最新行情
                </div>
                <button
                  type="button"
                  onClick={() => handleDigest("premarket")}
                  disabled={digestMutation.isPending}
                  className="mt-2 inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-medium hover:bg-[var(--bg-hover)] disabled:opacity-50"
                >
                  <Send className="h-3 w-3" />
                  立即试推一份盘前早报
                </button>
              </div>
              <input
                type="checkbox"
                checked={rulePremarketDigest}
                onChange={(e) => setRulePremarketDigest(e.target.checked)}
                className="mt-1 h-4 w-4 accent-sky-500"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="button"
            onClick={handleSave}
            disabled={updateMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:opacity-90 disabled:opacity-50"
          >
            {updateMutation.isPending ? "保存中..." : "保存配置"}
          </button>
          <button
            type="button"
            onClick={handleTest}
            disabled={testMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2 text-sm font-medium text-[var(--text-primary)] shadow-sm transition hover:bg-[var(--bg-hover)] disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" />
            {testMutation.isPending ? "发送中..." : "发送测试推送"}
          </button>
          {statusMessage && (
            <span className="text-xs font-medium text-[var(--text-muted)]">{statusMessage}</span>
          )}
        </div>
      </div>

      {/* Alert Logs */}
      <div className="space-y-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 shadow-sm">
        <div>
          <h2 className="text-base font-semibold">最近推送记录</h2>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            最近 50 条飞书与 Telegram 推送执行状态
          </p>
        </div>

        {logsQuery.isLoading ? (
          <div className="py-8 text-center text-sm text-[var(--text-muted)]">加载中...</div>
        ) : (logsQuery.data?.items.length ?? 0) === 0 ? (
          <div className="rounded-lg border border-dashed border-[var(--border-subtle)] py-10 text-center text-xs text-[var(--text-muted)]">
            暂无推送记录。配置通道后可点击「发送测试推送」或「立即试推」验证连通性。
          </div>
        ) : (
          <div className="max-h-[460px] space-y-2.5 overflow-y-auto pr-1">
            {logsQuery.data?.items.map((log, idx) => (
              <div
                key={`${log.created_at}-${log.channel}-${idx}`}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 p-3 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {log.ok ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                    ) : (
                      <XCircle className="h-3.5 w-3.5 text-rose-500" />
                    )}
                    <span className="font-semibold uppercase">{log.channel}</span>
                    <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[11px] text-[var(--text-muted)]">
                      {log.rule}
                    </span>
                  </div>
                  <span className="font-mono text-[var(--text-muted)]">
                    {formatTimestampInTz(log.created_at, timezone)}
                  </span>
                </div>
                <div className="mt-1.5 font-medium text-[var(--text-primary)]">{log.title}</div>
                <div className="mt-0.5 text-[var(--text-muted)]">{log.detail}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
