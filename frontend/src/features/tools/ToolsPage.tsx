import { UniverseTable } from "@/features/tools/UniverseTable";
import { useScreenerUniverse } from "@/features/tools/api";
import { formatTimestampInTz } from "@/shared/lib/format";
import { usePreferencesStore } from "@/shared/stores/preferences";
import { Button } from "@/shared/ui";
import { RefreshCw } from "lucide-react";
import { useMemo } from "react";
import { useNavigate } from "react-router-dom";

export function ToolsPage() {
  const navigate = useNavigate();
  const timezone = usePreferencesStore((s) => s.timezone);
  const { data, isLoading, isError, refetch, isFetching } = useScreenerUniverse();

  const items = useMemo(() => data?.items ?? [], [data?.items]);

  return (
    <div className="space-y-4">
      {/* Compact Toolbar (no duplicate h1) */}
      <section className="flex items-center justify-between gap-2">
        <p className="hidden text-xs text-[var(--text-muted)] sm:block">
          公共池单表工作台 · 不污染个人自选 —— 战术预设捞鱼，点位、偏离与技术指标同屏
        </p>

        <div className="flex min-w-0 flex-1 items-center justify-between gap-2 sm:flex-none sm:justify-end">
          <span className="truncate text-[10px] font-num text-[var(--text-muted)] sm:text-[11px]">
            交易日 {data?.as_of_date ?? "—"} · 同步于{" "}
            {formatTimestampInTz(
              (data as { updated_at?: string | null } | undefined)?.updated_at,
              timezone,
              true,
            )}
          </span>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => refetch()}
            disabled={isFetching}
            title="重新读取预计算快照"
            className="h-8 w-8 shrink-0 p-0 sm:h-7 sm:w-auto sm:px-2.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isFetching ? "animate-spin" : ""}`} />
            <span className="hidden sm:inline">刷新</span>
          </Button>
        </div>
      </section>

      {isLoading ? (
        <div className="space-y-2 animate-pulse">
          <div className="h-24 rounded-[var(--radius-card)] bg-[var(--bg-elevated)]" />
          {Array.from({ length: 8 }).map((_, i) => (
            <div
              key={`tsk-${i.toString()}`}
              className="h-14 rounded-[var(--radius-control)] bg-[var(--bg-elevated)]"
            />
          ))}
        </div>
      ) : isError ? (
        <div className="rounded-[var(--radius-card)] border border-[var(--status-danger)]/30 bg-[var(--status-danger-bg)] px-4 py-6 text-center text-xs text-[var(--status-danger)]">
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
    </div>
  );
}
