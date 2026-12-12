from fastapi import APIRouter, HTTPException, Request

from carlin_dash.application.services.sync_overview import (
    OverviewSyncService,
    SectorsWorkspaceResponse,
)

router = APIRouter(prefix="/sectors", tags=["sectors"])


@router.get(
    "/workspace",
    response_model=SectorsWorkspaceResponse,
    operation_id="getSectorsWorkspace",
)
async def get_sectors_workspace(request: Request) -> SectorsWorkspaceResponse:
    mongo = getattr(request.app.state, "mongo", None)
    if mongo is None:
        raise HTTPException(status_code=503, detail="Database unavailable")
    service = OverviewSyncService(mongo.db)
    return await service.get_sectors_workspace()
