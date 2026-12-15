import {
  type WireItem,
  useSyncWireFeed,
  useTestWireAlert,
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
  | "watchlist"
  | "sec_8k"
  | "macro"
  | "earnings"
  | "mover"
  | "bullish"
  | "bearish";

const CATEGORY_LABEL: Record<WireItem["category"], string> = {
  macro: "宏观",
  earnings: "财报",
  sec_8k: "SEC 8-K",
  mover: "盘前异动",
  news: "快讯",
};

const SENTIMENT_META: Record<WireItem["sentiment"], { label: string; badgeClass: string }> = {
  bullish: {
    label: "偏多",
    badgeClass: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20",
  },
  bearish: {
    label: "偏空",
    badgeClass: "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20",
  },
  neutral: {
    label: "中性",
    badgeClass: "bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-500/20",
  },
};

export function WirePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialSymbol = searchParams.get("symbol")?.trim().toUpperCase() ?? "";

  const [activeTab, setActiveTab] = useState<WireTab>("feed");
  const [filter, setFilter] = useState<FeedFilter>("all");
  const [searchQuery, setSearchQuery] = useState(initialSymbol);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [visibleCount, setVisibleCount] = useState(20);

  const timezone = usePreferencesStore((s) => s.timezone);
  const watchlistSymbols = useWatchlistStore((s) => s.symbols);
  const watchlistSet = useMemo(
    () => new Set(watchlistSymbols.map((s) => s.toUpperCase())),
    [watchlistSymbols],
  );

  const feedQuery = useWireFeed(undefined, {
    limit: 300,
    refetchIntervalMs: activeTab === "feed" && autoRefresh ? 60_000 : false,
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

  // Filter by search query first so pill counts always reflect current search scope
  const searchedItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return allItems;
    return allItems.filter(
      (item) =>
        item.text.toLowerCase().includes(q) ||
        item.symbols.some((sym) => sym.toLowerCase().includes(q)),
    );
  }, [allItems, searchQuery]);

  const counts = useMemo(() => {
    let watchlist = 0;
    let sec8k = 0;
    let macro = 0;
    let earnings = 0;
    let mover = 0;
    let bullish = 0;
    let bearish = 0;
    for (const item of searchedItems) {
      if (item.symbols.some((s) => watchlistSet.has(s))) watchlist += 1;
      if (item.category === "sec_8k") sec8k += 1;
      if (item.category === "macro") macro += 1;
      if (item.category === "earnings") earnings += 1;
      if (item.category === "mover") mover += 1;
      if (item.sentiment === "bullish") bullish += 1;
      if (item.sentiment === "bearish") bearish += 1;
    }
    return {
      all: searchedItems.length,
      watchlist,
      sec_8k: sec8k,
      macro,
      earnings,
      mover,
      bullish,
      bearish,
    };
  }, [searchedItems, watchlistSet]);

  const filteredItems = useMemo(() => {
    return searchedItems.filter((item) => {
      switch (filter) {
        case "watchlist":
          return item.symbols.some((s) => watchlistSet.has(s));
        case "sec_8k":
          return item.category === "sec_8k";
        case "macro":
          return item.category === "macro";
        case "earnings":
          return item.category === "earnings";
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

  const handleSearchChange = (value: string) => {
    setSearchQuery(value);
    setVisibleCount(20);
    if (!value.trim() && searchParams.has("symbol")) {
      searchParams.delete("symbol");
      setSearchParams(searchParams, { replace: true });
    }
  };

  const filterPills: { key: FeedFilter; label: string; count: number }[] = [
    { key: "all", label: "全部", count: counts.all },
    { key: "watchlist", label: "仅自选", count: counts.watchlist },
    { key: "sec_8k", label: "SEC 8-K", count: counts.sec_8k },
    { key: "macro", label: "宏观", count: counts.macro },
    { key: "earnings", label: "财报", count: counts.earnings },
    { key: "mover", label: "盘前异动", count: counts.mover },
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
            实时财经快讯与 SEC EDGAR 8-K 重大公告 · 支持飞书 / Telegram 事件推送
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
                : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-sky-500)]"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                autoRefresh ? "bg-emerald-500 animate-pulse" : "bg-slate-400"
              }`}
            />
            自动刷新 60s
          </button>
          <button
            type="button"
            onClick={() => syncMutation.mutate()}
            disabled={syncMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-sky-500)] shadow-sm transition hover:bg-[var(--bg-hover)] disabled:opacity-50"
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
              ? "bg-[var(--bg-surface)] text-[var(--text-sky-500)] shadow-sm"
              : "text-[var(--text-muted)] hover:text-[var(--text-sky-500)]"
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
              ? "bg-[var(--bg-surface)] text-[var(--text-sky-500)] shadow-sm"
              : "text-[var(--text-muted)] hover:text-[var(--text-sky-500)]"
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
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                      active
                        ? "bg-sky-500 text-white shadow-sm"
                        : "bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-sky-500)]"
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
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-sky-500)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Feed list */}
          {feedQuery.isLoading ? (
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-8 text-center text-sm text-[var(--text-muted)]">
              正在加载最新快讯与 SEC 8-K 公告...
            </div>
          ) : visibleItems.length === 0 ? (
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-8 text-center text-sm text-[var(--text-muted)]">
              当前筛选条件下暂无快讯记录，可点击右上角「立即同步」拉取最新数据。
            </div>
          ) : (
            <div className="space-y-2.5">
              {visibleItems.map((item) => {
                const sentMeta = SENTIMENT_META[item.sentiment];
                const isSec = item.source === "sec_8k";
                return (
                  <article
                    key={item.external_id}
                    className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 shadow-sm transition hover:border-[var(--border-subtle)]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono text-[var(--text-muted)]">
                          {formatTimestampInTz(item.published_at, timezone)}
                        </span>
                        <span
                          className={`rounded-md border px-2 py-0.5 font-medium ${
                            isSec
                              ? "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400"
                              : "border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400"
                          }`}
                        >
                          {isSec ? "SEC 8-K" : item.source === "yfinance" ? "个股资讯" : "市场快讯"}
                        </span>
                        <span className="rounded-md bg-[var(--bg-elevated)] px-2 py-0.5 text-[var(--text-muted)]">
                          {CATEGORY_LABEL[item.category]}
                        </span>
                        <span
                          className={`rounded-md border px-2 py-0.5 font-medium ${sentMeta.badgeClass}`}
                        >
                          {sentMeta.label}
                        </span>
                      </div>

                      {item.url && item.source !== "bubbleseek" && (
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-xs text-[var(--text-muted)] hover:text-sky-500"
                        >
                          原文
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>

                    <p className="mt-2.5 whitespace-pre-line text-sm leading-relaxed text-[var(--text-sky-500)]">
                      {item.text}
                    </p>

                    {item.symbols.length > 0 && (
                      <div className="mt-3 flex flex-wrap items-center gap-1.5">
                        {item.symbols.map((sym) => {
                          const inWatchlist = watchlistSet.has(sym);
                          return (
                            <Link
                              key={sym}
                              to={`/stock/${sym}`}
                              className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-xs font-medium transition hover:border-sky-500 hover:text-sky-500 ${
                                inWatchlist
                                  ? "border-sky-500/40 bg-sky-500/10 text-sky-500"
                                  : "border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 text-[var(--text-sky-500)]"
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
  const configQuery = useWireAlertConfig();
  const updateMutation = useUpdateWireAlertConfig();
  const testMutation = useTestWireAlert();
  const logsQuery = useWireAlertLogs();

  const [feishuWebhook, setFeishuWebhook] = useState("");
  const [tgToken, setTgToken] = useState("");
  const [tgChatId, setTgChatId] = useState("");
  const [ruleSec8k, setRuleSec8k] = useState(true);
  const [ruleCloseDigest, setRuleCloseDigest] = useState(false);
  const [rulePremarketDigest, setRulePremarketDigest] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!configQuery.data) return;
    setFeishuWebhook(configQuery.data.feishu_webhook ?? "");
    setTgToken(configQuery.data.telegram_bot_token ?? "");
    setTgChatId(configQuery.data.telegram_chat_id ?? "");
    setRuleSec8k(configQuery.data.rule_sec_8k_and_insider ?? true);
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
      rule_daily_close_digest: ruleCloseDigest,
      rule_premarket_mover_digest: rulePremarketDigest,
    });
    setStatusMessage("告警配置已保存");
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

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="space-y-5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 shadow-sm">
        <div>
          <h2 className="text-base font-semibold">推送通道配置</h2>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            支持飞书自定义机器人 Webhook 与 Telegram
            Bot。仅触发事件与定时摘要，不设盘中延迟价格盯盘告警。
          </p>
        </div>

        <div className="space-y-4">
          <div>
            <label
              className="block text-xs font-medium text-[var(--text-sky-500)]"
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
                className="block text-xs font-medium text-[var(--text-sky-500)]"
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
                className="block text-xs font-medium text-[var(--text-sky-500)]"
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
            <label className="flex items-start justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 p-3">
              <div>
                <div className="text-sm font-medium">SEC 8-K 与内部人重大变动</div>
                <div className="text-xs text-[var(--text-muted)]">
                  同步发现核心标的全新 8-K 重大公告时立即推送（不依赖实时行情）
                </div>
              </div>
              <input
                type="checkbox"
                checked={ruleSec8k}
                onChange={(e) => setRuleSec8k(e.target.checked)}
                className="mt-1 h-4 w-4 accent-primary"
              />
            </label>

            <label className="flex items-start justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 p-3">
              <div>
                <div className="text-sm font-medium">每日收盘自选汇总</div>
                <div className="text-xs text-[var(--text-muted)]">
                  美股收盘后汇总自选股当日涨跌、站上 EMA20 变化与重要快讯
                </div>
              </div>
              <input
                type="checkbox"
                checked={ruleCloseDigest}
                onChange={(e) => setRuleCloseDigest(e.target.checked)}
                className="mt-1 h-4 w-4 accent-primary"
              />
            </label>

            <label className="flex items-start justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 p-3">
              <div>
                <div className="text-sm font-medium">盘前异动早报</div>
                <div className="text-xs text-[var(--text-muted)]">
                  盘前集中汇总自选池与核心龙头的财报/8-K 催化新闻
                </div>
              </div>
              <input
                type="checkbox"
                checked={rulePremarketDigest}
                onChange={(e) => setRulePremarketDigest(e.target.checked)}
                className="mt-1 h-4 w-4 accent-primary"
              />
            </label>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="button"
            onClick={handleSave}
            disabled={updateMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-sky-500-foreground shadow-sm transition hover:opacity-90 disabled:opacity-50"
          >
            {updateMutation.isPending ? "保存中..." : "保存配置"}
          </button>
          <button
            type="button"
            onClick={handleTest}
            disabled={testMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2 text-sm font-medium text-[var(--text-sky-500)] shadow-sm transition hover:bg-[var(--bg-hover)] disabled:opacity-50"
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
            暂无推送记录。配置通道后可点击「发送测试推送」验证连通性。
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
                <div className="mt-1.5 font-medium text-[var(--text-sky-500)]">{log.title}</div>
                <div className="mt-0.5 text-[var(--text-muted)]">{log.detail}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
