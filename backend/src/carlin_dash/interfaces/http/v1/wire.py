import asyncio
from datetime import datetime, timedelta
from typing import Annotated, Any, Literal

import structlog
from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, Field
from pymongo import UpdateOne

from carlin_dash.adapters.notifiers.webhook import (
    WebhookSendResult,
    send_feishu_webhook,
    send_telegram_webhook,
)
from carlin_dash.adapters.providers.bubbleseek import (
    BubbleSeekRawItem,
    fetch_bubbleseek_messages,
)
from carlin_dash.adapters.providers.sec_8k import Sec8kRawItem, fetch_recent_sec_8k
from carlin_dash.adapters.providers.translator import translate_batch_en_to_zh
from carlin_dash.adapters.providers.yfinance_news import (
    YFinanceNewsRawItem,
    fetch_yfinance_stock_news,
)
from carlin_dash.application.singleflight import Singleflight
from carlin_dash.core.time import ensure_utc, utc_now
from carlin_dash.domain.wire import (
    WireCategory,
    WireSentiment,
    classify_category,
    classify_sentiment,
    clean_wire_text,
    extract_symbols,
    should_keep_wire_item,
)
from carlin_dash.interfaces.http.v1.screener import CORE_LEADER_SYMBOLS

logger = structlog.get_logger(__name__)
router = APIRouter(prefix="/wire", tags=["wire"])
_wire_sync_flight = Singleflight()

WireSource = Literal["bubbleseek", "sec_8k", "yfinance"]
SYMBOL_FALLBACK_TTL = timedelta(hours=6)


class WireItemDTO(BaseModel):
    external_id: str
    source: WireSource
    text: str
    symbols: list[str]
    category: WireCategory
    sentiment: WireSentiment
    published_at: datetime
    url: str


class WireFeedResponse(BaseModel):
    total_items: int
    last_synced_at: datetime | None = None
    items: list[WireItemDTO]


class WireSyncResponse(BaseModel):
    fetched_bubbleseek: int
    fetched_sec_8k: int
    upserted_items: int
    synced_at: datetime


class WireAlertConfigDTO(BaseModel):
    feishu_webhook: str = ""
    telegram_bot_token: str = ""
    telegram_chat_id: str = ""
    rule_sec_8k_and_insider: bool = True
    rule_sec_8k_watchlist_only: bool = False
    rule_daily_close_digest: bool = False
    rule_premarket_mover_digest: bool = False
    watchlist_symbols: list[str] = Field(default_factory=list)
    updated_at: datetime | None = None


class WireAlertConfigUpdateRequest(BaseModel):
    feishu_webhook: str = ""
    telegram_bot_token: str = ""
    telegram_chat_id: str = ""
    rule_sec_8k_and_insider: bool = True
    rule_sec_8k_watchlist_only: bool = False
    rule_daily_close_digest: bool = False
    rule_premarket_mover_digest: bool = False
    watchlist_symbols: list[str] = Field(default_factory=list)


class WireAlertTestResultDTO(BaseModel):
    channel: str
    ok: bool
    detail: str


class WireAlertTestResponse(BaseModel):
    results: list[WireAlertTestResultDTO]


class WireAlertLogDTO(BaseModel):
    channel: str
    rule: str
    title: str
    message: str
    ok: bool
    detail: str
    created_at: datetime


class WireAlertLogsResponse(BaseModel):
    items: list[WireAlertLogDTO]


async def _load_symbol_universe(mongo: Any) -> set[str]:
    universe = {s.upper() for s in CORE_LEADER_SYMBOLS}
    cursor = mongo.db["market_snapshots"].find({}, {"symbol": 1})
    async for doc in cursor:
        sym = str(doc.get("symbol", "")).strip().upper()
        if sym:
            universe.add(sym)
    return universe


