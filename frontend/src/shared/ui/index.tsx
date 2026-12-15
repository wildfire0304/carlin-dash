import { Search, X } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode } from "react";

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
  return (
    <section
      className={`rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] ${padCls} ${className}`}
    >
      {children}
    </section>
  );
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
      ? "bg-[var(--accent-brand)] text-white border border-transparent hover:opacity-90"
      : variant === "ghost"
        ? "bg-transparent text-[var(--text-secondary)] border border-transparent hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        : "bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]";
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center rounded-lg font-medium transition-colors disabled:opacity-50 cursor-pointer ${sizeCls} ${varCls} ${className}`}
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
  return (
    <div
      className={`inline-flex items-center gap-0.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 p-0.5 ${className}`}
    >
      {items.map((item) => {
        const active = item.key === value;
        return (
          <button
            key={item.key}
            type="button"
            disabled={item.disabled}
            onClick={() => onChange(item.key)}
            className={`inline-flex items-center gap-1.5 rounded-md font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${btnSize} ${
              active
                ? "bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-subtle)]"
                : "border border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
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
      ? "bg-[var(--accent-brand)] text-white border-[var(--accent-brand)]"
      : "bg-[var(--accent-brand-soft)] text-[var(--accent-brand)] border-[var(--accent-brand-border)]";
  const idleCls =
    "bg-[var(--bg-elevated)]/70 text-[var(--text-secondary)] border-transparent hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]";

  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition-colors cursor-pointer ${
        active ? activeCls : idleCls
      } ${className}`}
    >
      {mode === "multi" && <span className="text-[10px]">{active ? "✓" : "○"}</span>}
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
  neutral: "bg-[var(--bg-elevated)] text-[var(--text-secondary)]",
  brand: "bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]",
  secondary: "bg-[var(--accent-secondary-soft)] text-[var(--accent-secondary)]",
  warn: "bg-[var(--accent-warn-soft)] text-[var(--accent-warn)]",
  up: "bg-[var(--up-bg)] text-[var(--up)]",
  down: "bg-[var(--down-bg)] text-[var(--down)]",
  ok: "bg-[var(--status-ok-bg)] text-[var(--status-ok)]",
  danger: "bg-[var(--status-danger-bg)] text-[var(--status-danger)]",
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
      className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium leading-none ${BADGE_TONE_CLASS[tone]} ${className}`}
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
        className="h-8 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] pl-8 pr-7 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none transition-colors focus:border-[var(--accent-brand)]"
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
      className={`animate-pulse rounded-md bg-[var(--bg-elevated)]/80 ${className}`}
    />
  );
}
