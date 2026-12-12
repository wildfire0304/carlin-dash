from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Request
from pydantic import BaseModel

from carlin_dash import __version__
from carlin_dash.core.time import utc_now

router = APIRouter(tags=["system"])


class HealthResponse(BaseModel):
    status: Literal["ok", "degraded"]
    version: str
    server_time_utc: datetime
    mongo_connected: bool


@router.get("/health", response_model=HealthResponse, operation_id="getHealth")
async def get_health(request: Request) -> HealthResponse:
    mongo = getattr(request.app.state, "mongo", None)
    mongo_ok = False
    if mongo is not None:
        try:
            mongo_ok = await mongo.ping()
        except Exception:
            mongo_ok = False

    return HealthResponse(
        status="ok" if mongo_ok else "degraded",
        version=__version__,
        server_time_utc=utc_now(),
        mongo_connected=mongo_ok,
    )