async def _load_alert_config(mongo: Any) -> WireAlertConfigDTO:
    doc = await mongo.db["wire_alert_config"].find_one({"_id": "default"})
    if not doc:
        return WireAlertConfigDTO()
    return WireAlertConfigDTO(
        feishu_webhook=str(doc.get("feishu_webhook") or ""),
        telegram_bot_token=str(doc.get("telegram_bot_token") or ""),
        telegram_chat_id=str(doc.get("telegram_chat_id") or ""),
        rule_sec_8k_and_insider=bool(doc.get("rule_sec_8k_and_insider", True)),
        rule_sec_8k_watchlist_only=bool(doc.get("rule_sec_8k_watchlist_only", False)),
        rule_daily_close_digest=bool(doc.get("rule_daily_close_digest", False)),
        rule_premarket_mover_digest=bool(doc.get("rule_premarket_mover_digest", False)),
        watchlist_symbols=[str(s).upper() for s in doc.get("watchlist_symbols", [])],
        updated_at=ensure_utc(doc["updated_at"]) if doc.get("updated_at") else None,
    )


async def _dispatch_webhooks(
    mongo: Any,
    cfg: WireAlertConfigDTO,
    rule: str,
    title: str,
    message: str,
) -> list[WebhookSendResult]:
    tasks = []
    if cfg.feishu_webhook.strip():
        tasks.append(send_feishu_webhook(cfg.feishu_webhook, f"{title}\n{message}"))
    if cfg.telegram_bot_token.strip() and cfg.telegram_chat_id.strip():
        tasks.append(
            send_telegram_webhook(
                cfg.telegram_bot_token,
                cfg.telegram_chat_id,
                f"{title}\n{message}",
            )
        )
    if not tasks:
        return []

    results = list(await asyncio.gather(*tasks))
    now = utc_now()
    log_docs = [
        {
            "channel": r.channel,
            "rule": rule,
            "title": title,
            "message": message,
            "ok": r.ok,
            "detail": r.detail,
            "created_at": now,
        }
        for r in results
    ]
    if log_docs:
        await mongo.db["wire_alert_logs"].insert_many(log_docs)
    return results


