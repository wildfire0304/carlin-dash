from fastapi import APIRouter, HTTPException, Request

from carlin_dash.application.services.sync_overview import (
    DashboardOverviewResponse,
    OverviewSyncService,
    SyncResultResponse,
)
from carlin_dash.application.singleflight import Singleflight

router = APIRouter(prefix="/dashboard", tags=["dashboard"])
_sync_flight = Singleflight()


def _get_service(request: Request) -> OverviewSyncService:
    mongo = getattr(request.app.state, "mongo", None)
    if mongo is None:
        raise HTTPException(status_code=503, detail="Database unavailable")
    return OverviewSyncService(mongo.db)


@router.get(
    "/overview",
    response_model=DashboardOverviewResponse,
    operation_id="getDashboardOverview",
)
async def get_dashboard_overview(request: Request) -> DashboardOverviewResponse:
    service = _get_service(request)
    return await service.get_overview()


@router.post(
    "/sync",
    response_model=SyncResultResponse,
    operation_id="triggerDashboardSync",
)
async def trigger_dashboard_sync(request: Request) -> SyncResultResponse:
    service = _get_service(request)
    return await _sync_flight.do("overview_sync", service.sync_all)
