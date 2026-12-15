import { StockQuickPeek } from "@/features/tools/StockQuickPeek";
import { UniverseTable } from "@/features/tools/UniverseTable";
import { useScreenerUniverse } from "@/features/tools/api";
import { RefreshCw, Wrench } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";

export function ToolsPage() {
  const navigate = useNavigate();
  const { data, isLoading, isError, refetch, isFetching } = useScreenerUniverse();
  const [peekSymbol, setPeekSymbol] = useState<string | null>(null);

  const items = useMemo(() => data?.items ?? [], [data?.items]);

  const peekItem = useMemo(
    () => (peekSymbol ? (items.find((i) => i.symbol === peekSymbol) ?? null) : null),
    [items, peekSymbol],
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
            公共池单表工作台 · 不污染个人自选 —— 战术预设捞鱼，点位、偏离与技术指标同屏
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[11px] font-num text-[var(--text-muted)]">
            截至 {data?.as_of_date ?? "—"}
          </span>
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
      ) : (
        <UniverseTable
          items={items}
          aiStages={data?.ai_stages ?? []}
          sectors={data?.sectors ?? []}
          onPeek={(sym) => navigate(`/stock/${encodeURIComponent(sym)}`)}
        />
      )}

      <StockQuickPeek item={peekItem} onClose={() => setPeekSymbol(null)} />
    </div>
  );
}