async def _run_wire_sync(mongo: Any) -> WireSyncResponse:
    universe = await _load_symbol_universe(mongo)
    bs_res, sec_res = await asyncio.gather(
        fetch_bubbleseek_messages(limit=50),
        fetch_recent_sec_8k(list(CORE_LEADER_SYMBOLS), days=14, limit=30),
        return_exceptions=True,
    )

    bs_items: list[BubbleSeekRawItem] = bs_res if isinstance(bs_res, list) else []
    sec_items: list[Sec8kRawItem] = sec_res if isinstance(sec_res, list) else []
    if isinstance(bs_res, Exception):
        logger.warning("bubbleseek_fetch_failed", error=str(bs_res))
    if isinstance(sec_res, Exception):
        logger.warning("sec8k_fetch_failed", error=str(sec_res))

    now = utc_now()
    ops: list[UpdateOne] = []
    new_8k_candidates: list[tuple[str, str, str]] = []

    for item in bs_items:
        if not should_keep_wire_item(item.text):
            continue
        cleaned = clean_wire_text(item.text)
        if not cleaned:
            continue
        symbols = extract_symbols(item.text, valid_symbols=universe)
        category = classify_category(item.text, source="bubbleseek")
        sentiment = classify_sentiment(cleaned)
        ops.append(
            UpdateOne(
                {"external_id": item.external_id},
                {
                    "$set": {
                        "external_id": item.external_id,
                        "source": "bubbleseek",
                        "text": cleaned,
                        "symbols": symbols,
                        "category": category,
                        "sentiment": sentiment,
                        "published_at": ensure_utc(item.published_at),
                        "url": item.url,
                        "synced_at": now,
                    }
                },
                upsert=True,
            )
        )

    for sec_item in sec_items:
        sentiment = classify_sentiment(sec_item.text)
        ops.append(
            UpdateOne(
                {"external_id": sec_item.external_id},
                {
                    "$set": {
                        "external_id": sec_item.external_id,
                        "source": "sec_8k",
                        "text": sec_item.text,
                        "symbols": [sec_item.symbol],
                        "category": "sec_8k",
                        "sentiment": sentiment,
                        "published_at": ensure_utc(sec_item.published_at),
                        "url": sec_item.url,
                        "synced_at": now,
                    }
                },
                upsert=True,
            )
        )
        new_8k_candidates.append((sec_item.external_id, sec_item.symbol, sec_item.text))

    upserted = 0
    if ops:
        # Check which 8-K items are genuinely new before upserting so we only alert once
        existing_ids: set[str] = set()
        if new_8k_candidates:
            cur = mongo.db["wire_items"].find(
                {"external_id": {"$in": [eid for eid, _, _ in new_8k_candidates]}},
                {"external_id": 1},
            )
            async for doc in cur:
                existing_ids.add(str(doc["external_id"]))

        result = await mongo.db["wire_items"].bulk_write(ops, ordered=False)
        upserted = int(result.upserted_count + result.modified_count)

        fresh_8k_pairs = [
            (sym, txt) for eid, sym, txt in new_8k_candidates if eid not in existing_ids
        ]
        if fresh_8k_pairs:
            cfg = await _load_alert_config(mongo)
            if cfg.rule_sec_8k_watchlist_only and cfg.watchlist_symbols:
                wl_set = {s.upper() for s in cfg.watchlist_symbols}
                fresh_8k = [txt for sym, txt in fresh_8k_pairs if sym in wl_set]
            else:
                fresh_8k = [txt for _, txt in fresh_8k_pairs]
            if fresh_8k and cfg.rule_sec_8k_and_insider and (
                cfg.feishu_webhook.strip()
                or (cfg.telegram_bot_token.strip() and cfg.telegram_chat_id.strip())
            ):
                summary = "\n".join(f"• {line}" for line in fresh_8k[:5])
                await _dispatch_webhooks(
                    mongo,
                    cfg,
                    rule="sec_8k_and_insider",
                    title=f"【SEC 8-K 新公告 ({len(fresh_8k)} 条)】",
                    message=summary,
                )

    return WireSyncResponse(
        fetched_bubbleseek=len(bs_items),
        fetched_sec_8k=len(sec_items),
        upserted_items=upserted,
        synced_at=now,
    )


async def _sync_symbol_fallback(mongo: Any, symbol: str) -> None:
    universe = await _load_symbol_universe(mongo)
    yf_res, sec_res = await asyncio.gather(
        fetch_yfinance_stock_news(symbol, limit=15),
        fetch_recent_sec_8k([symbol], days=90, limit=10),
        return_exceptions=True,
    )
    yf_items: list[YFinanceNewsRawItem] = yf_res if isinstance(yf_res, list) else []
    sec_items: list[Sec8kRawItem] = sec_res if isinstance(sec_res, list) else []
    if isinstance(yf_res, Exception):
        logger.warning("yfinance_news_fetch_failed", symbol=symbol, error=str(yf_res))
    if isinstance(sec_res, Exception):
        logger.warning("sec8k_symbol_fetch_failed", symbol=symbol, error=str(sec_res))

    now = utc_now()
    matched_yf: list[tuple[YFinanceNewsRawItem, list[str]]] = []
    for item in yf_items:
        extracted = extract_symbols(item.text, valid_symbols=universe)
        # Only tag symbols genuinely mentioned in the article text; skip unrelated sector-wide items
        if extracted and symbol not in extracted:
            continue
        if not extracted and symbol not in item.text.upper():
            continue
        tagged_symbols = extracted if extracted else [symbol]
        matched_yf.append((item, tagged_symbols))

    translated_texts = await translate_batch_en_to_zh(
        [item.text for item, _ in matched_yf],
        concurrency=5,
    )

    ops: list[UpdateOne] = []
    for (item, tagged_symbols), zh_text in zip(matched_yf, translated_texts, strict=True):
        ops.append(
            UpdateOne(
                {"external_id": item.external_id},
                {
                    "$set": {
                        "external_id": item.external_id,
                        "source": "yfinance",
                        "text": zh_text,
                        "symbols": tagged_symbols,
                        "category": classify_category(item.text, source="yfinance"),
                        "sentiment": classify_sentiment(item.text),
                        "published_at": ensure_utc(item.published_at),
                        "url": item.url,
                        "synced_at": now,
                    }
                },
                upsert=True,
            )
        )
    for sec_item in sec_items:
        ops.append(
            UpdateOne(
                {"external_id": sec_item.external_id},
                {
                    "$set": {
                        "external_id": sec_item.external_id,
                        "source": "sec_8k",
                        "text": sec_item.text,
                        "symbols": [sec_item.symbol],
                        "category": "sec_8k",
                        "sentiment": classify_sentiment(sec_item.text),
                        "published_at": ensure_utc(sec_item.published_at),
                        "url": sec_item.url,
                        "synced_at": now,
                    }
                },
                upsert=True,
            )
        )
    if ops:
        await mongo.db["wire_items"].bulk_write(ops, ordered=False)
    await mongo.db["wire_symbol_sync"].update_one(
        {"_id": symbol},
        {"$set": {"synced_at": now}},
        upsert=True,
    )


