import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronUp, ExternalLink, RefreshCw, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

/**
 * Public, login-free tweet summary feed shared as a standalone link (/tweets).
 *
 * Deliberately independent from the private terminal: no auth/me call, no app shell,
 * no watchlist store, no link back to internal pages. Talks only to the read-only
 * `/api/v1/public/tweets` endpoint.
 */

type Direction = "偏多" | "偏空" | "中性";
type DirectionFilter = "" | Direction;

interface PublicTweetCard {
  id: string;
  author: string;
  handle: string;
  direction: Direction;
  tickers: string[];
  theme: string;
  summary: string;
  ai_comment: string;
  risk: string;
  target: string;
  kind: "original" | "quote";
  original_text: string;
  quoted_author: string;
  quoted_handle: string;
  quoted_text: string;
  quoted_url: string;
  image_url: string;
  source_url: string;
  time_text: string;
  created_at: string;
  updated_at: string;
}

interface PublicTweetsResponse {
  items: PublicTweetCard[];
  count: number;
}

const PAGE_SIZE = 60;

const DIRECTION_OPTIONS: { value: DirectionFilter; label: string }[] = [
  { value: "", label: "全部" },
  { value: "偏多", label: "偏多" },
  { value: "偏空", label: "偏空" },
  { value: "中性", label: "中性" },
];

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

