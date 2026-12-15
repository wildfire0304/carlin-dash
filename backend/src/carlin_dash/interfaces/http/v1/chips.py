from dataclasses import asdict
from datetime import datetime
from typing import Any, Literal

import structlog
from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel
from pymongo import UpdateOne

from carlin_dash.adapters.providers.sec_form4 import SecForm4Provider
from carlin_dash.application.singleflight import Singleflight
from carlin_dash.core.time import utc_now
from carlin_dash.domain.insider import InsiderTradeRecord, SignalTag, classify_insider_signals
from carlin_dash.interfaces.http.v1.screener import CORE_LEADER_SYMBOLS

logger = structlog.get_logger(__name__)
router = APIRouter(prefix="/chips", tags=["chips"])
_insider_sync_flight = Singleflight()
_sec_provider = SecForm4Provider()


class InsiderTradeDTO(BaseModel):
    external_id: str
    symbol: str
    name: str | None = None
    sector_cn: str | None = None
    filing_date: str
    transaction_date: str
    insider_name: str
    insider_title: str
    transaction_code: Literal["P", "S"]
    shares: float
    price: float
    value_usd: float
    signal_tags: list[SignalTag]
    sec_url: str


class InsiderListResponse(BaseModel):
    total_trades: int
    buy_count: int
    sell_count: int
    cluster_count: int
    exec_buy_count: int
    large_buy_count: int
    last_synced_at: datetime | None = None
    items: list[InsiderTradeDTO]


class InsiderSyncResponse(BaseModel):
    synced_symbols: int
    fetched_trades: int
    upserted_trades: int
    synced_at: datetime


@router.get(
    "/insider",
    response_model=InsiderListResponse,
    operation_id="getInsiderTrades",
)
async def get_insider_trades(
    request: Request,
    symbol: str | None = Query(default=None, description="Optional symbol filter"),
    limit: int = Query(default=200, ge=1, le=500),
) -> InsiderListResponse:
    mongo = getattr(request.app.state, "mongo", None)
    if mongo is None:
        raise HTTPException(status_code=503, detail="Database unavailable")

    query: dict[str, Any] = {"source_type": "form4"}
    if symbol:
        query["symbol"] = symbol.strip().upper()

    cursor = (
        mongo.db["insider_trades"]
        .find(query)
        .sort([("transaction_date", -1), ("value_usd", -1)])
        .limit(limit)
    )
    docs = [d async for d in cursor]

    syms = list({str(d["symbol"]) for d in docs})
    meta_map: dict[str, tuple[str | None, str | None]] = {}
    if syms:
        m_cursor = mongo.db["market_snapshots"].find(
            {"symbol": {"$in": syms}}, {"symbol": 1, "name": 1, "sector_cn": 1}
        )
        async for m in m_cursor:
            meta_map[str(m["symbol"])] = (m.get("name"), m.get("sector_cn"))

    items: list[InsiderTradeDTO] = []
    buy_count = 0
    sell_count = 0
    cluster_count = 0
    exec_buy_count = 0
    large_buy_count = 0
    last_synced: datetime | None = None

    for d in docs:
        code: Literal["P", "S"] = "P" if d.get("transaction_code") == "P" else "S"
        tags: list[SignalTag] = [
            t for t in (d.get("signal_tags") or []) if t in ("cluster", "exec_buy", "large_buy")
        ]
        if code == "P":
            buy_count += 1
        else:
            sell_count += 1
        if "cluster" in tags:
            cluster_count += 1
        if "exec_buy" in tags:
            exec_buy_count += 1
        if "large_buy" in tags:
            large_buy_count += 1
        updated = d.get("updated_at")
        if isinstance(updated, datetime) and (last_synced is None or updated > last_synced):
            last_synced = updated

        sym = str(d["symbol"])
        m_name, m_sec = meta_map.get(sym, (None, None))
        items.append(
            InsiderTradeDTO(
                external_id=str(d["external_id"]),
                symbol=sym,
                name=m_name,
                sector_cn=m_sec,
                filing_date=str(d.get("filing_date") or ""),
                transaction_date=str(d.get("transaction_date") or ""),
                insider_name=str(d.get("insider_name") or ""),
                insider_title=str(d.get("insider_title") or ""),
                transaction_code=code,
                shares=float(d.get("shares") or 0.0),
                price=float(d.get("price") or 0.0),
                value_usd=float(d.get("value_usd") or 0.0),
                signal_tags=tags,
                sec_url=str(d.get("sec_url") or ""),
            )
        )

    return InsiderListResponse(
        total_trades=len(items),
        buy_count=buy_count,
        sell_count=sell_count,
        cluster_count=cluster_count,
        exec_buy_count=exec_buy_count,
        large_buy_count=large_buy_count,
        last_synced_at=last_synced,
        items=items,
    )


@router.post(
    "/insider/sync",
    response_model=InsiderSyncResponse,
    operation_id="syncInsiderTrades",
)
async def sync_insider_trades(
    request: Request,
    symbols: str = Query(
        default="", description="Optional comma-separated symbols; defaults to core leaders"
    ),
    lookback_days: int = Query(default=60, ge=7, le=180),
) -> InsiderSyncResponse:
    mongo = getattr(request.app.state, "mongo", None)
    if mongo is None:
        raise HTTPException(status_code=503, detail="Database unavailable")

    target_syms = (
        [s.strip().upper() for s in symbols.split(",") if s.strip()]
        if symbols.strip()
        else list(CORE_LEADER_SYMBOLS)
    )

    async def _do_sync() -> InsiderSyncResponse:
        records: list[InsiderTradeRecord] = await _sec_provider.fetch_recent_trades(
            target_syms, lookback_days=lookback_days, max_filings_per_symbol=5
        )
        tags_map = classify_insider_signals(records)
        now = utc_now()
        ops = [
            UpdateOne(
                {"source_type": "form4", "external_id": r.external_id},
                {
                    "$set": {
                        **asdict(r),
                        "source_type": "form4",
                        "signal_tags": tags_map.get(r.external_id, []),
                        "updated_at": now,
                    }
                },
                upsert=True,
            )
            for r in records
        ]
        upserted = 0
        if ops:
            res = await mongo.db["insider_trades"].bulk_write(ops, ordered=False)
            upserted = int(res.upserted_count + res.modified_count)

        logger.info(
            "chips.insider_synced",
            symbols=len(target_syms),
            fetched=len(records),
            upserted=upserted,
        )
        return InsiderSyncResponse(
            synced_symbols=len(target_syms),
            fetched_trades=len(records),
            upserted_trades=upserted,
            synced_at=now,
        )

    return await _insider_sync_flight.do(
        f"insider_sync:{','.join(sorted(target_syms))}", _do_sync
    )
