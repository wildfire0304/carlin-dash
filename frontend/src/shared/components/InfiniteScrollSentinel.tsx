import { useEffect, useRef } from "react";

export function InfiniteScrollSentinel({
  visibleCount,
  totalCount,
  step = 20,
  onLoadMore,
}: {
  visibleCount: number;
  totalCount: number;
  step?: number;
  onLoadMore: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || visibleCount >= totalCount) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          onLoadMore();
        }
      },
      { rootMargin: "220px" },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [visibleCount, totalCount, onLoadMore]);

  if (visibleCount >= totalCount) return null;

  return (
    <div
      ref={ref}
      className="pt-3 flex items-center justify-center gap-3 text-[11px] text-[var(--text-muted)]"
    >
      <span>
        已显示 {visibleCount} / {totalCount} 条
      </span>
      <button
        type="button"
        onClick={onLoadMore}
        className="px-3 py-1 rounded-[var(--radius-pill)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] transition-colors"
      >
        加载更多 (+{Math.min(step, totalCount - visibleCount)})
      </button>
    </div>
  );
}
