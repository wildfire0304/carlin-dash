"""Public read-only tweets feed backing the shareable ``/tweets`` page.

Deliberately unauthenticated and independent from the private terminal: only the
whitelisted Davi card fields are exposed, reads are capped and cached briefly at
the browser edge, and ingestion/deletion stay on their own protected endpoints.
"""

from __future__ import annotations

import re
from typing import Annotated, Any

from fastapi import APIRouter, HTTPException, Query, Request, Response
from pymongo import DESCENDING

from carlin_dash.core.time import utc_now
from carlin_dash.interfaces.http.davi import (
    DaviCardRecord,
    DaviCardsListResponse,
    DaviDirection,
    _to_card_record,
)

router = APIRouter(prefix="/public", tags=["public"])

_PUBLIC_CARD_FIELDS = {
    "_id": 0,
    "id": 1,
    "author": 1,
    "handle": 1,
    "direction": 1,
    "tickers": 1,
    "theme": 1,
    "summary": 1,
    "ai_comment": 1,
    "risk": 1,
    "target": 1,
    "kind": 1,
    "original_text": 1,
    "quoted_author": 1,
    "quoted_handle": 1,
    "quoted_text": 1,
    "quoted_url": 1,
    "image_url": 1,
    "source_url": 1,
    "time_text": 1,
    "created_at": 1,
    "updated_at": 1,
}


@router.get(
    "/tweets",
    response_model=DaviCardsListResponse,
    operation_id="getPublicTweets",
)
async def get_public_tweets(
    request: Request,
    response: Response,
    limit: Annotated[int, Query(ge=1, le=300)] = 30,
    before_id: Annotated[str | None, Query()] = None,
    direction: Annotated[DaviDirection | None, Query()] = None,
    ticker: Annotated[str | None, Query()] = None,
) -> DaviCardsListResponse:
    """Latest tweet summary cards for the public share page (no auth)."""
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

    cursor = (
        mongo.db["davi_cards"]
        .find(query, _PUBLIC_CARD_FIELDS)
        .sort("id", DESCENDING)
        .limit(limit)
    )
    now = utc_now()
    items: list[DaviCardRecord] = []
    async for doc in cursor:
        items.append(_to_card_record(doc, now))

    response.headers["Cache-Control"] = "public, max-age=15"
    return DaviCardsListResponse(items=items, count=len(items))
