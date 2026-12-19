import { Search, X } from "lucide-react";
import {
  type ButtonHTMLAttributes,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

/* ── 1. Flat Terminal Surface Card ─────────────────────────────────────── */

export function SurfaceCard({
  children,
  className = "",
  padding = "md",
}: {
  children: ReactNode;
  className?: string;
  padding?: "none" | "sm" | "md";
}) {
  const padCls = padding === "none" ? "" : padding === "sm" ? "p-3.5" : "p-4";
  return <section className={`terminal-card ${padCls} ${className}`}>{children}</section>;
}

/* ── 2. Button (primary / secondary / ghost × sm / md) ─────────────────── */

export type ButtonVariant = "primary" | "secondary" | "ghost";
export type ButtonSize = "sm" | "md";

export function Button({
  variant = "secondary",
  size = "md",
  className = "",
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
}) {
  const sizeCls = size === "sm" ? "h-7 px-2.5 text-xs gap-1.5" : "h-8 px-3 text-xs gap-1.5";
  const varCls =
    variant === "primary"
      ? "bg-[var(--accent-brand)] text-[var(--accent-brand-ink)] border-[1.5px] border-[var(--border-frame)] shadow-[var(--shadow-control)] font-bold hover:-translate-x-px hover:-translate-y-px active:translate-x-[1px] active:translate-y-[1px] active:shadow-none"
      : variant === "ghost"
        ? "bg-transparent text-[var(--text-secondary)] border border-transparent hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        : "bg-[var(--bg-surface)] text-[var(--text-primary)] border-[1.5px] border-[var(--border-strong)] shadow-[var(--shadow-control)] hover:border-[var(--border-frame)] hover:bg-[var(--bg-hover)] hover:-translate-x-px hover:-translate-y-px active:translate-x-[1px] active:translate-y-[1px] active:shadow-none";
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center rounded-[var(--radius-control)] font-semibold transition-all disabled:opacity-50 cursor-pointer ${sizeCls} ${varCls} ${className}`}
      {...props}
    />
  );
}

/* ── 3. Segmented Tabs (single unified tab bar style across all pages) ─── */

export interface SegmentedTabItem<T extends string> {
  key: T;
  label: string;
  count?: number;
  icon?: ReactNode;
  disabled?: boolean;
}

export function SegmentedTabs<T extends string>({
  items,
  value,
  onChange,
  size = "md",
  className = "",
}: {
  items: SegmentedTabItem<T>[];
  value: T;
  onChange: (key: T) => void;
  size?: "sm" | "md";
  className?: string;
}) {
  const btnSize = size === "sm" ? "h-7 px-2.5 text-xs" : "h-8 px-3 text-xs";
  const wrapRef = useRef<HTMLDivElement>(null);
  const btnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [pill, setPill] = useState<{ x: number; y: number; w: number; h: number } | null>(null);

  const measure = useCallback(() => {
    const wrap = wrapRef.current;
    const el = btnRefs.current[value];
    if (!wrap || !el) return;
    const wr = wrap.getBoundingClientRect();
    const er = el.getBoundingClientRect();
    const next = {
      x: er.left - wr.left - wrap.clientLeft,
      y: er.top - wr.top - wrap.clientTop,
      w: er.width,
      h: er.height,
    };
    setPill((prev) =>
      prev &&
      Math.abs(prev.x - next.x) < 0.5 &&
      Math.abs(prev.y - next.y) < 0.5 &&
      Math.abs(prev.w - next.w) < 0.5 &&
      Math.abs(prev.h - next.h) < 0.5
        ? prev
        : next,
    );
  }, [value]);

  // Re-measure on every commit (cheap) so label/count/width changes keep the pill glued.
  useLayoutEffect(() => {
    measure();
  });

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [measure]);

  return (
    <div
      ref={wrapRef}
      className={`relative inline-flex items-center gap-0.5 rounded-[var(--radius-control)] border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-canvas)] p-0.5 ${className}`}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute left-0 top-0 rounded-[var(--radius-pill)] border border-[var(--border-frame)] bg-[var(--inverse-bg)] shadow-[var(--shadow-pill-active)] transition-[transform,width,height] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]"
        style={
          pill
            ? {
                width: pill.w,
                height: pill.h,
                transform: `translate3d(${pill.x}px, ${pill.y}px, 0)`,
                opacity: 1,
              }
            : { opacity: 0 }
        }
      />
      {items.map((item) => {
        const active = item.key === value;
        return (
          <button
            key={item.key}
            ref={(node) => {
              btnRefs.current[item.key] = node;
            }}
            type="button"
            disabled={item.disabled}
            onClick={() => onChange(item.key)}
            className={`relative z-10 inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-pill)] border border-transparent font-semibold transition-colors duration-150 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${btnSize} ${
              active
                ? "text-[var(--inverse-ink)] font-bold"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            {item.icon}
            <span>{item.label}</span>
            {item.count !== undefined && (
              <span className="font-num text-[11px] opacity-75">{item.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/* ── 4. Filter Pill (unified height h-7, single solid vs multi soft) ───── */

export function FilterPill({
  label,
  count,
  active,
  mode = "single",
  onClick,
  className = "",
}: {
  label: string;
  count?: number;
  active: boolean;
  mode?: "single" | "multi";
  onClick: () => void;
  className?: string;
}) {
  const activeCls =
    mode === "single"
      ? "bg-[var(--inverse-bg)] text-[var(--inverse-ink)] border-[var(--border-frame)] shadow-[var(--shadow-pill-active)] font-bold"
      : "bg-[var(--accent-brand)] text-[var(--accent-brand-ink)] border-[var(--border-frame)] shadow-[var(--shadow-pill-active)] font-bold";
  const idleCls =
    "bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-strong)] hover:border-[var(--border-frame)] hover:text-[var(--text-primary)]";

  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex h-7 items-center gap-1 rounded-[var(--radius-control)] border-[1.5px] px-2.5 text-xs font-semibold transition-all cursor-pointer whitespace-nowrap active:translate-x-[1px] active:translate-y-[1px] active:shadow-none ${
        active ? activeCls : idleCls
      } ${className}`}
    >
      <span>{label}</span>
      {count !== undefined && <span className="font-num text-[11px] opacity-80">{count}</span>}
    </button>
  );
}

/* ── 5. Semantic Badge (strict one-color-one-meaning) ──────────────────── */

export type BadgeTone =
  | "neutral"
  | "brand"
  | "secondary"
  | "warn"
  | "up"
  | "down"
  | "ok"
  | "danger";

const BADGE_TONE_CLASS: Record<BadgeTone, string> = {
  neutral:
    "bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-subtle)]",
  brand:
    "bg-[var(--accent-brand-soft)] text-[var(--accent-brand)] border border-[var(--accent-brand-border)]",
  secondary:
    "bg-[var(--accent-secondary-soft)] text-[var(--accent-secondary)] border border-[var(--accent-secondary-border)]",
  warn: "bg-[var(--accent-warn-soft)] text-[var(--accent-warn)] border border-[var(--accent-warn-border)]",
  up: "bg-[var(--up-bg)] text-[var(--up)] border border-[var(--up)]/45",
  down: "bg-[var(--down-bg)] text-[var(--down)] border border-[var(--down)]/45",
  ok: "bg-[var(--status-ok-bg)] text-[var(--status-ok)] border border-[var(--status-ok)]/45",
  danger:
    "bg-[var(--status-danger-bg)] text-[var(--status-danger)] border border-[var(--status-danger)]/45",
};

export function Badge({
  children,
  tone = "neutral",
  className = "",
}: {
  children: ReactNode;
  tone?: BadgeTone;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-[var(--radius-pill)] px-1.5 py-0.5 font-num text-[11px] font-bold leading-none whitespace-nowrap shrink-0 ${BADGE_TONE_CLASS[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

/* ── 6. Unified Search Input (h-8, consistent radius & clear button) ───── */

export function SearchInput({
  value,
  onChange,
  placeholder = "搜索代码 / 关键词...",
  className = "",
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
}) {
  return (
    <div className={`relative ${className}`}>
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="h-8 w-full rounded-[var(--radius-control)] border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-canvas)] pl-8 pr-7 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none transition-colors focus:border-[var(--accent-brand)]"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label="清空搜索"
          className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

/* ── 7. Unified Skeleton Block ──────────────────────────────────────────── */

export function Skeleton({ className = "" }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse rounded-[var(--radius-pill)] bg-[var(--bg-elevated)] ${className}`}
    />
  );
}
