from fastapi import APIRouter, Depends

from carlin_dash.core.security import require_authenticated_user
from carlin_dash.interfaces.http.v1.admin import router as admin_router
from carlin_dash.interfaces.http.v1.auth import router as auth_router
from carlin_dash.interfaces.http.v1.calendar import public_router as calendar_public_router
from carlin_dash.interfaces.http.v1.calendar import router as calendar_router
from carlin_dash.interfaces.http.v1.chain import router as chain_router
from carlin_dash.interfaces.http.v1.chips import router as chips_router
from carlin_dash.interfaces.http.v1.dashboard import router as dashboard_router
from carlin_dash.interfaces.http.v1.health import router as health_router
from carlin_dash.interfaces.http.v1.public_tweets import router as public_tweets_router
from carlin_dash.interfaces.http.v1.screener import router as screener_router
from carlin_dash.interfaces.http.v1.sectors import router as sectors_router
from carlin_dash.interfaces.http.v1.stocks import router as stocks_router
from carlin_dash.interfaces.http.v1.watchlist import router as watchlist_router
from carlin_dash.interfaces.http.v1.wire import public_router as wire_public_router
from carlin_dash.interfaces.http.v1.wire import router as wire_router

_auth_deps = [Depends(require_authenticated_user)]

api_v1_router = APIRouter()
api_v1_router.include_router(health_router)
api_v1_router.include_router(auth_router)
api_v1_router.include_router(dashboard_router, dependencies=_auth_deps)
api_v1_router.include_router(sectors_router, dependencies=_auth_deps)
api_v1_router.include_router(chain_router, dependencies=_auth_deps)
api_v1_router.include_router(watchlist_router, dependencies=_auth_deps)
api_v1_router.include_router(screener_router, dependencies=_auth_deps)
api_v1_router.include_router(stocks_router, dependencies=_auth_deps)
api_v1_router.include_router(chips_router, dependencies=_auth_deps)
api_v1_router.include_router(wire_public_router)
api_v1_router.include_router(wire_router, dependencies=_auth_deps)
api_v1_router.include_router(calendar_public_router)
api_v1_router.include_router(public_tweets_router)
api_v1_router.include_router(calendar_router, dependencies=_auth_deps)
api_v1_router.include_router(admin_router, dependencies=_auth_deps)