async function fetchPublicTweets(
  direction: DirectionFilter,
  ticker: string,
): Promise<PublicTweetsResponse> {
  const params = new URLSearchParams({ limit: "300" });
  if (direction) params.set("direction", direction);
  if (ticker) params.set("ticker", ticker);
  const res = await fetch(`/api/v1/public/tweets?${params.toString()}`, {
    credentials: "omit",
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return (await res.json()) as PublicTweetsResponse;
}

function directionTextClass(direction: Direction): string {
  if (direction === "偏多") return "text-[var(--up)]";
  if (direction === "偏空") return "text-[var(--down)]";
  return "text-[var(--text-muted)]";
}

function directionEdge(direction: Direction): string {
  if (direction === "偏多") {
    return "linear-gradient(90deg, transparent, var(--up) 18%, var(--up) 82%, transparent)";
  }
  if (direction === "偏空") {
    return "linear-gradient(90deg, transparent, var(--down) 18%, var(--down) 82%, transparent)";
  }
  return "linear-gradient(90deg, transparent, var(--border-strong) 25%, var(--border-strong) 75%, transparent)";
}

export function PublicTweetsPage() {
  const [direction, setDirection] = useState<DirectionFilter>("");
  const [ticker, setTicker] = useState("");
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    document.title = "推特观点 · 精选摘要";
  }, []);

  const query = useQuery({
    queryKey: ["public-tweets", direction, ticker],
    queryFn: () => fetchPublicTweets(direction, ticker),
    refetchInterval: 60_000,
    staleTime: 20_000,
    retry: 1,
    refetchOnWindowFocus: true,
  });

  const items = useMemo(() => query.data?.items ?? [], [query.data]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (it) =>
        it.theme.toLowerCase().includes(q) ||
        it.summary.toLowerCase().includes(q) ||
        it.ai_comment.toLowerCase().includes(q) ||
        it.target.toLowerCase().includes(q) ||
        it.risk.toLowerCase().includes(q) ||
        it.original_text.toLowerCase().includes(q) ||
        it.author.toLowerCase().includes(q) ||
        it.handle.toLowerCase().includes(q) ||
        it.tickers.some((t) => t.toLowerCase().includes(q)),
    );
  }, [items, search]);

  const toggleExpanded = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const hasActiveFilter = Boolean(direction || ticker || search.trim());
  // Reset progressive rendering whenever the filter changes, without an effect.
  const filterKey = `${direction}|${ticker}|${search}`;
  const [visibleState, setVisibleState] = useState({ key: filterKey, count: PAGE_SIZE });
  const visibleCount = visibleState.key === filterKey ? visibleState.count : PAGE_SIZE;
  const showMore = () => setVisibleState({ key: filterKey, count: visibleCount + PAGE_SIZE });
  const visibleCards = filtered.slice(0, visibleCount);

  return (
    <div className="min-h-dvh bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <div className="mx-auto w-full max-w-[760px] px-3 pb-12 pt-[calc(1.25rem_+_env(safe-area-inset-top))] sm:px-5 sm:pt-8">
        {/* Standalone header — intentionally no navigation into the private terminal */}
        <header className="mb-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-[20px] font-semibold leading-tight tracking-tight sm:text-[22px]">
              推特观点
            </h1>
            <p className="mt-1 text-[12px] leading-relaxed text-[var(--text-muted)]">
              美股大V推文与 AI 要点摘要 · 每 60 秒自动更新
            </p>
          </div>
          <button
            type="button"
            onClick={() => void query.refetch()}
            disabled={query.isFetching}
            aria-label="刷新"
            className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${query.isFetching ? "animate-spin" : ""}`} />
          </button>
        </header>

        {/* Sticky filter bar */}
        <div className="sticky top-0 z-10 -mx-3 mb-3 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/95 px-3 py-2.5 backdrop-blur-md sm:-mx-5 sm:px-5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5">
              {DIRECTION_OPTIONS.map((opt) => {
                const active = direction === opt.value;
                return (
                  <button
                    key={opt.value || "all"}
                    type="button"
                    onClick={() => setDirection(opt.value)}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      active
                        ? "bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                        : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <div className="relative min-w-0 flex-1 basis-[180px]">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="搜索代码、作者或关键词"
                className="h-8 w-full rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] pl-8 pr-3 text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
              />
            </div>

            {ticker && (
              <button
                type="button"
                onClick={() => setTicker("")}
                className="inline-flex h-8 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 font-num text-[11px] font-semibold text-[var(--accent-brand)]"
                title="清除代码筛选"
              >
                ${ticker}
                <span aria-hidden="true" className="text-[var(--text-muted)]">
                  ×
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Feed */}
        {query.isLoading ? (
          <div className="space-y-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={`pt-sk-${i.toString()}`} className="terminal-card space-y-2.5 p-4">
                <div className="h-4 w-32 animate-pulse rounded bg-[var(--bg-elevated)]" />
                <div className="h-4 w-3/4 animate-pulse rounded bg-[var(--bg-elevated)]" />
                <div className="h-14 w-full animate-pulse rounded bg-[var(--bg-elevated)]" />
              </div>
            ))}
          </div>
        ) : query.isError ? (
          <div className="terminal-card space-y-2 p-6 text-center">
            <div className="text-[13px] font-medium text-[var(--text-primary)]">加载失败</div>
            <div className="text-[12px] text-[var(--text-muted)]">网络异常，请稍后重试</div>
            <button
              type="button"
              onClick={() => void query.refetch()}
              className="mt-1 inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] px-3 py-1 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <RefreshCw className="h-3 w-3" />
              重试
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="terminal-card px-4 py-10 text-center text-[12px] text-[var(--text-muted)]">
            {items.length === 0
              ? hasActiveFilter
                ? "当前筛选条件下暂无内容"
                : "暂无更新"
              : "没有匹配的推文"}
          </div>
        ) : (
          <>
            <ul className="space-y-3">
              {visibleCards.map((card) => {
                const showOrig = expanded.has(card.id);
                const initial = (card.author || card.handle || "X").slice(0, 1).toUpperCase();
                return (
                  <li
                    key={card.id}
                    className="terminal-card relative overflow-hidden space-y-2.5 p-4"
                  >
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-0 top-0 h-[2px]"
                      style={{
                        background: directionEdge(card.direction),
                        opacity: card.direction === "中性" ? 0.8 : 0.85,
                      }}
                    />

                    {/* Author + direction */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--bg-elevated)] text-[12px] font-semibold text-[var(--text-secondary)]">
                          {initial}
                        </span>
                        <div className="min-w-0 leading-tight">
                          <div className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
                            {card.author || card.handle}
                          </div>
                          <div className="truncate font-num text-[11px] text-[var(--text-muted)]">
                            {card.handle ? `@${card.handle} · ` : ""}
                            {card.time_text}
                          </div>
                        </div>
                      </div>
                      <span
                        className={`shrink-0 text-[12px] font-semibold ${directionTextClass(card.direction)}`}
                      >
                        {card.direction}
                      </span>
                    </div>

                    {/* Tickers */}
                    {card.tickers.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {card.tickers.map((t) => {
                          const upper = t.toUpperCase();
                          const isTicker = /^[A-Z][A-Z0-9.\-]{0,6}$/.test(upper);
                          if (isTicker) {
                            return (
                              <button
                                key={t}
                                type="button"
                                onClick={() => setTicker(upper === ticker ? "" : upper)}
                                className={`font-num text-[12px] font-semibold hover:underline ${
                                  upper === ticker
                                    ? "text-[var(--accent-warn)]"
                                    : "text-[var(--accent-brand)]"
                                }`}
                              >
                                ${upper}
                              </button>
                            );
                          }
                          return (
                            <span
                              key={t}
                              className="rounded-full border border-[var(--border-subtle)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]"
                            >
                              {t}
                            </span>
                          );
                        })}
                      </div>
                    )}

                    {/* Theme + summary */}
                    <div className="space-y-1.5">
                      {card.theme && (
                        <h2 className="text-[14px] font-semibold leading-snug text-[var(--text-primary)]">
                          {card.theme}
                        </h2>
                      )}
                      {card.summary && (
                        <p className="text-[13px] leading-relaxed text-[var(--text-secondary)]">
                          {card.summary}
                        </p>
                      )}
                    </div>

                    {/* AI comment */}
                    {card.ai_comment && (
                      <div className="rounded-[var(--radius-control)] border-l-2 border-[var(--accent-brand)] bg-[var(--bg-elevated)]/55 px-2.5 py-1.5 text-[12px] leading-relaxed text-[var(--text-primary)]">
                        <span className="mr-1 font-semibold text-[var(--accent-brand)]">
                          AI 点评
                        </span>
                        {card.ai_comment}
                      </div>
                    )}

                    {/* Target / risk */}
                    {(card.target || card.risk) && (
                      <div className="space-y-1 text-[12px] leading-relaxed">
                        {card.target && (
                          <div className="text-[var(--text-secondary)]">
                            <span className="mr-1 font-medium text-[var(--text-muted)]">
                              观察点：
                            </span>
                            {card.target}
                          </div>
                        )}
                        {card.risk && (
                          <div className="text-[var(--text-secondary)]">
                            <span className="mr-1 font-medium text-[var(--accent-warn)]">
                              风险：
                            </span>
                            {card.risk}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Image */}
                    {card.image_url && (
                      <a
                        href={card.source_url || card.image_url}
                        target="_blank"
                        rel="noreferrer"
                        className="block overflow-hidden rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
                      >
                        <img
                          src={card.image_url}
                          alt={card.theme || "tweet image"}
                          className="max-h-[420px] w-full object-contain"
                          loading="lazy"
                          onError={(e) => {
                            e.currentTarget.parentElement?.style.setProperty("display", "none");
                          }}
                        />
                      </a>
                    )}

                    {/* Footer */}
                    <div className="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)]/60 pt-2">
                      {card.original_text ? (
                        <button
                          type="button"
                          onClick={() => toggleExpanded(card.id)}
                          className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                        >
                          {showOrig ? (
                            <>
                              收起原文 <ChevronUp className="h-3.5 w-3.5" />
                            </>
                          ) : (
                            <>
                              {card.kind === "quote" ? "原文与引用" : "查看原文"}
                              <ChevronDown className="h-3.5 w-3.5" />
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
                          className="inline-flex shrink-0 items-center gap-1 text-[12px] text-[var(--text-muted)] hover:text-[var(--accent-brand)]"
                        >
                          原推
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                    </div>

                    {showOrig && (
                      <div className="space-y-2 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-3 text-[12px]">
                        <p className="whitespace-pre-line leading-relaxed text-[var(--text-secondary)]">
                          {decodeHtmlEntities(card.original_text)}
                        </p>
                        {card.kind === "quote" && card.quoted_text && (
                          <div className="space-y-1 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5">
                            <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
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
                                  className="inline-flex shrink-0 items-center gap-0.5 hover:text-[var(--accent-brand)]"
                                >
                                  原文 <ExternalLink className="h-3 w-3" />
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
                  </li>
                );
              })}
            </ul>
            {filtered.length > visibleCount && (
              <div className="mt-4 flex justify-center">
                <button
                  type="button"
                  onClick={showMore}
                  className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-1.5 text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
                >
                  加载更早的推文（剩余 {filtered.length - visibleCount} 条）
                </button>
              </div>
            )}
          </>
        )}

        <footer className="mt-8 text-center text-[11px] leading-relaxed text-[var(--text-muted)]">
          内容整理自公开推文，AI 摘要仅供参考，不构成投资建议。
        </footer>
      </div>
    </div>
  );
}
