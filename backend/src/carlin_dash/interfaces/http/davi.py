import hashlib
import hmac
import json
import re
import time
from datetime import datetime
from typing import Annotated, Any, Literal

import structlog
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field, ValidationError
from pymongo import DESCENDING, UpdateOne

from carlin_dash.core.config import get_settings
from carlin_dash.core.security import require_authenticated_user
from carlin_dash.core.time import ensure_utc, utc_now

logger = structlog.get_logger(__name__)

davi_webhook_router = APIRouter(prefix="/api/internal/davi", tags=["davi"])
davi_cards_router = APIRouter(
    prefix="/api/davi",
    tags=["davi"],
    dependencies=[Depends(require_authenticated_user)],
)

DaviDirection = Literal["偏多", "偏空", "中性"]
DaviKind = Literal["original", "quote"]

_MAX_TIMESTAMP_SKEW_SEC = 300


class DaviCard(BaseModel):
    id: str
    author: str = ""
    handle: str = ""
    direction: DaviDirection = "中性"
    tickers: list[str] = Field(default_factory=list)
    theme: str = ""
    summary: str = ""
    ai_comment: str = ""
    risk: str = ""
    target: str = ""
    kind: DaviKind = "original"
    original_text: str = ""
    quoted_author: str = ""
    quoted_handle: str = ""
    quoted_text: str = ""
    quoted_url: str = ""
    image_url: str = ""
    source_url: str = ""
    time_text: str = ""


class DaviCardRecord(DaviCard):
    created_at: datetime
    updated_at: datetime


class DaviWebhookResponse(BaseModel):
    ok: bool = True
    received: int
    upserted: int
    modified: int


class DaviCardsListResponse(BaseModel):
    items: list[DaviCardRecord]
    count: int


def _verify_davi_signature(request: Request, raw_body: bytes) -> None:
    secret = get_settings().davi_webhook_secret.strip()
    if not secret:
        raise HTTPException(status_code=401, detail="bad signature")

    ts_header = (request.headers.get("x-davi-timestamp") or "").strip()
    sig_header = (request.headers.get("x-davi-signature") or "").strip()
    if not ts_header or not sig_header:
        raise HTTPException(status_code=401, detail="bad signature")

    try:
        ts_int = int(ts_header)
    except ValueError as exc:
        raise HTTPException(status_code=401, detail="bad signature") from exc

    if abs(int(time.time()) - ts_int) > _MAX_TIMESTAMP_SKEW_SEC:
        raise HTTPException(status_code=401, detail="bad signature")

    msg = f"{ts_header}.".encode() + raw_body
    expected_sig = "sha256=" + hmac.new(
        secret.encode("utf-8"), msg, hashlib.sha256
    ).hexdigest()
    if not hmac.compare_digest(expected_sig, sig_header):
        raise HTTPException(status_code=401, detail="bad signature")


@davi_webhook_router.post(
    "/webhook",
    response_model=DaviWebhookResponse,
    operation_id="ingestDaviWebhook",
)
async def ingest_davi_webhook(request: Request) -> DaviWebhookResponse:
    raw_body = await request.body()
    _verify_davi_signature(request, raw_body)

    try:
        payload = json.loads(raw_body.decode("utf-8"))
    except Exception as exc:
        raise HTTPException(status_code=400, detail="invalid json") from exc

    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="invalid json")

    if payload.get("event") != "davi.cards.created":
        raise HTTPException(status_code=400, detail="unknown event")

    raw_items = payload.get("items")
    if not isinstance(raw_items, list):
        raise HTTPException(status_code=400, detail="invalid json")

    cards: list[DaviCard] = []
    try:
        for item in raw_items:
            if not isinstance(item, dict):
                raise HTTPException(status_code=400, detail="invalid json")
            card = DaviCard.model_validate(item)
            if not card.id.strip():
                raise HTTPException(status_code=400, detail="invalid json")
            cards.append(card)
    except ValidationError as exc:
        raise HTTPException(status_code=400, detail="invalid json") from exc

    mongo = getattr(request.app.state, "mongo", None)
    if mongo is None:
        raise HTTPException(status_code=503, detail="Database unavailable")

    now = utc_now()
    ops = [
        UpdateOne(
            {"id": card.id},
            {
                "$set": {
                    **card.model_dump(),
                    "updated_at": now,
                },
                "$setOnInsert": {"created_at": now},
            },
            upsert=True,
        )
        for card in cards
    ]

    upserted = 0
    modified = 0
    if ops:
        res = await mongo.db["davi_cards"].bulk_write(ops, ordered=False)
        upserted = int(res.upserted_count)
        modified = int(res.modified_count)

    delivery_id = request.headers.get("x-davi-delivery", "")
    logger.info(
        "davi.webhook.ingested",
        delivery_id=delivery_id,
        received=len(cards),
        upserted=upserted,
        modified=modified,
    )
    return DaviWebhookResponse(
        ok=True,
        received=len(cards),
        upserted=upserted,
        modified=modified,
    )


def _to_card_record(doc: dict[str, Any], now: datetime | None = None) -> DaviCardRecord:
    """Map a raw ``davi_cards`` document to the API record (shared by internal/public reads)."""
    fallback = now or utc_now()
    return DaviCardRecord(
        id=str(doc.get("id") or ""),
        author=str(doc.get("author") or ""),
        handle=str(doc.get("handle") or ""),
        direction=doc.get("direction") or "中性",
        tickers=list(doc.get("tickers") or []),
        theme=str(doc.get("theme") or ""),
        summary=str(doc.get("summary") or ""),
        ai_comment=str(doc.get("ai_comment") or ""),
        risk=str(doc.get("risk") or ""),
        target=str(doc.get("target") or ""),
        kind=doc.get("kind") or "original",
        original_text=str(doc.get("original_text") or ""),
        quoted_author=str(doc.get("quoted_author") or ""),
        quoted_handle=str(doc.get("quoted_handle") or ""),
        quoted_text=str(doc.get("quoted_text") or ""),
        quoted_url=str(doc.get("quoted_url") or ""),
        image_url=str(doc.get("image_url") or ""),
        source_url=str(doc.get("source_url") or ""),
        time_text=str(doc.get("time_text") or ""),
        created_at=ensure_utc(doc.get("created_at") or fallback),
        updated_at=ensure_utc(doc.get("updated_at") or fallback),
    )


@davi_cards_router.get(
    "/cards",
    response_model=DaviCardsListResponse,
    operation_id="listDaviCards",
)
async def list_davi_cards(
    request: Request,
    limit: Annotated[int, Query(ge=1, le=400)] = 30,
    before_id: Annotated[str | None, Query()] = None,
    direction: Annotated[DaviDirection | None, Query()] = None,
    ticker: Annotated[str | None, Query()] = None,
) -> DaviCardsListResponse:
    mongo = getattr(request.app.state, "mongo", None)
    if mongo is None:
        raise HTTPException(status_code=503, detail="Database unavailable")

    query: dict[str, Any] = {}
    if before_id and before_id.strip():
        query["id"] = {"$lt": before_id.strip()}
    if direction:
        query["direction"] = direction
    if ticker and ticker.strip():
        cleaned = ticker.strip().lstrip("$")
        query["tickers"] = {"$regex": f"^{re.escape(cleaned)}$", "$options": "i"}

    cursor = mongo.db["davi_cards"].find(query).sort("id", DESCENDING).limit(limit)
    items: list[DaviCardRecord] = []
    now = utc_now()
    async for doc in cursor:
        items.append(_to_card_record(doc, now))

    return DaviCardsListResponse(items=items, count=len(items))
