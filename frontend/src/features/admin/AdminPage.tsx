import { useAdminOverview, useToggleAdminJob, useTriggerAdminJob } from "@/features/admin/api";
import { useAuthMe } from "@/features/auth/api";
import { formatTimestampInTz } from "@/shared/lib/format";
import { type ChartDrawing, useChartDrawingsStore } from "@/shared/stores/chartDrawings";
import { usePreferencesStore } from "@/shared/stores/preferences";
import { type TradingPlan, useWatchlistStore } from "@/shared/stores/watchlist";
import { Badge, Button, Skeleton, SurfaceCard } from "@/shared/ui";
import {
  Activity,
  CheckCircle2,
  Database,
  Download,
  Pause,
  Play,
  Radio,
  RefreshCw,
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
  const { data: authMe } = useAuthMe();
  const isAdmin = authMe?.user?.role === "admin";
  const { data, isLoading, isError, refetch, isFetching } = useAdminOverview();
  const triggerJob = useTriggerAdminJob();
  const toggleJob = useToggleAdminJob();

  const { symbols, plans, replaceAll: replaceWatchlist } = useWatchlistStore();
  const { bySymbol, hiddenMAs, replaceAll: replaceDrawings } = useChartDrawingsStore();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [backupMsg, setBackupMsg] = useState<string | null>(null);
  const [jobNotice, setJobNotice] = useState<string | null>(null);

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
            <Skeleton
              key={`job-sk-${i.toString()}`}
              className="h-14 w-full rounded-[var(--radius-control)]"
            />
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
          后台定时数据管线 · MongoDB TTL 自动淘汰 · 个人自选与画线配置备份
        </p>
        <div className="flex items-center gap-2">
          {jobNotice && <span className="text-xs text-[var(--accent-brand)]">{jobNotice}</span>}
          <Button size="sm" variant="secondary" onClick={() => refetch()} disabled={isFetching}>
            <RefreshCw className={`w-3.5 h-3.5 ${isFetching ? "animate-spin" : ""}`} />
            <span>刷新状态</span>
          </Button>
        </div>
      </section>

      {/* Top KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <SurfaceCard padding="sm" className="space-y-1">
          <div className="text-[11px] text-[var(--text-muted)]">后端与调度器</div>
          <div className="flex items-center gap-2">
            <span className="font-num text-base font-semibold">v{data.version}</span>
            <Badge tone={data.mongo_connected ? "ok" : "danger"}>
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
                    <Badge tone="ok">已启用</Badge>
                  ) : (
                    <Badge tone="neutral">已暂停</Badge>
                  )}
                  {job.last_status === "failed" && <Badge tone="danger">上次失败</Badge>}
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

              {isAdmin && (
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
              )}
            </div>
          ))}
        </div>
      </SurfaceCard>

      {/* Real-time Quote Hydration & Overwrite Architecture */}
      <SurfaceCard className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Radio className="w-4 h-4 text-[var(--accent-brand)]" />
            <h2 className="text-sm font-semibold">实时行情水合与覆盖机制</h2>
            <Badge tone="brand">QuoteDTO 单一事实来源</Badge>
          </div>
          <span className="text-[11px] text-[var(--text-muted)]">
            慢数据落盘 MongoDB · 快数据读时水合 · 后端统一裁决交易时段
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div className="rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-[var(--text-primary)]">盘中实时覆盖</span>
              <span className="font-num text-[10px] text-[var(--accent-brand)]">
                ET 09:30–16:00
              </span>
            </div>
            <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
              读接口统一走 <code className="font-num">CNBC</code> 批量实时报价（
              <strong className="font-num text-[var(--text-primary)]">30s 内存缓存</strong> +
              Singleflight 防穿透），仅在内存中叠加最新现价与涨跌，并按比例重算均线偏离、52W
              与回撤，不写库覆盖慢快照。
            </p>
          </div>

          <div className="rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-[var(--text-primary)]">盘前 / 盘后 / 夜盘</span>
              <span className="font-num text-[10px] text-[var(--accent-warn)]">
                2 分钟 TTL 落盘
              </span>
            </div>
            <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
              <code className="font-num">CNBC</code>（含 Blue Ocean ATS 夜盘）为主、
              <code className="font-num">Yahoo</code> 为兜底，超过 2 分钟自动刷新并写回{" "}
              <code className="font-num">ext_quote</code>
              ；当前时段无成交自动清除旧残留，回退显示黄底 <code className="font-num">Cxx.xx</code>{" "}
              昨收价。
            </p>
          </div>

          <div className="rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-[var(--text-primary)]">
                周末 / 休市与统一裁决
              </span>
              <span className="font-num text-[10px] text-[var(--text-muted)]">零上游请求</span>
            </div>
            <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
              全站行情接口（选股、自选、赛道、个股详情）统一经{" "}
              <code className="font-num">hydrate_quotes()</code> 输出权威{" "}
              <code className="font-num">QuoteDTO</code>
              ；休市直出昨收快照，前端不再用浏览器时钟猜时段。
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                <th className="py-2 text-left font-medium">模块 / 页面</th>
                <th className="py-2 text-left font-medium">数据源与写入/覆盖方式</th>
                <th className="py-2 text-right font-medium">后端缓存 TTL</th>
                <th className="py-2 text-right font-medium">前端轮询</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]/60 text-[11px]">
              <tr>
                <td className="py-2 font-medium text-[var(--text-primary)]">
                  顶栏大盘基准（SPX / NDX / RUI / VIX）
                </td>
                <td className="py-2 text-[var(--text-secondary)]">
                  Yahoo 实时报价 + 盘前期货代理（内存缓存，不落盘）
                </td>
                <td className="py-2 text-right font-num text-[var(--text-secondary)]">15–30s</td>
                <td className="py-2 text-right font-num text-[var(--accent-brand)]">30s</td>
              </tr>
              <tr>
                <td className="py-2 font-medium text-[var(--text-primary)]">
                  点位选股 / 自选监控 / 赛道与产业链 / 个股详情
                </td>
                <td className="py-2 text-[var(--text-secondary)]">
                  MongoDB 慢快照 + 读时 <code className="font-num">hydrate_quotes</code>{" "}
                  实时叠加（池外股首次自动 Tier-3 入库）
                </td>
                <td className="py-2 text-right font-num text-[var(--text-secondary)]">
                  盘中 30s / 扩展 2m
                </td>
                <td className="py-2 text-right font-num text-[var(--accent-brand)]">60s</td>
              </tr>
              <tr>
                <td className="py-2 font-medium text-[var(--text-primary)]">
                  推文速览（Muse Webhook） & 实时快讯
                </td>
                <td className="py-2 text-[var(--text-secondary)]">
                  大V推文 Webhook 实时推送幂等入库；快讯每 3m 增量{" "}
                  <code className="font-num">upsert</code>
                </td>
                <td className="py-2 text-right font-num text-[var(--text-secondary)]">
                  推送零延迟 / 快讯 3m
                </td>
                <td className="py-2 text-right font-num text-[var(--accent-brand)]">30s / 60s</td>
              </tr>
              <tr>
                <td className="py-2 font-medium text-[var(--text-primary)]">
                  日 K 线 / 财报 / 内部人 / 13F 做空
                </td>
                <td className="py-2 text-[var(--text-secondary)]">
                  低频基本面与历史日线，按日/周定时覆盖或按需缓存落盘
                </td>
                <td className="py-2 text-right font-num text-[var(--text-muted)]">
                  日线 6h / 基本面日周级
                </td>
                <td className="py-2 text-right font-num text-[var(--text-muted)]">按需加载</td>
              </tr>
            </tbody>
          </table>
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
          <div className="py-8 text-center text-xs text-[var(--text-muted)] border border-dashed border-[var(--border-subtle)] rounded-[var(--radius-control)]">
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
