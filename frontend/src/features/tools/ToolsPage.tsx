import { KeyLevelsTab } from "@/features/tools/KeyLevelsTab";
import { ScreenerTab } from "@/features/tools/ScreenerTab";
import { StockQuickPeek } from "@/features/tools/StockQuickPeek";
import { useScreenerUniverse } from "@/features/tools/api";
import { Layers, RefreshCw, Wrench } from "lucide-react";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";

type ToolsTab = "leaders" | "screener";

export function ToolsPage() {
  const { data, isLoading, isError, refetch, isFetching } = useScreenerUniverse();
  // Tab is deep-linkable (/tools?tab=screener) so a filtered view can be bookmarked.
  const [searchParams, setSearchParams] = useSearchParams();
  const tab: ToolsTab = searchParams.get("tab") === "screener" ? "screener" : "leaders";
  const setTab = (next: ToolsTab) => {
    setSearchParams(next === "leaders" ? {} : { tab: next }, { replace: true });
  };
  const [peekSymbol, setPeekSymbol] = useState<string | null>(null);

  const items = useMemo(() => data?.items ?? [], [data?.items]);

  const leaders = useMemo(
    () =>
      items
        .filter((i) => i.is_core_leader)
        .sort((a, b) => (a.core_leader_rank ?? 999) - (b.core_leader_rank ?? 999)),
    [items],
  );

  const peekItem = useMemo(
    () => (peekSymbol ? (items.find((i) => i.symbol === peekSymbol) ?? null) : null),
    [items, peekSymbol],
  );

  const aboveMa50 = useMemo(
    () =>
      items.filter(
        (i) => i.dist_ma50_pct !== null && i.dist_ma50_pct !== undefined && i.dist_ma50_pct >= 0,
      ).length,
    [items],
  );

  const volumeSurge = useMemo(
    () =>
      items.filter((i) => i.vol_ratio !== null && i.vol_ratio !== undefined && i.vol_ratio >= 1.5)
        .length,
    [items],
  );

  return (
    <div className="space-y-4">
      {/* Page header */}
      <section className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight flex items-center gap-2">
            <Wrench className="w-4 h-4 text-[var(--accent-brand)]" strokeWidth={1.6} />
            点位与选股
          </h1>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
            公共池双 Tab 工作台 · 不污染个人自选 —— 扫核心龙头关键点位，或在全池里按战术预设捞鱼
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-3 px-3 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11px] font-num text-[var(--text-muted)]">
            <span>
              全池 <span className="text-[var(--text-primary)]">{data?.total_count ?? "—"}</span>
            </span>
            <span>
              龙头{" "}
              <span className="text-[var(--text-primary)]">{data?.core_leader_count ?? "—"}</span>
            </span>
            <span>
              站上 MA50 <span className="text-[var(--text-primary)]">{aboveMa50}</span>
            </span>
            <span>
              明显放量 <span className="text-[var(--text-primary)]">{volumeSurge}</span>
            </span>
            <span className="hidden sm:inline">截至 {data?.as_of_date ?? "—"}</span>
          </div>
          <button
            type="button"
            onClick={() => refetch()}
            disabled={isFetching}
            title="重新读取预计算快照"
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-xs text-[var(--text-secondary)] disabled:opacity-60 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isFetching ? "animate-spin" : ""}`} />
            <span className="hidden sm:inline">刷新</span>
          </button>
        </div>
      </section>

      {/* Tab switcher */}
      <div className="inline-flex items-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 gap-1">
        <button
          type="button"
          onClick={() => setTab("leaders")}
          className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs transition-colors ${
            tab === "leaders"
              ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] font-medium shadow-sm"
              : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
          }`}
        >
          <Wrench className="w-3.5 h-3.5" strokeWidth={1.6} />
          <span>核心龙头点位</span>
          <span className="font-num text-[10px] opacity-75">{leaders.length}</span>
        </button>
        <button
          type="button"
          onClick={() => setTab("screener")}
          className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs transition-colors ${
            tab === "screener"
              ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] font-medium shadow-sm"
              : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
          }`}
        >
          <Layers className="w-3.5 h-3.5" strokeWidth={1.6} />
          <span>全池选股</span>
          <span className="font-num text-[10px] opacity-75">{items.length}</span>
        </button>
      </div>

      {isLoading ? (
        <div className="space-y-2 animate-pulse">
          <div className="h-24 rounded-xl bg-[var(--bg-elevated)]/60" />
          {Array.from({ length: 8 }).map((_, i) => (
            <div
              key={`tsk-${i.toString()}`}
              className="h-14 rounded-lg bg-[var(--bg-elevated)]/40"
            />
          ))}
        </div>
      ) : isError ? (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/[0.06] px-4 py-6 text-center text-xs text-rose-500">
          全池快照读取失败，请确认后端与 MongoDB 正常后点击「刷新」重试。
        </div>
      ) : tab === "leaders" ? (
        <KeyLevelsTab leaders={leaders} onPeek={setPeekSymbol} />
      ) : (
        <ScreenerTab
          items={items}
          aiStages={data?.ai_stages ?? []}
          sectors={data?.sectors ?? []}
          onPeek={setPeekSymbol}
        />
      )}

      <StockQuickPeek item={peekItem} onClose={() => setPeekSymbol(null)} />
    </div>
  );
}