async def _ensure_symbol_wire_cached(mongo: Any, symbol: str) -> None:
    existing_count = await mongo.db["wire_items"].count_documents({"symbols": symbol})
    if existing_count >= 3:
        return
    cache_doc = await mongo.db["wire_symbol_sync"].find_one({"_id": symbol})
    if (
        cache_doc
        and isinstance(cache_doc.get("synced_at"), datetime)
        and utc_now() - ensure_utc(cache_doc["synced_at"]) < SYMBOL_FALLBACK_TTL
    ):
        return
    try:
        await _wire_sync_flight.do(
            f"wire-symbol:{symbol}",
            lambda: _sync_symbol_fallback(mongo, symbol),
        )
    except Exception as exc:
        logger.warning("wire_symbol_fallback_failed", symbol=symbol, error=str(exc))


@router.get("/feed", response_model=WireFeedResponse, operation_id="getWireFeed")
async def get_wire_feed(
    request: Request,
    symbol: str | None = Query(default=None, description="Optional ticker filter"),
    category: Annotated[WireCategory | None, Query()] = None,
    sentiment: Annotated[WireSentiment | None, Query()] = None,
    refresh: bool = Query(default=False, description="Trigger incremental upstream sync if stale"),
    limit: int = Query(default=200, ge=1, le=1000),
) -> WireFeedResponse:
    mongo = getattr(request.app.state, "mongo", None)
    if mongo is None:
        raise HTTPException(status_code=503, detail="Database unavailable")

    latest_doc = await mongo.db["wire_items"].find_one(
        {"source": {"$in": ["bubbleseek", "sec_8k"]}},
        {"synced_at": 1},
        sort=[("synced_at", -1)],
    )
    need_sync = latest_doc is None or (
        refresh
        and isinstance(latest_doc.get("synced_at"), datetime)
        and utc_now() - ensure_utc(latest_doc["synced_at"]) >= timedelta(seconds=50)
    )

    if need_sync:
        try:
            await _wire_sync_flight.do("wire-sync", lambda: _run_wire_sync(mongo))
        except Exception as exc:
            logger.warning("wire_sync_on_feed_failed", error=str(exc))

    query: dict[str, Any] = {}
    if symbol:
        clean_sym = symbol.strip().upper()
        await _ensure_symbol_wire_cached(mongo, clean_sym)
        query["symbols"] = clean_sym
    else:
        # Keep global /wire feed pure real-time wire + SEC 8-K (exclude per-stock yfinance blogs)
        query["source"] = {"$in": ["bubbleseek", "sec_8k"]}
    if category:
        query["category"] = category
    if sentiment:
        query["sentiment"] = sentiment

    cursor = mongo.db["wire_items"].find(query).sort("published_at", -1).limit(limit)
    docs = [d async for d in cursor]

    last_synced: datetime | None = None
    items: list[WireItemDTO] = []
    for d in docs:
        synced_at = d.get("synced_at")
        if isinstance(synced_at, datetime):
            utc_synced = ensure_utc(synced_at)
            if last_synced is None or utc_synced > last_synced:
                last_synced = utc_synced
        raw_source = str(d.get("source") or "")
        item_source: WireSource = (
            "sec_8k"
            if raw_source == "sec_8k"
            else "yfinance"
            if raw_source == "yfinance"
            else "bubbleseek"
        )
        items.append(
            WireItemDTO(
                external_id=str(d["external_id"]),
                source=item_source,
                text=str(d.get("text") or ""),
                symbols=[str(s) for s in d.get("symbols", [])],
                category=d.get("category", "news"),
                sentiment=d.get("sentiment", "neutral"),
                published_at=ensure_utc(d["published_at"]),
                url=str(d.get("url") or ""),
            )
        )

    return WireFeedResponse(
        total_items=len(items),
        last_synced_at=last_synced,
        items=items,
    )


