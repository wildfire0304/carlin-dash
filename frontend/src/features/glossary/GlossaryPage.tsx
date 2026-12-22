import { FlashcardDeck } from "@/features/glossary/FlashcardDeck";
import { type GlossaryCategory, type GlossaryTerm, useGlossaryDataset } from "@/features/glossary/api";
import { useGlossaryProgressStore } from "@/shared/stores/glossaryProgress";
import {
  ArrowRight,
  ArrowUp,
  BookOpen,
  Bookmark,
  Check,
  GraduationCap,
  Languages,
  Layers,
  Lightbulb,
  Loader2,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

type StudyMode = "browse" | "flashcards";
type StatusFilter = "all" | "unmastered" | "mastered" | "bookmarked";

const PAGE_SIZE = 36;

export function GlossaryPage() {
  const { data, isLoading, error } = useGlossaryDataset();
  const [searchParams, setSearchParams] = useSearchParams();
  const searchInputRef = useRef<HTMLInputElement>(null);

  const activeCat = searchParams.get("cat") || "all";
  const modeParam = searchParams.get("mode");
  const mode: StudyMode = modeParam === "flashcards" ? "flashcards" : "browse";
  const filterParam = searchParams.get("filter");
  const statusFilter: StatusFilter =
    filterParam === "unmastered" || filterParam === "mastered" || filterParam === "bookmarked"
      ? filterParam
      : "all";
  const [query, setQuery] = useState(() => searchParams.get("q") || "");
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const {
    masteredIds,
    bookmarkedIds,
    showEnglish,
    toggleMastered,
    toggleBookmark,
    setShowEnglish,
  } = useGlossaryProgressStore();

  const masteredSet = useMemo(() => new Set(masteredIds), [masteredIds]);
  const bookmarkedSet = useMemo(() => new Set(bookmarkedIds), [bookmarkedIds]);

  const updateParam = (updates: Record<string, string | null>) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(updates)) {
          if (!v || v === "all" || (k === "mode" && v === "browse")) {
            next.delete(k);
          } else {
            next.set(k, v);
          }
        }
        return next;
      },
      { replace: true },
    );
  };

  // Focus search bar on "/" shortcut when in browse mode
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (mode !== "browse") return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "/") {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mode]);

  // Reset pagination when filters or search change
  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [activeCat, statusFilter, query, mode]);

  const categoryMap = useMemo(() => {
    const map = new Map<string, GlossaryCategory>();
    for (const c of data?.categories ?? []) {
      map.set(c.id, c);
    }
    return map;
  }, [data?.categories]);

  // Precompute mastered count per category
  const catMasteredMap = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of data?.terms ?? []) {
      if (masteredSet.has(t.id)) {
        counts.set(t.cat, (counts.get(t.cat) ?? 0) + 1);
      }
    }
    return counts;
  }, [data?.terms, masteredSet]);

  const filteredTerms = useMemo(() => {
    const allTerms = data?.terms ?? [];
    const q = query.trim().toLowerCase();

    const matched: { term: GlossaryTerm; score: number }[] = [];
    for (const t of allTerms) {
      if (activeCat !== "all" && t.cat !== activeCat) continue;
      if (statusFilter === "mastered" && !masteredSet.has(t.id)) continue;
      if (statusFilter === "unmastered" && masteredSet.has(t.id)) continue;
      if (statusFilter === "bookmarked" && !bookmarkedSet.has(t.id)) continue;

      if (!q) {
        matched.push({ term: t, score: 0 });
        continue;
      }

      const zhLower = t.zh.toLowerCase();
      const enLower = t.en.toLowerCase();
      const aliasHit = t.aliases.some((a) => a.toLowerCase().includes(q));
      const exactTitle = zhLower === q || enLower === q;
      const titleHit = zhLower.includes(q) || enLower.includes(q);
      const bodyHit =
        t.descZh.toLowerCase().includes(q) ||
        t.descEn.toLowerCase().includes(q) ||
        t.exZh.toLowerCase().includes(q);

      if (exactTitle) {
        matched.push({ term: t, score: 100 });
      } else if (titleHit) {
        matched.push({ term: t, score: 60 });
      } else if (aliasHit) {
        matched.push({ term: t, score: 40 });
      } else if (bodyHit) {
        matched.push({ term: t, score: 10 });
      }
    }

    if (q) {
      matched.sort((a, b) => b.score - a.score);
    }
    return matched.map((m) => m.term);
  }, [data?.terms, activeCat, statusFilter, query, masteredSet, bookmarkedSet]);

  const activeCategoryObj = activeCat !== "all" ? categoryMap.get(activeCat) : undefined;
  const totalTerms = data?.total ?? 0;
  const masteredCount = masteredIds.length;
  const progressPct = totalTerms > 0 ? Math.round((masteredCount / totalTerms) * 1000) / 10 : 0;
  const visibleTerms = filteredTerms.slice(0, visibleCount);
  const hasMore = visibleCount < filteredTerms.length;

  if (isLoading) {
    return (
      <div className="min-h-[45vh] flex items-center justify-center gap-2 text-xs text-[var(--text-secondary)]">
        <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-brand)]" />
        <span>正在加载金融术语与 PA/ICT 知识库...</span>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="rounded-[var(--radius-card)] border border-[var(--status-danger)]/40 bg-[var(--status-danger-bg)] p-6 text-sm text-[var(--status-danger)]">
        术语库加载失败：{error instanceof Error ? error.message : "未知错误"}
      </div>
    );
  }

  return (
    <div className="space-y-4 pb-12 panel-enter">
      {/* Header & Progress Banner */}
      <section className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 sm:p-5 shadow-[var(--shadow-card)]">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg sm:text-xl font-bold tracking-tight text-[var(--text-primary)] flex items-center gap-2">
                <BookOpen className="w-5 h-5 text-[var(--accent-brand)]" />
                <span>金融术语学习库</span>
              </h1>
              <span className="px-2 py-0.5 rounded-[var(--radius-pill)] text-[11px] font-num font-medium bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-secondary)]">
                {totalTerms.toLocaleString()} 条 · {data.categories.length} 大分类
              </span>
            </div>
            <p className="text-xs sm:text-[13px] text-[var(--text-secondary)]">
              中英双语大白话解释 + 生活化例子。支持按分类速查、生词本收藏与闪卡抽认练习，学习进度自动保存在本地。
            </p>
          </div>

          {/* Right: Mode switch + English toggle */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-0.5">
              <button
                type="button"
                onClick={() => updateParam({ mode: "browse" })}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--radius-pill)] text-xs font-medium transition-colors cursor-pointer ${
                  mode === "browse"
                    ? "bg-[var(--inverse-bg)] text-[var(--inverse-ink)] shadow-[var(--shadow-pill-active)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>词典浏览</span>
              </button>
              <button
                type="button"
                onClick={() => updateParam({ mode: "flashcards" })}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--radius-pill)] text-xs font-medium transition-colors cursor-pointer ${
                  mode === "flashcards"
                    ? "bg-[var(--inverse-bg)] text-[var(--inverse-ink)] shadow-[var(--shadow-pill-active)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                <GraduationCap className="w-3.5 h-3.5" />
                <span>闪卡记忆</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowEnglish(!showEnglish)}
              title="切换中英双语显示"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[var(--radius-control)] border text-xs font-medium transition-colors cursor-pointer ${
                showEnglish
                  ? "bg-[var(--accent-brand-soft)] text-[var(--accent-brand)] border-[var(--accent-brand-border)]"
                  : "bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Languages className="w-3.5 h-3.5" />
              <span>{showEnglish ? "双语对照" : "仅看中文"}</span>
            </button>
          </div>
        </div>

        {/* Learning progress bar */}
        <div className="mt-4 pt-3.5 border-t border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center gap-3">
          <div className="flex-1 space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[var(--text-secondary)] flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[var(--accent-brand)]" />
                <span>学习掌握进度</span>
              </span>
              <span className="font-num text-[var(--text-primary)] font-medium">
                {masteredCount} / {totalTerms}{" "}
                <span className="text-[var(--text-muted)]">({progressPct}%)</span>
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-[var(--bg-elevated)] overflow-hidden border border-[var(--border-subtle)]">
              <div
                className="h-full bg-[var(--status-ok)] transition-all duration-300"
                style={{ width: `${Math.min(100, progressPct)}%` }}
              />
            </div>
          </div>

          <div className="flex items-center gap-3 text-xs shrink-0">
            <button
              type="button"
              onClick={() =>
                updateParam({ filter: statusFilter === "bookmarked" ? "all" : "bookmarked" })
              }
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[var(--radius-control)] border transition-colors cursor-pointer ${
                statusFilter === "bookmarked"
                  ? "bg-[var(--accent-warn-soft)] text-[var(--accent-warn)] border-[var(--accent-warn-border)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Bookmark className="w-3.5 h-3.5" />
              <span>生词本</span>
              <span className="font-num font-semibold">{bookmarkedIds.length}</span>
            </button>
          </div>
        </div>
      </section>

      {/* Category Pills */}
      <section className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-thin">
        <button
          type="button"
          onClick={() => updateParam({ cat: "all" })}
          className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--radius-control)] border text-xs font-medium transition-colors cursor-pointer ${
            activeCat === "all"
              ? "bg-[var(--inverse-bg)] text-[var(--inverse-ink)] border-[var(--inverse-bg)] shadow-[var(--shadow-pill-active)]"
              : "bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          }`}
        >
          <span>全部</span>
          <span className="font-num text-[11px] opacity-75">{totalTerms}</span>
        </button>

        {data.categories.map((cat) => {
          const isActive = activeCat === cat.id;
          const catMastered = catMasteredMap.get(cat.id) ?? 0;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => updateParam({ cat: cat.id })}
              className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--radius-control)] border text-xs font-medium transition-colors cursor-pointer ${
                isActive
                  ? "bg-[var(--inverse-bg)] text-[var(--inverse-ink)] border-[var(--inverse-bg)] shadow-[var(--shadow-pill-active)]"
                  : "bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              }`}
            >
              <span>{cat.name}</span>
              <span className="font-num text-[11px] opacity-75">
                {catMastered > 0 ? `${catMastered}/${cat.count}` : cat.count}
              </span>
            </button>
          );
        })}
      </section>

      {/* Active Category Intro */}
      {activeCategoryObj && (
        <div className="rounded-[var(--radius-control)] border-l-2 border-[var(--accent-brand)] bg-[var(--bg-surface)] px-4 py-2.5 flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-1 border border-[var(--border-subtle)]">
          <div className="text-xs sm:text-[13px] text-[var(--text-primary)]">
            <span className="font-semibold text-[var(--accent-brand)] mr-2">
              {activeCategoryObj.name}
            </span>
            <span>{activeCategoryObj.descZh}</span>
          </div>
          {showEnglish && activeCategoryObj.descEn && (
            <span className="text-[11px] italic text-[var(--text-muted)] shrink-0">
              {activeCategoryObj.descEn}
            </span>
          )}
        </div>
      )}

      {/* Search & Status Filter Bar */}
      <section className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={searchInputRef}
            type="text"
            value={query}
            onChange={(e) => {
              const val = e.target.value;
              setQuery(val);
              updateParam({ q: val.trim() ? val : null });
            }}
            placeholder="搜索中英文术语、别名或大白话解释（按 / 快捷聚焦，例如：FVG、BOS、H2、POC、市盈率）..."
            className="w-full pl-9 pr-9 py-2 rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--bg-surface)] text-xs sm:text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-brand)]"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                updateParam({ q: null });
              }}
              aria-label="清空搜索"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0 overflow-x-auto">
          {(
            [
              ["all", "全部"],
              ["unmastered", "未掌握"],
              ["mastered", "已掌握"],
              ["bookmarked", "生词本"],
            ] as [StatusFilter, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => updateParam({ filter: key })}
              className={`px-2.5 py-2 rounded-[var(--radius-control)] border text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                statusFilter === key
                  ? "bg-[var(--accent-brand-soft)] text-[var(--accent-brand)] border-[var(--accent-brand-border)]"
                  : "bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      {/* Main Content: Flashcards OR Dictionary Grid */}
      {mode === "flashcards" ? (
        <FlashcardDeck
          terms={filteredTerms}
          categoryMap={categoryMap}
          showEnglish={showEnglish}
        />
      ) : (
        <>
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span>
              共匹配{" "}
              <span className="font-num font-semibold text-[var(--text-primary)]">
                {filteredTerms.length}
              </span>{" "}
              条术语
              {filteredTerms.length > visibleTerms.length && (
                <span>（当前显示前 {visibleTerms.length} 条）</span>
              )}
            </span>
            {filteredTerms.length > 0 && (
              <button
                type="button"
                onClick={() => updateParam({ mode: "flashcards" })}
                className="inline-flex items-center gap-1 text-[var(--accent-brand)] hover:underline cursor-pointer"
              >
                <GraduationCap className="w-3.5 h-3.5" />
                <span>用这 {filteredTerms.length} 条开始闪卡练习</span>
              </button>
            )}
          </div>

          {visibleTerms.length === 0 ? (
            <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-10 text-center">
              <p className="text-sm font-medium text-[var(--text-primary)]">没有找到匹配的术语</p>
              <p className="mt-1.5 text-xs text-[var(--text-muted)]">
                试试换个关键词，或者切换回「全部」分类和状态。
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
              {visibleTerms.map((term) => {
                const isMastered = masteredSet.has(term.id);
                const isBookmarked = bookmarkedSet.has(term.id);
                const cat = categoryMap.get(term.cat);

                return (
                  <article
                    key={term.id}
                    className={`rounded-[var(--radius-card)] border bg-[var(--bg-surface)] p-4 flex flex-col justify-between gap-3 transition-colors ${
                      isMastered
                        ? "border-[var(--status-ok)]/35 bg-[var(--bg-surface)]"
                        : "border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
                    }`}
                  >
                    <div className="space-y-2.5">
                      {/* Card Header */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <h3 className="text-[15px] font-bold text-[var(--text-primary)] leading-snug">
                              {term.zh}
                            </h3>
                            {activeCat === "all" && cat && (
                              <button
                                type="button"
                                onClick={() => updateParam({ cat: cat.id })}
                                className="px-1.5 py-0.5 rounded-[var(--radius-pill)] text-[10px] font-medium bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--accent-brand)] hover:border-[var(--accent-brand-border)] cursor-pointer"
                              >
                                {cat.name}
                              </button>
                            )}
                          </div>
                          {term.en && term.en !== term.zh && (
                            <p className="mt-0.5 font-num text-xs text-[var(--text-secondary)]">
                              {term.en}
                            </p>
                          )}
                        </div>

                        {/* Quick actions */}
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => toggleBookmark(term.id)}
                            title={isBookmarked ? "移出生词本" : "加入生词本"}
                            className={`p-1.5 rounded-[var(--radius-control)] border transition-colors cursor-pointer ${
                              isBookmarked
                                ? "bg-[var(--accent-warn-soft)] text-[var(--accent-warn)] border-[var(--accent-warn-border)]"
                                : "border-transparent text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                            }`}
                          >
                            <Bookmark
                              className={`w-3.5 h-3.5 ${isBookmarked ? "fill-current" : ""}`}
                            />
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleMastered(term.id)}
                            title={isMastered ? "取消已掌握" : "标为已掌握"}
                            className={`inline-flex items-center gap-1 px-2 py-1 rounded-[var(--radius-control)] border text-[11px] font-medium transition-colors cursor-pointer ${
                              isMastered
                                ? "bg-[var(--status-ok-bg)] text-[var(--status-ok)] border-[var(--status-ok)]/40"
                                : "border-[var(--border-subtle)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                            }`}
                          >
                            <Check className="w-3 h-3" />
                            <span>{isMastered ? "已掌握" : "掌握"}</span>
                          </button>
                        </div>
                      </div>

                      {/* Aliases */}
                      {term.aliases.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1">
                          {term.aliases.map((alias) => (
                            <span
                              key={alias}
                              className="px-1.5 py-0.5 rounded-[var(--radius-pill)] text-[10px] bg-[var(--bg-elevated)] text-[var(--text-muted)]"
                            >
                              {alias}
                            </span>
                          ))}
                        </div>
                      )}

                      {/* Plain explanation */}
                      <div className="space-y-1">
                        <p className="text-[13px] leading-relaxed text-[var(--text-primary)]">
                          {term.descZh}
                        </p>
                        {showEnglish && term.descEn && (
                          <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                            {term.descEn}
                          </p>
                        )}
                      </div>

                      {/* Everyday example */}
                      {term.exZh && (
                        <div className="rounded-[var(--radius-control)] border-l-2 border-[var(--accent-brand)]/70 bg-[var(--bg-elevated)]/70 px-3 py-2 space-y-1">
                          <div className="flex items-center gap-1 text-[10px] font-semibold text-[var(--text-muted)]">
                            <Lightbulb className="w-3 h-3 text-[var(--accent-warn)]" />
                            <span>举个例子</span>
                          </div>
                          <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                            {term.exZh}
                          </p>
                          {showEnglish && term.exEn && (
                            <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
                              {term.exEn}
                            </p>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Related in-app route */}
                    {term.related && (
                      <div className="pt-2 border-t border-[var(--border-subtle)] flex items-center justify-end">
                        <Link
                          to={term.related.to}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-brand)] hover:underline"
                        >
                          <span>{term.related.label}</span>
                          <ArrowRight className="w-3 h-3" />
                        </Link>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}

          {/* Pagination Footer */}
          {visibleTerms.length > 0 && (
            <div className="flex items-center justify-center gap-3 pt-2">
              {hasMore ? (
                <button
                  type="button"
                  onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
                  className="px-5 py-2 rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-xs font-medium text-[var(--text-primary)] shadow-[var(--shadow-card)] transition-colors cursor-pointer"
                >
                  加载更多（还有 {filteredTerms.length - visibleTerms.length} 条）
                </button>
              ) : (
                <span className="text-xs text-[var(--text-muted)]">
                  已展示全部 {filteredTerms.length} 条结果
                </span>
              )}
              {visibleTerms.length > PAGE_SIZE && (
                <button
                  type="button"
                  onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                  <span>回顶部</span>
                </button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
