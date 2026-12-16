from fastapi import APIRouter

from carlin_dash.interfaces.http.v1.admin import router as admin_router
from carlin_dash.interfaces.http.v1.auth import router as auth_router
from carlin_dash.interfaces.http.v1.calendar import router as calendar_router
from carlin_dash.interfaces.http.v1.chips import router as chips_router
from carlin_dash.interfaces.http.v1.dashboard import router as dashboard_router
from carlin_dash.interfaces.http.v1.health import router as health_router
from carlin_dash.interfaces.http.v1.screener import router as screener_router
from carlin_dash.interfaces.http.v1.sectors import router as sectors_router
from carlin_dash.interfaces.http.v1.stocks import router as stocks_router
from carlin_dash.interfaces.http.v1.watchlist import router as watchlist_router
from carlin_dash.interfaces.http.v1.wire import router as wire_router

api_v1_router = APIRouter()
api_v1_router.include_router(health_router)
api_v1_router.include_router(dashboard_router)
api_v1_router.include_router(sectors_router)
api_v1_router.include_router(watchlist_router)
api_v1_router.include_router(screener_router)
api_v1_router.include_router(stocks_router)
api_v1_router.include_router(chips_router)
api_v1_router.include_router(wire_router)
api_v1_router.include_router(calendar_router)
api_v1_router.include_router(admin_router)
api_v1_router.include_router(auth_router)