@router.post("/sync", response_model=WireSyncResponse, operation_id="syncWireFeed")
async def sync_wire_feed(request: Request) -> WireSyncResponse:
    mongo = getattr(request.app.state, "mongo", None)
    if mongo is None:
        raise HTTPException(status_code=503, detail="Database unavailable")
    return await _wire_sync_flight.do("wire-sync", lambda: _run_wire_sync(mongo))


@router.get(
    "/alerts/config",
    response_model=WireAlertConfigDTO,
    operation_id="getWireAlertConfig",
)
async def get_wire_alert_config(request: Request) -> WireAlertConfigDTO:
    mongo = getattr(request.app.state, "mongo", None)
    if mongo is None:
        raise HTTPException(status_code=503, detail="Database unavailable")
    return await _load_alert_config(mongo)


@router.put(
    "/alerts/config",
    response_model=WireAlertConfigDTO,
    operation_id="updateWireAlertConfig",
)
async def update_wire_alert_config(
    request: Request,
    body: WireAlertConfigUpdateRequest,
) -> WireAlertConfigDTO:
    mongo = getattr(request.app.state, "mongo", None)
    if mongo is None:
        raise HTTPException(status_code=503, detail="Database unavailable")

    now = utc_now()
    payload = {
        "feishu_webhook": body.feishu_webhook.strip(),
        "telegram_bot_token": body.telegram_bot_token.strip(),
        "telegram_chat_id": body.telegram_chat_id.strip(),
        "rule_sec_8k_and_insider": body.rule_sec_8k_and_insider,
        "rule_sec_8k_watchlist_only": body.rule_sec_8k_watchlist_only,
        "rule_daily_close_digest": body.rule_daily_close_digest,
        "rule_premarket_mover_digest": body.rule_premarket_mover_digest,
        "watchlist_symbols": sorted(
            {s.strip().upper() for s in body.watchlist_symbols if s.strip()}
        ),
        "updated_at": now,
    }
    await mongo.db["wire_alert_config"].update_one(
        {"_id": "default"},
        {"$set": payload},
        upsert=True,
    )
    return WireAlertConfigDTO(**payload)


