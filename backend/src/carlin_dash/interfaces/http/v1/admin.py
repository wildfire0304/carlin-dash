from datetime import datetime
from typing import Any

import structlog
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from carlin_dash import __version__
from carlin_dash.application.scheduler import JOB_MAP, JOB_SPECS, SchedulerManager
from carlin_dash.core.time import ensure_utc, utc_now

logger = structlog.get_logger(__name__)

router = APIRouter(prefix="/admin", tags=["admin"])

COLLECTION_META: tuple[tuple[str, str, str], ...] = (
    ("market_snapshots", "全市场快照", "原地覆盖（永久）"),
    ("symbols", "标的元数据", "原地覆盖（永久）"),
    ("daily_bars", "日线 K 线缓存", "按标的覆盖"),
    ("intraday_bars", "分时 1m/5m 缓存", "TTL 2 天自动清理"),
    ("stock_financials", "财报与三表缓存", "按标的覆盖"),
    ("wire_items", "快讯与 SEC 8-K", "TTL 90 天自动清理"),
    ("wire_alert_logs", "飞书 / TG 推送日志", "TTL 30 天自动清理"),
    ("calendar_events", "财报日历事件", "TTL 180 天自动清理"),
    ("calendar_macro_events", "宏观经济日历", "TTL 180 天自动清理"),
    ("earnings_archive", "财报背离历史归档", "永久保留"),
    ("insider_trades", "高管 Form 4 & 政客", "永久保留"),
    ("institutional_archive", "13F 机构持仓归档", "永久保留"),
    ("job_runs", "数据管线执行记录", "TTL 30 天自动清理"),
    ("user_watchlists", "自选股清单", "永久保留"),
)


class CollectionStatDTO(BaseModel):
    name: str
    label_cn: str
    docs: int
    data_mb: float
    storage_mb: float
    retention_cn: str


class PipelineJobDTO(BaseModel):
    job_id: str
    name_cn: str
    category: str
    schedule_desc: str
    enabled: bool
    is_running: bool
    next_run_at: datetime | None = None
    last_status: str | None = None
    last_started_at: datetime | None = None
    last_duration_ms: int | None = None
    last_summary: str | None = None
    last_error: str | None = None


class JobRunLogDTO(BaseModel):
    run_id: str
    job_id: str
    name_cn: str
    trigger: str
    status: str
    started_at: datetime
    duration_ms: int | None = None
    summary: str | None = None
    error: str | None = None


class AdminOverviewResponse(BaseModel):
    version: str
    server_time_utc: datetime
    mongo_connected: bool
    total_data_mb: float
    total_storage_mb: float
    watchlist_count: int
    collections: list[CollectionStatDTO]
    jobs: list[PipelineJobDTO]
    recent_runs: list[JobRunLogDTO]


class TriggerJobResponse(BaseModel):
    job_id: str
    triggered: bool
    message: str


class ToggleJobRequest(BaseModel):
    enabled: bool


class ToggleJobResponse(BaseModel):
    job_id: str
    enabled: bool


def _get_scheduler(request: Request) -> SchedulerManager:
    sched = getattr(request.app.state, "scheduler", None)
    if sched is None:
        raise HTTPException(status_code=503, detail="Scheduler unavailable")
    return sched  # type: ignore[no-any-return]


