import asyncio
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import datetime
from typing import Any
from uuid import uuid4

import structlog
from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.triggers.cron import CronTrigger

from carlin_dash.adapters.mongo.client import MongoManager
from carlin_dash.application.services.sync_overview import OverviewSyncService
from carlin_dash.core.time import ensure_utc, utc_now

logger = structlog.get_logger(__name__)

ET_TZ = "America/New_York"


@dataclass(frozen=True)
class JobSpec:
    job_id: str
    name_cn: str
    schedule_desc: str
    category: str
    triggers: tuple[tuple[str, dict[str, Any]], ...]


JOB_SPECS: tuple[JobSpec, ...] = (
    JobSpec(
        job_id="wire_sync",
        name_cn="实时快讯与告警",
        schedule_desc="全天每 3 分钟（自动命中规则推送）",
        category="快讯",
        triggers=(("wire_sync_3m", {"minute": "*/3"}),),
    ),
    JobSpec(
        job_id="hot_sync",
        name_cn="核心龙头 + 自选行情",
        schedule_desc="交易日盘中每 5 分钟 · 盘前/盘后/夜盘每 20 分钟 (ET)",
        category="行情",
        triggers=(
            (
                "hot_sync_intraday_9",
                {"day_of_week": "mon-fri", "hour": "9", "minute": "30,35,40,45,50,55"},
            ),
            (
                "hot_sync_intraday_main",
                {"day_of_week": "mon-fri", "hour": "10-15", "minute": "*/5"},
            ),
            (
                "hot_sync_ext_main",
                {"day_of_week": "mon-fri", "hour": "4-8,16-19", "minute": "0,20,40"},
            ),
            (
                "hot_sync_ext_9",
                {"day_of_week": "mon-fri", "hour": "9", "minute": "0,20"},
            ),
            (
                "hot_sync_overnight_evening",
                {"day_of_week": "sun,mon-thu", "hour": "20-23", "minute": "0,20,40"},
            ),
            (
                "hot_sync_overnight_morning",
                {"day_of_week": "mon-fri", "hour": "0-3", "minute": "0,20,40"},
            ),
        ),
    ),
    JobSpec(
        job_id="full_sync",
        name_cn="全市场 645 股 + 板块轮动",
        schedule_desc="交易日盘中每 10 分钟 · 盘前盘后每 30 分钟 (ET)",
        category="行情",
        triggers=(
            (
                "full_sync_intraday_9",
                {"day_of_week": "mon-fri", "hour": "9", "minute": "30,40,50"},
            ),
            (
                "full_sync_intraday_main",
                {"day_of_week": "mon-fri", "hour": "10-15", "minute": "0,10,20,30,40,50"},
            ),
            (
                "full_sync_ext_30m",
                {"day_of_week": "mon-fri", "hour": "4,5,6,7,8,16,17,18,19", "minute": "0,30"},
            ),
            (
                "full_sync_ext_9",
                {"day_of_week": "mon-fri", "hour": "9", "minute": "0"},
            ),
        ),
    ),
    JobSpec(
        job_id="calendar_sync",
        name_cn="财报日历与背离归档",
        schedule_desc="每天 01:00 ET（滚动未来 3 个月）",
        category="日历",
        triggers=(("calendar_sync_daily", {"hour": "1", "minute": "0"}),),
    ),
    JobSpec(
        job_id="insider_sync",
        name_cn="内部人 Form 4 与政客交易",
        schedule_desc="交易日 18:00 ET（每日一次）",
        category="筹码",
        triggers=(("insider_sync_daily", {"day_of_week": "mon-fri", "hour": "18", "minute": "0"}),),
    ),
    JobSpec(
        job_id="ownership_sync",
        name_cn="全池做空与 13F 机构持仓",
        schedule_desc="每周日 03:00 ET（每周一次）",
        category="筹码",
        triggers=(("ownership_sync_weekly", {"day_of_week": "sun", "hour": "3", "minute": "0"}),),
    ),
)

JOB_MAP: dict[str, JobSpec] = {spec.job_id: spec for spec in JOB_SPECS}