@router.post(
    "/alerts/test",
    response_model=WireAlertTestResponse,
    operation_id="testWireAlert",
)
async def test_wire_alert(request: Request) -> WireAlertTestResponse:
    mongo = getattr(request.app.state, "mongo", None)
    if mongo is None:
        raise HTTPException(status_code=503, detail="Database unavailable")

    cfg = await _load_alert_config(mongo)
    results = await _dispatch_webhooks(
        mongo,
        cfg,
        rule="manual_test",
        title="【Carlin Dash 测试告警】",
        message="实时快讯与个人阈值推送通道连通正常。",
    )
    if not results:
        raise HTTPException(
            status_code=400,
            detail="请先配置并保存飞书 Webhook 或 Telegram Bot 信息",
        )
    return WireAlertTestResponse(
        results=[
            WireAlertTestResultDTO(channel=r.channel, ok=r.ok, detail=r.detail)
            for r in results
        ]
    )


@router.post(
    "/alerts/digest",
    response_model=WireAlertTestResponse,
    operation_id="triggerWireDigest",
)
async def trigger_wire_digest(
    request: Request,
    kind: Literal["close", "premarket"] = Query(default="close"),
) -> WireAlertTestResponse:
    mongo = getattr(request.app.state, "mongo", None)
    if mongo is None:
        raise HTTPException(status_code=503, detail="Database unavailable")

    cfg = await _load_alert_config(mongo)
    target_syms = cfg.watchlist_symbols or list(CORE_LEADER_SYMBOLS[:8])

    snaps = [
        s
        async for s in mongo.db["market_snapshots"].find(
            {"symbol": {"$in": target_syms}},
            {"symbol": 1, "price": 1, "change_pct": 1, "levels": 1},
        )
    ]
    snap_lines: list[str] = []
    for s in snaps[:8]:
        sym = str(s.get("symbol") or "")
        chg = s.get("change_pct")
        price = s.get("price")
        if isinstance(price, (int, float)) and isinstance(chg, (int, float)):
            snap_lines.append(f"• {sym}: ${price:.2f} ({chg:+.2f}%)")

    wire_cur = (
        mongo.db["wire_items"]
        .find({"symbols": {"$in": target_syms}, "source": {"$in": ["bubbleseek", "sec_8k"]}})
        .sort("published_at", -1)
        .limit(5)
    )
    wire_lines = [f"• {str(w.get('text') or '').splitlines()[0][:60]}" async for w in wire_cur]

    title = "【Carlin Dash 收盘自选汇总】" if kind == "close" else "【Carlin Dash 盘前异动早报】"
    sections: list[str] = []
    if snap_lines:
        sections.append("自选标的快照：\n" + "\n".join(snap_lines))
    if wire_lines:
        sections.append("近期相关快讯与 8-K：\n" + "\n".join(wire_lines))
    body_text = "\n\n".join(sections) if sections else "暂无自选股变动与快讯。"

    results = await _dispatch_webhooks(
        mongo,
        cfg,
        rule=f"{kind}_digest",
        title=title,
        message=body_text,
    )
    if not results:
        raise HTTPException(
            status_code=400,
            detail="请先配置并保存飞书 Webhook 或 Telegram Bot 信息",
        )
    return WireAlertTestResponse(
        results=[
            WireAlertTestResultDTO(channel=r.channel, ok=r.ok, detail=r.detail)
            for r in results
        ]
    )


@router.get(
    "/alerts/logs",
    response_model=WireAlertLogsResponse,
    operation_id="getWireAlertLogs",
)
async def get_wire_alert_logs(request: Request) -> WireAlertLogsResponse:
    mongo = getattr(request.app.state, "mongo", None)
    if mongo is None:
        raise HTTPException(status_code=503, detail="Database unavailable")

    cursor = mongo.db["wire_alert_logs"].find({}).sort("created_at", -1).limit(50)
    items = [
        WireAlertLogDTO(
            channel=str(d.get("channel") or ""),
            rule=str(d.get("rule") or ""),
            title=str(d.get("title") or ""),
            message=str(d.get("message") or ""),
            ok=bool(d.get("ok")),
            detail=str(d.get("detail") or ""),
            created_at=ensure_utc(d["created_at"]),
        )
        async for d in cursor
    ]
    return WireAlertLogsResponse(items=items)