@router.get(
    "/overview",
    response_model=AdminOverviewResponse,
    operation_id="getAdminOverview",
)
async def get_admin_overview(request: Request) -> AdminOverviewResponse:
    mongo = getattr(request.app.state, "mongo", None)
    if mongo is None:
        raise HTTPException(status_code=503, detail="Database unavailable")
    scheduler = _get_scheduler(request)

    mongo_ok = False
    try:
        mongo_ok = await mongo.ping()
    except Exception:
        mongo_ok = False

    existing = set(await mongo.db.list_collection_names()) if mongo_ok else set()
    col_stats: list[CollectionStatDTO] = []
    total_data_bytes = 0.0
    total_storage_bytes = 0.0

    for name, label_cn, retention_cn in COLLECTION_META:
        docs = 0
        data_bytes = 0.0
        storage_bytes = 0.0
        if mongo_ok and name in existing:
            try:
                stats: dict[str, Any] = await mongo.db.command("collStats", name)
                docs = int(stats.get("count") or 0)
                data_bytes = float(stats.get("size") or 0.0)
                storage_bytes = float(stats.get("storageSize") or 0.0)
            except Exception:
                docs = 0
        total_data_bytes += data_bytes
        total_storage_bytes += storage_bytes
        col_stats.append(
            CollectionStatDTO(
                name=name,
                label_cn=label_cn,
                docs=docs,
                data_mb=round(data_bytes / (1024 * 1024), 2),
                storage_mb=round(storage_bytes / (1024 * 1024), 2),
                retention_cn=retention_cn,
            )
        )

    watchlist_count = (
        int(await mongo.db["user_watchlists"].count_documents({"user_id": "default"}))
        if mongo_ok
        else 0
    )

    # Load latest run per job + recent 30 logs
    recent_runs: list[JobRunLogDTO] = []
    latest_by_job: dict[str, dict[str, Any]] = {}
    if mongo_ok:
        cursor = (
            mongo.db["job_runs"]
            .find({"job_id": {"$exists": True}})
            .sort("started_at", -1)
            .limit(40)
        )
        async for doc in cursor:
            jid = str(doc.get("job_id") or "")
            if jid and jid not in latest_by_job:
                latest_by_job[jid] = doc
            spec = JOB_MAP.get(jid)
            recent_runs.append(
                JobRunLogDTO(
                    run_id=str(doc.get("run_id") or ""),
                    job_id=jid,
                    name_cn=spec.name_cn if spec else jid,
                    trigger=str(doc.get("trigger") or "cron"),
                    status=str(doc.get("status") or "unknown"),
                    started_at=ensure_utc(doc["started_at"]),
                    duration_ms=doc.get("duration_ms"),
                    summary=doc.get("summary"),
                    error=doc.get("error"),
                )
            )

    jobs: list[PipelineJobDTO] = []
    for spec in JOB_SPECS:
        last = latest_by_job.get(spec.job_id)
        jobs.append(
            PipelineJobDTO(
                job_id=spec.job_id,
                name_cn=spec.name_cn,
                category=spec.category,
                schedule_desc=spec.schedule_desc,
                enabled=scheduler.is_enabled(spec.job_id),
                is_running=scheduler.is_running(spec.job_id),
                next_run_at=scheduler.next_run_for(spec.job_id),
                last_status=str(last.get("status")) if last else None,
                last_started_at=ensure_utc(last["started_at"])
                if last and isinstance(last.get("started_at"), datetime)
                else None,
                last_duration_ms=last.get("duration_ms") if last else None,
                last_summary=last.get("summary") if last else None,
                last_error=last.get("error") if last else None,
            )
        )

    return AdminOverviewResponse(
        version=__version__,
        server_time_utc=utc_now(),
        mongo_connected=mongo_ok,
        total_data_mb=round(total_data_bytes / (1024 * 1024), 2),
        total_storage_mb=round(total_storage_bytes / (1024 * 1024), 2),
        watchlist_count=watchlist_count,
        collections=col_stats,
        jobs=jobs,
        recent_runs=recent_runs[:30],
    )


@router.post(
    "/jobs/{job_id}/run",
    response_model=TriggerJobResponse,
    operation_id="triggerAdminJob",
)
async def trigger_admin_job(job_id: str, request: Request) -> TriggerJobResponse:
    scheduler = _get_scheduler(request)
    if job_id not in JOB_MAP:
        raise HTTPException(status_code=404, detail=f"Unknown job_id: {job_id}")
    started = scheduler.trigger_now_background(job_id)
    if not started:
        return TriggerJobResponse(
            job_id=job_id,
            triggered=False,
            message="该任务正在执行中，请稍后刷新查看结果。",
        )
    return TriggerJobResponse(
        job_id=job_id,
        triggered=True,
        message="已触发后台执行，稍后自动更新状态。",
    )


@router.post(
    "/jobs/{job_id}/toggle",
    response_model=ToggleJobResponse,
    operation_id="toggleAdminJob",
)
async def toggle_admin_job(
    job_id: str,
    body: ToggleJobRequest,
    request: Request,
) -> ToggleJobResponse:
    scheduler = _get_scheduler(request)
    if job_id not in JOB_MAP:
        raise HTTPException(status_code=404, detail=f"Unknown job_id: {job_id}")
    await scheduler.set_enabled(job_id, body.enabled)
    return ToggleJobResponse(job_id=job_id, enabled=body.enabled)