class SchedulerManager:
    """Lifecycle wrapper for background data sync & archiving jobs."""

    def __init__(self) -> None:
        self._scheduler = AsyncIOScheduler(timezone=ET_TZ)
        self._mongo: MongoManager | None = None
        self._locks: dict[str, asyncio.Lock] = {spec.job_id: asyncio.Lock() for spec in JOB_SPECS}
        self._enabled: dict[str, bool] = {spec.job_id: True for spec in JOB_SPECS}
        self._running: set[str] = set()
        self._bg_tasks: set[asyncio.Task[Any]] = set()

    def bind_mongo(self, mongo: MongoManager) -> None:
        self._mongo = mongo

    async def start(self) -> None:
        if self._mongo is not None:
            try:
                async for doc in self._mongo.db["job_configs"].find({}):
                    jid = str(doc.get("_id") or "")
                    if jid in self._enabled and isinstance(doc.get("enabled"), bool):
                        self._enabled[jid] = doc["enabled"]
            except Exception as exc:
                logger.warning("scheduler.load_configs_failed", error=str(exc))

        for spec in JOB_SPECS:
            for trig_id, cron_kwargs in spec.triggers:
                self._scheduler.add_job(
                    self._execute_scheduled,
                    trigger=CronTrigger(timezone=ET_TZ, **cron_kwargs),
                    id=trig_id,
                    args=[spec.job_id],
                    replace_existing=True,
                    coalesce=True,
                    max_instances=1,
                    misfire_grace_time=120,
                )

        if not self._scheduler.running:
            self._scheduler.start()
            logger.info("scheduler.started", jobs=len(JOB_SPECS))

    def shutdown(self) -> None:
        if self._scheduler.running:
            self._scheduler.shutdown(wait=False)
            logger.info("scheduler.stopped")

    async def _execute_scheduled(self, job_id: str) -> None:
        if not self._enabled.get(job_id, True):
            return
        await self.run_job(job_id, trigger="cron")

    def trigger_now_background(self, job_id: str) -> bool:
        if job_id not in JOB_MAP:
            raise KeyError(job_id)
        if job_id in self._running:
            return False
        task = asyncio.create_task(self.run_job(job_id, trigger="manual"))
        self._bg_tasks.add(task)
        task.add_done_callback(self._bg_tasks.discard)
        return True

    async def set_enabled(self, job_id: str, enabled: bool) -> None:
        if job_id not in JOB_MAP:
            raise KeyError(job_id)
        self._enabled[job_id] = enabled
        if self._mongo is not None:
            await self._mongo.db["job_configs"].update_one(
                {"_id": job_id},
                {"$set": {"enabled": enabled, "updated_at": utc_now()}},
                upsert=True,
            )

    def next_run_for(self, job_id: str) -> datetime | None:
        spec = JOB_MAP.get(job_id)
        if not spec or not self._enabled.get(job_id, True) or not self._scheduler.running:
            return None
        candidates: list[datetime] = []
        for trig_id, _ in spec.triggers:
            job = self._scheduler.get_job(trig_id)
            if job and job.next_run_time:
                candidates.append(ensure_utc(job.next_run_time))
        return min(candidates) if candidates else None

    def is_running(self, job_id: str) -> bool:
        return job_id in self._running

    def is_enabled(self, job_id: str) -> bool:
        return self._enabled.get(job_id, True)

    async def run_job(self, job_id: str, trigger: str = "manual") -> dict[str, Any]:
        if self._mongo is None:
            return {"job_id": job_id, "status": "skipped", "error": "Mongo unavailable"}

        lock = self._locks[job_id]
        if lock.locked():
            return {"job_id": job_id, "status": "skipped", "error": "Already running"}

        async with lock:
            self._running.add(job_id)
            run_id = uuid4().hex[:12]
            started_at = utc_now()
            status = "success"
            summary = ""
            err_msg: str | None = None
            try:
                summary = await self._dispatch_job(job_id)
            except Exception as exc:
                status = "failed"
                err_msg = str(exc)[:400]
                logger.warning("scheduler.job_failed", job_id=job_id, error=err_msg)
            finally:
                self._running.discard(job_id)

            finished_at = utc_now()
            duration_ms = int((finished_at - started_at).total_seconds() * 1000)
            doc = {
                "run_id": run_id,
                "job_id": job_id,
                "trigger": trigger,
                "status": status,
                "started_at": started_at,
                "finished_at": finished_at,
                "duration_ms": duration_ms,
                "summary": summary,
                "error": err_msg,
            }
            try:
                await self._mongo.db["job_runs"].insert_one(doc)
            except Exception as exc:
                logger.warning("scheduler.log_write_failed", job_id=job_id, error=str(exc))

            logger.info(
                "scheduler.job_finished",
                job_id=job_id,
                trigger=trigger,
                status=status,
                duration_ms=duration_ms,
                summary=summary,
            )
            return doc

    async def _dispatch_job(self, job_id: str) -> str:
        assert self._mongo is not None
        mongo = self._mongo

        handlers: dict[str, Callable[[], Awaitable[str]]] = {
            "wire_sync": lambda: self._run_wire(mongo),
            "hot_sync": lambda: self._run_hot(mongo),
            "full_sync": lambda: self._run_full(mongo),
            "calendar_sync": lambda: self._run_calendar(mongo),
            "insider_sync": lambda: self._run_insider(mongo),
            "ownership_sync": lambda: self._run_ownership(mongo),
        }
        handler = handlers.get(job_id)
        if handler is None:
            raise KeyError(f"Unknown job_id: {job_id}")
        return await handler()

    async def _run_wire(self, mongo: MongoManager) -> str:
        from carlin_dash.interfaces.http.v1.wire import _run_wire_sync

        res = await _run_wire_sync(mongo)
        return (
            f"快讯 {res.fetched_bubbleseek} · 8-K {res.fetched_sec_8k} · 入库 {res.upserted_items}"
        )

    async def _run_hot(self, mongo: MongoManager) -> str:
        res = await OverviewSyncService(mongo.db).sync_hot()
        return f"热点更新 {res['processed']} 只（失败 {res['failed']}）"

    async def _run_full(self, mongo: MongoManager) -> str:
        res = await OverviewSyncService(mongo.db).sync_all()
        return f"全池更新 {res.processed_symbols} 只（失败 {len(res.failed_symbols)}）"

    async def _run_calendar(self, mongo: MongoManager) -> str:
        from carlin_dash.interfaces.http.v1.calendar import run_full_calendar_sync

        res = await run_full_calendar_sync(mongo)
        return f"日历事件 {res.updated_upcoming} · 归档 {res.upserted_archive}"

    async def _run_insider(self, mongo: MongoManager) -> str:
        from carlin_dash.interfaces.http.v1.chips import run_insider_sync

        res = await run_insider_sync(mongo)
        return f"抓取 {res.fetched_trades} 条 · 入库 {res.upserted_trades}"

    async def _run_ownership(self, mongo: MongoManager) -> str:
        from carlin_dash.interfaces.http.v1.chips import run_ownership_sync

        res = await run_ownership_sync(mongo)
        return f"覆盖 {res.synced_symbols} 只 · 更新 {res.updated_count}"
