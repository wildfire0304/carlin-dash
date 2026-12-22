import type { GlossaryCategory, GlossaryTerm } from "@/features/glossary/api";
import { useGlossaryProgressStore } from "@/shared/stores/glossaryProgress";
import {
  ArrowRight,
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  Lightbulb,
  RotateCcw,
  Shuffle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";

interface FlashcardDeckProps {
  terms: GlossaryTerm[];
  categoryMap: Map<string, GlossaryCategory>;
  showEnglish: boolean;
}

export function FlashcardDeck({ terms, categoryMap, showEnglish }: FlashcardDeckProps) {
  const { masteredIds, bookmarkedIds, toggleMastered, markMastered, toggleBookmark } =
    useGlossaryProgressStore();
  const masteredSet = useMemo(() => new Set(masteredIds), [masteredIds]);
  const bookmarkedSet = useMemo(() => new Set(bookmarkedIds), [bookmarkedIds]);

  const [order, setOrder] = useState<number[]>(() => terms.map((_, i) => i));
  const [cursor, setCursor] = useState(0);
  const [revealed, setRevealed] = useState(false);

  // Reset deck order when the filtered term list changes
  const termsKey = useMemo(
    () => `${terms.length}:${terms[0]?.id ?? ""}:${terms[terms.length - 1]?.id ?? ""}`,
    [terms],
  );

  useEffect(() => {
    setOrder(terms.map((_, i) => i));
    setCursor(0);
    setRevealed(false);
  }, [termsKey, terms.length]);

  const total = order.length;
  const safeCursor = total > 0 ? Math.min(cursor, total - 1) : 0;
  const currentTerm = total > 0 ? terms[order[safeCursor]] : undefined;

  const goNext = useCallback(() => {
    if (total === 0) return;
    setRevealed(false);
    setCursor((c) => (c + 1) % total);
  }, [total]);

  const goPrev = useCallback(() => {
    if (total === 0) return;
    setRevealed(false);
    setCursor((c) => (c - 1 + total) % total);
  }, [total]);

  const shuffleDeck = useCallback(() => {
    setOrder((prev) => {
      const next = [...prev];
      for (let i = next.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [next[i], next[j]] = [next[j], next[i]];
      }
      return next;
    });
    setCursor(0);
    setRevealed(false);
  }, []);

  const handleMarkAndNext = useCallback(() => {
    if (!currentTerm) return;
    markMastered(currentTerm.id, true);
    goNext();
  }, [currentTerm, markMastered, goNext]);

  // Keyboard shortcuts for fast study
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.code === "Space") {
        e.preventDefault();
        setRevealed((r) => !r);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        goNext();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        goPrev();
      } else if (e.key.toLowerCase() === "m" && currentTerm) {
        e.preventDefault();
        toggleMastered(currentTerm.id);
      } else if (e.key.toLowerCase() === "b" && currentTerm) {
        e.preventDefault();
        toggleBookmark(currentTerm.id);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [currentTerm, goNext, goPrev, toggleMastered, toggleBookmark]);

  if (!currentTerm) {
    return (
      <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-10 text-center">
        <p className="text-sm font-medium text-[var(--text-primary)]">当前筛选条件下没有可练习的术语</p>
        <p className="mt-1.5 text-xs text-[var(--text-muted)]">
          可以切换分类、清空搜索词，或将状态筛选改回「全部」。
        </p>
      </div>
    );
  }

  const isMastered = masteredSet.has(currentTerm.id);
  const isBookmarked = bookmarkedSet.has(currentTerm.id);
  const cat = categoryMap.get(currentTerm.cat);
  const deckMasteredCount = terms.reduce((acc, t) => acc + (masteredSet.has(t.id) ? 1 : 0), 0);

  return (
    <div className="max-w-3xl mx-auto space-y-4">
      {/* Top deck bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
        <div className="flex items-center gap-3">
          <span className="font-num font-semibold text-[var(--text-primary)]">
            {safeCursor + 1} / {total}
          </span>
          <span className="text-[var(--text-muted)]">
            本组已掌握{" "}
            <span className="font-num text-[var(--status-ok)] font-medium">{deckMasteredCount}</span> /{" "}
            <span className="font-num">{total}</span>
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={shuffleDeck}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
          >
            <Shuffle className="w-3.5 h-3.5" />
            <span>随机打乱</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setCursor(0);
              setRevealed(false);
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>从头开始</span>
          </button>
        </div>
      </div>

      {/* Progress bar */}
      <div className="h-1 w-full rounded-full bg-[var(--bg-elevated)] overflow-hidden border border-[var(--border-subtle)]">
        <div
          className="h-full bg-[var(--accent-brand)] transition-all duration-200"
          style={{ width: `${Math.max(2, ((safeCursor + 1) / total) * 100)}%` }}
        />
      </div>

      {/* Main Flashcard */}
      <div className="rounded-[var(--radius-card)] border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] overflow-hidden">
        {/* Card header */}
        <div className="flex items-center justify-between gap-2 px-5 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
          <div className="flex items-center gap-2 min-w-0">
            {cat && (
              <span className="px-2 py-0.5 rounded-[var(--radius-pill)] text-[11px] font-medium bg-[var(--accent-brand-soft)] text-[var(--accent-brand)] border border-[var(--accent-brand-border)]">
                {cat.name}
              </span>
            )}
            {isMastered && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[var(--radius-pill)] text-[11px] font-medium bg-[var(--status-ok-bg)] text-[var(--status-ok)]">
                <Check className="w-3 h-3" />
                已掌握
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => toggleBookmark(currentTerm.id)}
              title="加入/移出生词本 (B)"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-[var(--radius-control)] text-xs border transition-colors cursor-pointer ${
                isBookmarked
                  ? "bg-[var(--accent-warn-soft)] text-[var(--accent-warn)] border-[var(--accent-warn-border)]"
                  : "border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              }`}
            >
              <Bookmark className={`w-3.5 h-3.5 ${isBookmarked ? "fill-current" : ""}`} />
              <span>{isBookmarked ? "已收藏" : "收藏"}</span>
            </button>
            <button
              type="button"
              onClick={() => toggleMastered(currentTerm.id)}
              title="切换掌握状态 (M)"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-[var(--radius-control)] text-xs border transition-colors cursor-pointer ${
                isMastered
                  ? "bg-[var(--status-ok-bg)] text-[var(--status-ok)] border-[var(--status-ok)]/40"
                  : "border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              }`}
            >
              <Check className="w-3.5 h-3.5" />
              <span>{isMastered ? "已掌握" : "标为掌握"}</span>
            </button>
          </div>
        </div>

        {/* Front prompt area */}
        <div className="px-6 py-8 text-center">
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-[var(--text-primary)]">
            {currentTerm.zh}
          </h2>
          {currentTerm.en && currentTerm.en !== currentTerm.zh && (
            <p className="mt-1.5 font-num text-sm sm:text-base text-[var(--text-secondary)]">
              {currentTerm.en}
            </p>
          )}
          {currentTerm.aliases.length > 0 && (
            <div className="mt-4 flex flex-wrap items-center justify-center gap-1.5">
              {currentTerm.aliases.map((alias) => (
                <span
                  key={alias}
                  className="px-2 py-0.5 rounded-[var(--radius-pill)] text-[11px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-muted)]"
                >
                  {alias}
                </span>
              ))}
            </div>
          )}

          {!revealed && (
            <div className="mt-8">
              <button
                type="button"
                onClick={() => setRevealed(true)}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-[var(--radius-control)] bg-[var(--inverse-bg)] text-[var(--inverse-ink)] text-sm font-medium shadow-[var(--shadow-pill-active)] hover:opacity-90 transition-opacity cursor-pointer"
              >
                <Eye className="w-4 h-4" />
                <span>翻看大白话解释</span>
                <kbd className="ml-1 px-1.5 py-0.5 text-[10px] rounded bg-white/15 font-num">Space</kbd>
              </button>
            </div>
          )}
        </div>

        {/* Back answer area */}
        {revealed && (
          <div className="px-6 pb-6 pt-5 border-t border-dashed border-[var(--border-strong)] bg-[var(--bg-elevated)]/40 space-y-4 panel-enter">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--accent-brand)] mb-1.5">
                大白话解释
              </div>
              <p className="text-sm sm:text-[15px] leading-relaxed text-[var(--text-primary)]">
                {currentTerm.descZh}
              </p>
              {showEnglish && currentTerm.descEn && (
                <p className="mt-1.5 text-xs sm:text-[13px] leading-relaxed text-[var(--text-secondary)]">
                  {currentTerm.descEn}
                </p>
              )}
            </div>

            {currentTerm.exZh && (
              <div className="rounded-[var(--radius-control)] border-l-2 border-[var(--accent-brand)] bg-[var(--bg-surface)] px-4 py-3">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-secondary)] mb-1">
                  <Lightbulb className="w-3.5 h-3.5 text-[var(--accent-warn)]" />
                  <span>生活化例子</span>
                </div>
                <p className="text-xs sm:text-sm leading-relaxed text-[var(--text-primary)]">
                  {currentTerm.exZh}
                </p>
                {showEnglish && currentTerm.exEn && (
                  <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-muted)]">
                    {currentTerm.exEn}
                  </p>
                )}
              </div>
            )}

            {currentTerm.related && (
              <div className="pt-1">
                <Link
                  to={currentTerm.related.to}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--accent-brand)] hover:underline"
                >
                  <span>站内实操：{currentTerm.related.label}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            )}

            {/* Study decision buttons */}
            <div className="pt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)]">
              <button
                type="button"
                onClick={goNext}
                className="flex-1 min-w-[140px] py-2 px-4 rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-xs sm:text-sm font-medium text-[var(--text-primary)] transition-colors cursor-pointer"
              >
                还不太熟 · 下一张
              </button>
              <button
                type="button"
                onClick={handleMarkAndNext}
                className="flex-1 min-w-[140px] inline-flex items-center justify-center gap-1.5 py-2 px-4 rounded-[var(--radius-control)] bg-[var(--status-ok)] text-white text-xs sm:text-sm font-medium hover:opacity-90 transition-opacity cursor-pointer"
              >
                <Check className="w-4 h-4" />
                <span>已掌握 · 下一张</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Bottom navigation & shortcut hint */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <button
          type="button"
          onClick={goPrev}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-xs text-[var(--text-primary)] transition-colors cursor-pointer"
        >
          <ChevronLeft className="w-4 h-4" />
          <span>上一张</span>
        </button>

        <div className="hidden sm:flex items-center gap-3 text-[11px] text-[var(--text-muted)]">
          <span>
            <kbd className="px-1.5 py-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-num">
              Space
            </kbd>{" "}
            翻面
          </span>
          <span>
            <kbd className="px-1.5 py-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-num">
              ← / →
            </kbd>{" "}
            切卡
          </span>
          <span>
            <kbd className="px-1.5 py-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-num">
              M
            </kbd>{" "}
            掌握
          </span>
          <span>
            <kbd className="px-1.5 py-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-num">
              B
            </kbd>{" "}
            收藏
          </span>
        </div>

        <button
          type="button"
          onClick={goNext}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-xs text-[var(--text-primary)] transition-colors cursor-pointer"
        >
          <span>下一张</span>
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
