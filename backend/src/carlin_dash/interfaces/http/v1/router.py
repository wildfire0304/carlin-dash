from fastapi import APIRouter

from carlin_dash.interfaces.http.v1.dashboard import router as dashboard_router
from carlin_dash.interfaces.http.v1.health import router as health_router

api_v1_router = APIRouter()
api_v1_router.include_router(health_router)
api_v1_router.include_router(dashboard_router)
