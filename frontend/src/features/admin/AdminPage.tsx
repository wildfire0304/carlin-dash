import {
  useAdminInvites,
  useAdminOverview,
  useCreateAdminInvite,
  useDeleteAdminInvite,
  useToggleAdminInvite,
  useToggleAdminJob,
  useTriggerAdminJob,
} from "@/features/admin/api";
import { formatTimestampInTz } from "@/shared/lib/format";
import { type ChartDrawing, useChartDrawingsStore } from "@/shared/stores/chartDrawings";
import { usePreferencesStore } from "@/shared/stores/preferences";
import { type TradingPlan, useWatchlistStore } from "@/shared/stores/watchlist";
import { Badge, Button, Skeleton, SurfaceCard } from "@/shared/ui";
import {
  Activity,
  Check,
  CheckCircle2,
  Copy,
  Database,
  Download,
  KeyRound,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  XCircle,
} from "lucide-react";
import { type ChangeEvent, useRef, useState } from "react";

interface LocalBackupPayload {
  version: number;
  exportedAt: string;
  watchlist: {
    symbols: string[];
    plans: Record<string, TradingPlan>;
  };
  chartDrawings: {
    bySymbol: Record<string, ChartDrawing[]>;
    hiddenMAs: string[];
  };
}

function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "—";
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export function AdminPage() {
  const timezone = usePreferencesStore((s) => s.timezone);
  const { data, isLoading, isError, refetch, isFetching } = useAdminOverview();
  const triggerJob = useTriggerAdminJob();
  const toggleJob = useToggleAdminJob();
  const { data: invites } = useAdminInvites();
  const createInvite = useCreateAdminInvite();
  const toggleInvite = useToggleAdminInvite();
  const deleteInvite = useDeleteAdminInvite();

  const { symbols, plans, replaceAll: replaceWatchlist } = useWatchlistStore();
  const { bySymbol, hiddenMAs, replaceAll: replaceDrawings } = useChartDrawingsStore();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [backupMsg, setBackupMsg] = useState<string | null>(null);
  const [jobNotice, setJobNotice] = useState<string | null>(null);
  const [inviteNote, setInviteNote] = useState("");
  const [inviteMaxUses, setInviteMaxUses] = useState(1);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  const handleExportBackup = () => {
    const payload: LocalBackupPayload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      watchlist: { symbols, plans },
      chartDrawings: { bySymbol, hiddenMAs },
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `carlin-dash-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setBackupMsg(`已导出 ${symbols.length} 只自选与 ${Object.keys(bySymbol).length} 只标的画线`);
    window.setTimeout(() => setBackupMsg(null), 3500);
  };

  const handleImportBackup = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Partial<LocalBackupPayload>;
      if (parsed.watchlist?.symbols && Array.isArray(parsed.watchlist.symbols)) {
        replaceWatchlist(parsed.watchlist.symbols, parsed.watchlist.plans ?? {});
      }
      if (parsed.chartDrawings?.bySymbol && typeof parsed.chartDrawings.bySymbol === "object") {
        replaceDrawings(parsed.chartDrawings.bySymbol, parsed.chartDrawings.hiddenMAs ?? []);
      }
      setBackupMsg("恢复成功：自选股、交易计划与 K 线画线已同步生效");
    } catch {
      setBackupMsg("导入失败：请确认选择的是有效的 Carlin-Dash JSON 备份文件");
    }
    window.setTimeout(() => setBackupMsg(null), 4000);
  };

  if (isLoading && !data) {
    return (
      <div className="space-y-4" aria-busy="true">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <SurfaceCard key={`adm-sk-${i.toString()}`} className="space-y-2">
              <Skeleton className="h-3.5 w-20" />
              <Skeleton className="h-6 w-28" />
            </SurfaceCard>
          ))}
        </div>
        <SurfaceCard className="space-y-3">
          <Skeleton className="h-4 w-36" />
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={`job-sk-${i.toString()}`} className="h-14 w-full rounded-lg" />
          ))}
        </SurfaceCard>
      </div>
    );
  }

  if (isError || !data) {
    return (
      <SurfaceCard className="py-10 text-center space-y-3">
        <div className="text-xs text-[var(--status-danger)]">
          系统监控接口读取失败，请确认后端与 MongoDB 运行正常。
        </div>
        <Button size="sm" onClick={() => refetch()}>
          重试
        </Button>
      </SurfaceCard>
    );
  }

  const totalDrawingsCount = Object.values(bySymbol).reduce((acc, list) => acc + list.length, 0);

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <section className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[var(--text-muted)]">
          后台定时数据管线 · MongoDB TTL 自动淘汰 · 邀请码治理 · 本地自选与画线配置备份
        </p>
        <div className="flex items-center gap-2">
          {jobNotice && <span className="text-xs text-[var(--accent-brand)]">{jobNotice}</span>}
          <Button size="sm" variant="secondary" onClick={() => refetch()} disabled={isFetching}>
            <RefreshCw className={`w-3.5 h-3.5 ${isFetching ? "animate-spin" : ""}`} />
            <span>刷新状态</span>
          </Button>
        </div>
      </section>

      {/* Invite Code Governance (Superuser Only) */}
      <SurfaceCard className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[var(--accent-brand)]" strokeWidth={1.75} />
            <div>
              <h2 className="text-sm font-semibold">邀请码发放与管理</h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                仅超级管理员可见；新用户注册必须输入有效邀请码
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={inviteNote}
              onChange={(e) => setInviteNote(e.target.value)}
              placeholder="备注（如：给某位好友）"
              className="h-8 w-44 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--accent-brand)]"
            />
            <div className="inline-flex h-8 items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5">
              {[1, 3, 5, 10].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setInviteMaxUses(n)}
                  className={`h-full px-2 rounded-md text-xs font-num transition-colors cursor-pointer ${
                    inviteMaxUses === n
                      ? "bg-[var(--bg-surface)] text-[var(--text-primary)] font-medium border border-[var(--border-subtle)]"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-transparent"
                  }`}
                >
                  {n}次
                </button>
              ))}
            </div>
            <Button
              size="sm"
              disabled={createInvite.isPending}
              onClick={() => {
                createInvite.mutate(
                  { note: inviteNote.trim(), max_uses: inviteMaxUses },
                  { onSuccess: () => setInviteNote("") },
                );
              }}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>生成邀请码</span>
            </Button>
          </div>
        </div>

        <div className="divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)] overflow-hidden">
          {!invites || invites.length === 0 ? (
            <div className="px-3 py-4 text-xs text-[var(--text-muted)] text-center">
              暂无邀请码，点击右上角「生成邀请码」即可发放给其他人注册。
            </div>
          ) : (
            invites.map((inv) => {
              const exhausted = inv.used_count >= inv.max_uses;
              const isValid = inv.active && !exhausted;
              return (
                <div
                  key={inv.code}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-[var(--bg-canvas)]/40 text-xs"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <code className="font-num font-semibold tracking-wide text-[var(--text-primary)] bg-[var(--bg-surface)] px-2 py-0.5 rounded border border-[var(--border-subtle)]">
                      {inv.code}
                    </code>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(inv.code);
                        setCopiedCode(inv.code);
                        window.setTimeout(() => setCopiedCode(null), 1500);
                      }}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                      title="复制邀请码"
                    >
                      {copiedCode === inv.code ? (
                        <>
                          <Check className="w-3 h-3 text-[var(--up)]" />
                          <span className="text-[var(--up)]">已复制</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>复制</span>
                        </>
                      )}
                    </button>
                    {inv.note && (
                      <span className="text-[var(--text-muted)] truncate max-w-[180px]">
                        {inv.note}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2.5">
                    <span className="font-num text-[11px] text-[var(--text-secondary)]">
                      {inv.used_count} / {inv.max_uses} 次
                    </span>
                    <Badge tone={isValid ? "up" : "neutral"}>
                      {!inv.active ? "已停用" : exhausted ? "已用完" : "有效"}
                    </Badge>
                    <button
                      type="button"
                      onClick={() => toggleInvite.mutate(inv.code)}
                      className="px-2 py-1 rounded border border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      {inv.active ? "停用" : "启用"}
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteInvite.mutate(inv.code)}
                      className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--down)] hover:bg-[var(--bg-hover)] cursor-pointer"
                      title="删除"
                      aria-label={`删除邀请码 ${inv.code}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </SurfaceCard>

      {/* Top KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <SurfaceCard padding="sm" className="space-y-1">
          <div className="text-[11px] text-[var(--text-muted)]">后端与调度器</div>
          <div className="flex items-center gap-2">
            <span className="font-num text-base font-semibold">v{data.version}</span>
            <Badge tone={data.mongo_connected ? "up" : "down"}>
              {data.mongo_connected ? "MongoDB 正常" : "MongoDB 离线"}
            </Badge>
          </div>
        </SurfaceCard>

        <SurfaceCard padding="sm" className="space-y-1">
          <div className="text-[11px] text-[var(--text-muted)]">数据库体积（数据 / 磁盘）</div>
          <div className="font-num text-base font-semibold">
            {data.total_data_mb.toFixed(2)} MB
            <span className="ml-1.5 text-xs font-normal text-[var(--text-muted)]">
              / {data.total_storage_mb.toFixed(2)} MB
            </span>
          </div>
        </SurfaceCard>

        <SurfaceCard padding="sm" className="space-y-1">
          <div className="text-[11px] text-[var(--text-muted)]">后台热点自选池</div>
          <div className="font-num text-base font-semibold">
            {data.watchlist_count} 只
            <span className="ml-1.5 text-xs font-normal text-[var(--text-muted)]">
              + 45 只核心龙头 (5m/20m)
            </span>
          </div>
        </SurfaceCard>

        <SurfaceCard padding="sm" className="space-y-1">
          <div className="text-[11px] text-[var(--text-muted)]">本地持久化配置</div>
          <div className="font-num text-base font-semibold">
            {symbols.length} 自选 · {totalDrawingsCount} 画线
          </div>
        </SurfaceCard>
      </div>

      {/* Scheduled Pipeline Jobs */}
      <SurfaceCard className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-[var(--accent-brand)]" />
            <h2 className="text-sm font-semibold">定时数据管线 ({data.jobs.length})</h2>
          </div>
          <span className="text-[11px] text-[var(--text-muted)]">
            按美东交易时间 (ET) 调度 · 防并发锁保护
          </span>
        </div>

        <div className="divide-y divide-[var(--border-subtle)]">
          {data.jobs.map((job) => (
            <div
              key={job.job_id}
              className="py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
            >
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <Badge tone="neutral">{job.category}</Badge>
                  <span className="text-sm font-semibold text-[var(--text-primary)]">
                    {job.name_cn}
                  </span>
                  <span className="font-num text-[11px] text-[var(--text-muted)]">
                    ({job.job_id})
                  </span>
                  {job.is_running ? (
                    <Badge tone="brand">执行中…</Badge>
                  ) : job.enabled ? (
                    <Badge tone="up">已启用</Badge>
                  ) : (
                    <Badge tone="neutral">已暂停</Badge>
                  )}
                  {job.last_status === "failed" && <Badge tone="down">上次失败</Badge>}
                </div>

                <div className="text-xs text-[var(--text-secondary)]">{job.schedule_desc}</div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-num text-[var(--text-muted)]">
                  <span>
                    上次:{" "}
                    {job.last_started_at
                      ? `${formatTimestampInTz(job.last_started_at, timezone)} (${formatDuration(job.last_duration_ms)})`
                      : "暂无记录"}
                  </span>
                  <span>
                    下次:{" "}
                    {job.next_run_at ? formatTimestampInTz(job.next_run_at, timezone) : "已暂停"}
                  </span>
                  {job.last_summary && (
                    <span className="text-[var(--text-secondary)]">{job.last_summary}</span>
                  )}
                  {job.last_error && (
                    <span className="text-[var(--status-danger)] truncate max-w-[360px]">
                      错误: {job.last_error}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={job.is_running || triggerJob.isPending}
                  onClick={() => {
                    triggerJob.mutate(job.job_id, {
                      onSuccess: (res) => {
                        setJobNotice(`${job.name_cn}: ${res.message}`);
                        window.setTimeout(() => setJobNotice(null), 4000);
                      },
                    });
                  }}
                >
                  <Play className="w-3 h-3" />
                  <span>{job.is_running ? "运行中" : "立即执行"}</span>
                </Button>

                <Button
                  size="sm"
                  variant="ghost"
                  disabled={toggleJob.isPending}
                  onClick={() => toggleJob.mutate({ jobId: job.job_id, enabled: !job.enabled })}
                >
                  {job.enabled ? (
                    <>
                      <Pause className="w-3 h-3" />
                      <span>暂停</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-3 h-3" />
                      <span>启用</span>
                    </>
                  )}
                </Button>
              </div>
            </div>
          ))}
        </div>
      </SurfaceCard>

      {/* Local Backup & Restore + Storage Retention */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <SurfaceCard className="xl:col-span-5 space-y-3">
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-[var(--accent-brand)]" />
            <h2 className="text-sm font-semibold">本地配置备份与恢复</h2>
          </div>
          <p className="text-xs text-[var(--text-muted)] leading-relaxed">
            自选清单、交易计划（买点/止损/备注）、K 线画线标注与均线偏好保存在当前浏览器{" "}
            <code className="font-num">localStorage</code>。更换设备或清理缓存前建议导出 JSON 备份。
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="primary" onClick={handleExportBackup}>
              <Download className="w-3.5 h-3.5" />
              <span>导出 JSON 备份</span>
            </Button>
            <Button size="sm" variant="secondary" onClick={() => fileInputRef.current?.click()}>
              <Upload className="w-3.5 h-3.5" />
              <span>导入 JSON 恢复</span>
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              onChange={handleImportBackup}
              className="hidden"
            />
          </div>
          {backupMsg && <div className="text-xs text-[var(--accent-brand)]">{backupMsg}</div>}
        </SurfaceCard>

        <SurfaceCard className="xl:col-span-7 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">数据落盘与 TTL 保留策略</h2>
            <span className="text-[11px] font-num text-[var(--text-muted)]">
              共 {data.collections.length} 个核心集合
            </span>
          </div>
          <div className="overflow-x-auto max-h-[260px] overflow-y-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                  <th className="py-2 text-left font-medium">集合</th>
                  <th className="py-2 text-right font-medium">文档数</th>
                  <th className="py-2 text-right font-medium">数据 / 磁盘</th>
                  <th className="py-2 text-right font-medium">保留周期</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]/60">
                {data.collections.map((c) => (
                  <tr key={c.name} className="hover:bg-[var(--bg-hover)]/50">
                    <td className="py-2 pr-2">
                      <div className="font-medium text-[var(--text-primary)]">{c.label_cn}</div>
                      <div className="font-num text-[10px] text-[var(--text-muted)]">{c.name}</div>
                    </td>
                    <td className="py-2 text-right font-num">{c.docs.toLocaleString()}</td>
                    <td className="py-2 text-right font-num text-[var(--text-secondary)]">
                      {c.data_mb.toFixed(2)} / {c.storage_mb.toFixed(2)} MB
                    </td>
                    <td className="py-2 text-right text-[11px] text-[var(--text-muted)]">
                      {c.retention_cn}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SurfaceCard>
      </div>

      {/* Recent Job Runs */}
      <SurfaceCard className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">最近管线执行记录</h2>
          <span className="text-[11px] text-[var(--text-muted)]">保留最近 30 天记录</span>
        </div>
        {data.recent_runs.length === 0 ? (
          <div className="py-8 text-center text-xs text-[var(--text-muted)] border border-dashed border-[var(--border-subtle)] rounded-lg">
            暂无调度执行记录，可点击上方任一管线的「立即执行」测试运行。
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[320px] overflow-y-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                  <th className="py-2 text-left font-medium">时间</th>
                  <th className="py-2 text-left font-medium">管线任务</th>
                  <th className="py-2 text-left font-medium">触发方式</th>
                  <th className="py-2 text-left font-medium">状态</th>
                  <th className="py-2 text-right font-medium">耗时</th>
                  <th className="py-2 text-left pl-4 font-medium">执行摘要</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]/60">
                {data.recent_runs.map((r) => (
                  <tr key={r.run_id} className="hover:bg-[var(--bg-hover)]/50">
                    <td className="py-2 pr-3 font-num text-[var(--text-muted)] whitespace-nowrap">
                      {formatTimestampInTz(r.started_at, timezone)}
                    </td>
                    <td className="py-2 pr-3 font-medium whitespace-nowrap">{r.name_cn}</td>
                    <td className="py-2 pr-3">
                      <Badge tone="neutral">{r.trigger === "manual" ? "手动" : "定时"}</Badge>
                    </td>
                    <td className="py-2 pr-3">
                      {r.status === "success" ? (
                        <span className="inline-flex items-center gap-1 text-[var(--status-ok)]">
                          <CheckCircle2 className="w-3.5 h-3.5" /> 成功
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[var(--status-danger)]">
                          <XCircle className="w-3.5 h-3.5" /> 失败
                        </span>
                      )}
                    </td>
                    <td className="py-2 text-right font-num whitespace-nowrap">
                      {formatDuration(r.duration_ms)}
                    </td>
                    <td className="py-2 pl-4 text-[var(--text-secondary)] max-w-[360px] truncate">
                      {r.error ? `错误: ${r.error}` : r.summary || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SurfaceCard>
    </div>
  );
}
