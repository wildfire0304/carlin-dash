import asyncio
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict
from datetime import UTC, datetime
from typing import Any, Literal

import structlog
import yfinance as yf
from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel
from pymongo import UpdateOne

from carlin_dash.adapters.providers.congress_trades import CongressTradesProvider
from carlin_dash.adapters.providers.sec_form4 import SecForm4Provider
from carlin_dash.application.singleflight import Singleflight
from carlin_dash.core.time import utc_now
from carlin_dash.domain.insider import InsiderTradeRecord, SignalTag, classify_insider_signals
from carlin_dash.interfaces.http.v1.screener import CORE_LEADER_SYMBOLS

logger = structlog.get_logger(__name__)
router = APIRouter(prefix="/chips", tags=["chips"])
_insider_sync_flight = Singleflight()
_ownership_sync_flight = Singleflight()
_ownership_bg_tasks: set[asyncio.Task[Any]] = set()
_sec_provider = SecForm4Provider()
_congress_provider = CongressTradesProvider()


class InsiderTradeDTO(BaseModel):
    external_id: str
    symbol: str
    name: str | None = None
    sector_cn: str | None = None
    source_type: Literal["form4", "congress"] = "form4"
    filing_date: str
    transaction_date: str
    insider_name: str
    insider_title: str
    transaction_code: Literal["P", "S"]
    shares: float
    price: float
    value_usd: float
    amount_label: str | None = None
    fill_count: int = 1
    signal_tags: list[SignalTag]
    sec_url: str


class InsiderListResponse(BaseModel):
    total_trades: int
    buy_count: int
    sell_count: int
    congress_count: int
    cluster_buy_count: int
    cluster_sell_count: int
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
    limit: int = Query(default=300, ge=1, le=5000),
) -> InsiderListResponse:
    mongo = getattr(request.app.state, "mongo", None)
    if mongo is None:
        raise HTTPException(status_code=503, detail="Database unavailable")

    query: dict[str, Any] = {"source_type": {"$in": ["form4", "congress"]}}
    if symbol:
        query["symbol"] = symbol.strip().upper()

    cursor = (
        mongo.db["insider_trades"]
        .find(query)
        .sort([("transaction_date", -1), ("value_usd", -1)])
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

    # Merge split Form 4 fills on (symbol, transaction_date, insider_name, transaction_code);
    # keep Congress (STOCK Act) rows as-is.
    grouped: dict[tuple[str, str, str, str, str], dict[str, Any]] = {}
    last_synced: datetime | None = None

    for d in docs:
        src: Literal["form4", "congress"] = (
            "congress" if d.get("source_type") == "congress" else "form4"
        )
        code: Literal["P", "S"] = "P" if d.get("transaction_code") == "P" else "S"
        sym = str(d["symbol"])
        tx_date = str(d.get("transaction_date") or "")
        insider_name = str(d.get("insider_name") or "")
        key = (
            (src, sym, tx_date, insider_name.strip().upper(), code)
            if src == "form4"
            else (src, str(d["external_id"]), "", "", "")
        )

        updated = d.get("updated_at")
        if isinstance(updated, datetime) and (last_synced is None or updated > last_synced):
            last_synced = updated

        norm_tags: set[SignalTag] = set()
        for raw_tag in d.get("signal_tags") or []:
            if raw_tag == "cluster":
                norm_tags.add("cluster_buy" if code == "P" else "cluster_sell")
            elif raw_tag in ("cluster_buy", "cluster_sell", "exec_buy", "large_buy"):
                norm_tags.add(raw_tag)

        shares = float(d.get("shares") or 0.0)
        value_usd = float(d.get("value_usd") or 0.0)

        if key not in grouped:
            grouped[key] = {
                "external_id": (
                    f"{sym}:{tx_date}:{insider_name.strip().upper()}:{code}"
                    if src == "form4"
                    else str(d["external_id"])
                ),
                "symbol": sym,
                "source_type": src,
                "filing_date": str(d.get("filing_date") or ""),
                "transaction_date": tx_date,
                "insider_name": insider_name,
                "insider_title": str(d.get("insider_title") or ""),
                "code": code,
                "shares": shares,
                "value_usd": value_usd,
                "amount_label": d.get("amount_label"),
                "fill_count": 1,
                "tags": norm_tags,
                "sec_url": str(d.get("sec_url") or ""),
            }
        else:
            g = grouped[key]
            g["shares"] += shares
            g["value_usd"] += value_usd
            g["fill_count"] += 1
            g["tags"].update(norm_tags)

    tag_order: list[SignalTag] = ["cluster_buy", "exec_buy", "large_buy", "cluster_sell"]
    merged_items: list[InsiderTradeDTO] = []
    buy_count = 0
    sell_count = 0
    congress_count = 0
    cluster_buy_count = 0
    cluster_sell_count = 0
    exec_buy_count = 0
    large_buy_count = 0

    for g in grouped.values():
        code_val: Literal["P", "S"] = g["code"]
        src_val: Literal["form4", "congress"] = g["source_type"]
        tags = [t for t in tag_order if t in g["tags"]]
        total_shares = round(float(g["shares"]), 2)
        total_val = round(float(g["value_usd"]), 2)
        avg_price = (
            round(total_val / total_shares, 2) if total_shares > 0 and total_val > 0 else 0.0
        )

        if src_val == "congress":
            congress_count += 1
        if code_val == "P":
            buy_count += 1
        else:
            sell_count += 1
        if "cluster_buy" in tags:
            cluster_buy_count += 1
        if "cluster_sell" in tags:
            cluster_sell_count += 1
        if "exec_buy" in tags:
            exec_buy_count += 1
        if "large_buy" in tags:
            large_buy_count += 1

        sym = str(g["symbol"])
        m_name, m_sec = meta_map.get(sym, (None, None))
        merged_items.append(
            InsiderTradeDTO(
                external_id=str(g["external_id"]),
                symbol=sym,
                name=m_name,
                sector_cn=m_sec,
                source_type=src_val,
                filing_date=str(g["filing_date"]),
                transaction_date=str(g["transaction_date"]),
                insider_name=str(g["insider_name"]),
                insider_title=str(g["insider_title"]),
                transaction_code=code_val,
                shares=total_shares,
                price=avg_price,
                value_usd=total_val,
                amount_label=g.get("amount_label"),
                fill_count=int(g["fill_count"]),
                signal_tags=tags,
                sec_url=str(g["sec_url"]),
            )
        )

    merged_items.sort(key=lambda x: (x.transaction_date, x.value_usd), reverse=True)
    return InsiderListResponse(
        total_trades=len(merged_items),
        buy_count=buy_count,
        sell_count=sell_count,
        congress_count=congress_count,
        cluster_buy_count=cluster_buy_count,
        cluster_sell_count=cluster_sell_count,
        exec_buy_count=exec_buy_count,
        large_buy_count=large_buy_count,
        last_synced_at=last_synced,
        items=merged_items[:limit],
    )


async def run_insider_sync(
    mongo: Any,
    target_syms: list[str] | None = None,
    lookback_days: int = 60,
) -> InsiderSyncResponse:
    syms = target_syms if target_syms else list(CORE_LEADER_SYMBOLS)

    async def _do_sync() -> InsiderSyncResponse:
        records: list[InsiderTradeRecord] = await _sec_provider.fetch_recent_trades(
            syms, lookback_days=lookback_days, max_filings_per_symbol=5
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

        allowed_set = (
            set(syms)
            if target_syms
            else {
                str(d["symbol"])
                async for d in mongo.db["market_snapshots"].find(
                    {"category": "equity"}, {"symbol": 1}
                )
            }
        )
        congress_recs = await _congress_provider.fetch_recent(allowed_symbols=allowed_set)
        c_ops = [
            UpdateOne(
                {"source_type": "congress", "external_id": cr.external_id},
                {
                    "$set": {
                        **asdict(cr),
                        "source_type": "congress",
                        "shares": 0.0,
                        "price": 0.0,
                        "signal_tags": [],
                        "updated_at": now,
                    }
                },
                upsert=True,
            )
            for cr in congress_recs
        ]
        if c_ops:
            cres = await mongo.db["insider_trades"].bulk_write(c_ops, ordered=False)
            upserted += int(cres.upserted_count + cres.modified_count)

        logger.info(
            "chips.insider_synced",
            symbols=len(syms),
            fetched=len(records) + len(congress_recs),
            upserted=upserted,
        )
        return InsiderSyncResponse(
            synced_symbols=len(syms),
            fetched_trades=len(records) + len(congress_recs),
            upserted_trades=upserted,
            synced_at=now,
        )

    return await _insider_sync_flight.do(f"insider_sync:{','.join(sorted(syms))}", _do_sync)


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
        [s.strip().upper() for s in symbols.split(",") if s.strip()] if symbols.strip() else None
    )
    return await run_insider_sync(mongo, target_syms=target_syms, lookback_days=lookback_days)


class ShortInterestItemDTO(BaseModel):
    symbol: str
    name: str | None = None
    sector_cn: str | None = None
    short_pct_float: float | None = None
    shares_short: float | None = None
    shares_short_prior: float | None = None
    short_delta_pct: float | None = None
    short_delta_pp: float | None = None
    short_ratio: float | None = None
    short_date: str | None = None


class ShortInterestListResponse(BaseModel):
    total_count: int
    last_synced_at: datetime | None = None
    items: list[ShortInterestItemDTO]


class TopHolderDTO(BaseModel):
    holder: str
    pct_held: float | None = None
    shares: float | None = None


class OwnershipItemDTO(BaseModel):
    symbol: str
    name: str | None = None
    sector_cn: str | None = None
    inst_own_pct: float | None = None
    prev_inst_own_pct: float | None = None
    inst_delta_pct: float | None = None
    insider_own_pct: float | None = None
    top3_pct: float | None = None
    top_holders: list[TopHolderDTO]
    period_date: str | None = None


class OwnershipListResponse(BaseModel):
    total_count: int
    comparable_count: int
    last_synced_at: datetime | None = None
    items: list[OwnershipItemDTO]


class OwnershipSyncResponse(BaseModel):
    synced_symbols: int
    updated_count: int
    synced_at: datetime
    background: bool = False


def _pct_norm(val: Any) -> float | None:
    if val is None:
        return None
    try:
        num = float(val)
    except (TypeError, ValueError):
        return None
    if num <= 1.5:
        num *= 100.0
    return round(num, 2)


def _fetch_chips_single(symbol: str) -> tuple[str, dict[str, Any]]:
    result: dict[str, Any] = {}
    try:
        t = yf.Ticker(symbol)
        info = t.info or {}

        shares_short = info.get("sharesShort")
        shares_prior = info.get("sharesShortPriorMonth")
        short_pct = _pct_norm(info.get("shortPercentOfFloat"))
        if short_pct is None and shares_short and info.get("floatShares"):
            short_pct = round(float(shares_short) / float(info["floatShares"]) * 100.0, 2)

        short_delta_pct: float | None = None
        if shares_short and shares_prior and float(shares_prior) > 0:
            short_delta_pct = round(
                (float(shares_short) - float(shares_prior)) / float(shares_prior) * 100.0, 2
            )

        raw_short_dt = info.get("dateShortInterest")
        short_date: str | None = None
        if isinstance(raw_short_dt, (int, float)) and raw_short_dt > 0:
            short_date = datetime.fromtimestamp(float(raw_short_dt), tz=UTC).strftime(
                "%Y-%m-%d"
            )

        inst_own_pct = _pct_norm(info.get("heldPercentInstitutions"))
        insider_own_pct = _pct_norm(info.get("heldPercentInsiders"))
        shares_out = info.get("sharesOutstanding")

        top_holders: list[dict[str, Any]] = []
        top3_sum = 0.0
        has_top3 = False
        try:
            ih = t.institutional_holders
            if ih is not None and not ih.empty:
                for _idx, row in ih.head(5).iterrows():
                    holder_name = str(row.get("Holder") or "").strip()
                    pct_raw = row.get("pctHeld") if "pctHeld" in row else row.get("% Out")
                    shares_val = row.get("Shares")
                    # Prefer Shares / sharesOutstanding to avoid Yahoo split-denominator bugs
                    if (
                        shares_out
                        and float(shares_out) > 0
                        and shares_val
                        and float(shares_val) > 0
                    ):
                        pct_val: float | None = round(
                            float(shares_val) / float(shares_out) * 100.0, 2
                        )
                    else:
                        pct_val = _pct_norm(pct_raw)
                    if holder_name:
                        top_holders.append(
                            {
                                "holder": holder_name,
                                "pct_held": pct_val,
                                "shares": float(shares_val) if shares_val is not None else None,
                            }
                        )
                        if len(top_holders) <= 3 and pct_val is not None:
                            top3_sum += pct_val
                            has_top3 = True
        except Exception:
            pass

        result = {
            "short_pct_float": short_pct,
            "shares_short": float(shares_short) if shares_short is not None else None,
            "shares_short_prior": float(shares_prior) if shares_prior is not None else None,
            "short_delta_pct": short_delta_pct,
            "short_ratio": round(float(info["shortRatio"]), 2)
            if info.get("shortRatio") is not None
            else None,
            "short_date": short_date,
            "inst_own_pct": inst_own_pct,
            "insider_own_pct": insider_own_pct,
            "top3_pct": round(top3_sum, 2) if has_top3 else None,
            "top_holders": top_holders,
        }
    except Exception as exc:
        logger.warning("chips.ownership_fetch_failed", symbol=symbol, error=str(exc))
    return symbol, result


def _fetch_chips_batch_sync(symbols: list[str]) -> dict[str, dict[str, Any]]:
    out: dict[str, dict[str, Any]] = {}
    with ThreadPoolExecutor(max_workers=8) as pool:
        for sym, payload in pool.map(_fetch_chips_single, symbols):
            if payload:
                out[sym] = payload
    return out


@router.get(
    "/shorts",
    response_model=ShortInterestListResponse,
    operation_id="getShortInterest",
)
async def get_short_interest(request: Request) -> ShortInterestListResponse:
    mongo = getattr(request.app.state, "mongo", None)
    if mongo is None:
        raise HTTPException(status_code=503, detail="Database unavailable")

    cursor = mongo.db["market_snapshots"].find(
        {"chips.short_pct_float": {"$ne": None}},
        {"symbol": 1, "name": 1, "sector_cn": 1, "chips": 1},
    )
    items: list[ShortInterestItemDTO] = []
    last_synced: datetime | None = None
    async for d in cursor:
        c = d.get("chips") or {}
        synced_at = c.get("synced_at")
        if isinstance(synced_at, datetime) and (last_synced is None or synced_at > last_synced):
            last_synced = synced_at
        short_pct = c.get("short_pct_float")
        shares_s = c.get("shares_short")
        shares_p = c.get("shares_short_prior")
        short_delta_pp: float | None = None
        if short_pct is not None and shares_s and shares_p and float(shares_s) > 0:
            prev_pct = float(short_pct) * (float(shares_p) / float(shares_s))
            short_delta_pp = round(float(short_pct) - prev_pct, 2)

        items.append(
            ShortInterestItemDTO(
                symbol=str(d["symbol"]),
                name=d.get("name"),
                sector_cn=d.get("sector_cn"),
                short_pct_float=short_pct,
                shares_short=shares_s,
                shares_short_prior=shares_p,
                short_delta_pct=c.get("short_delta_pct"),
                short_delta_pp=short_delta_pp,
                short_ratio=c.get("short_ratio"),
                short_date=c.get("short_date"),
            )
        )
    items.sort(key=lambda x: x.short_pct_float or -1.0, reverse=True)
    return ShortInterestListResponse(
        total_count=len(items), last_synced_at=last_synced, items=items
    )


@router.get(
    "/ownership",
    response_model=OwnershipListResponse,
    operation_id="getInstitutionalOwnership",
)
async def get_institutional_ownership(request: Request) -> OwnershipListResponse:
    mongo = getattr(request.app.state, "mongo", None)
    if mongo is None:
        raise HTTPException(status_code=503, detail="Database unavailable")

    cursor = mongo.db["market_snapshots"].find(
        {"chips.inst_own_pct": {"$ne": None}},
        {"symbol": 1, "name": 1, "sector_cn": 1, "chips": 1},
    )
    docs = [d async for d in cursor]

    # Look up prior archived periods per symbol for QoQ delta
    syms = [str(d["symbol"]) for d in docs]
    prev_map: dict[str, float] = {}
    if syms:
        arch_cursor = (
            mongo.db["institutional_archive"]
            .find({"symbol": {"$in": syms}})
            .sort([("symbol", 1), ("period_date", -1)])
        )
        seen_periods: dict[str, list[float]] = {}
        async for a in arch_cursor:
            sym = str(a["symbol"])
            pct = a.get("inst_own_pct")
            if pct is not None:
                seen_periods.setdefault(sym, []).append(float(pct))
        for sym, vals in seen_periods.items():
            if len(vals) >= 2:
                prev_map[sym] = vals[1]

    items: list[OwnershipItemDTO] = []
    last_synced: datetime | None = None
    comparable = 0
    for d in docs:
        sym = str(d["symbol"])
        c = d.get("chips") or {}
        synced_at = c.get("synced_at")
        if isinstance(synced_at, datetime) and (last_synced is None or synced_at > last_synced):
            last_synced = synced_at

        inst_pct = c.get("inst_own_pct")
        prev_pct = prev_map.get(sym)
        delta_pct: float | None = None
        if inst_pct is not None and prev_pct is not None:
            delta_pct = round(float(inst_pct) - prev_pct, 2)
            comparable += 1

        holders = [
            TopHolderDTO(
                holder=str(h.get("holder") or ""),
                pct_held=h.get("pct_held"),
                shares=h.get("shares"),
            )
            for h in (c.get("top_holders") or [])
        ]
        items.append(
            OwnershipItemDTO(
                symbol=sym,
                name=d.get("name"),
                sector_cn=d.get("sector_cn"),
                inst_own_pct=inst_pct,
                prev_inst_own_pct=prev_pct,
                inst_delta_pct=delta_pct,
                insider_own_pct=c.get("insider_own_pct"),
                top3_pct=c.get("top3_pct"),
                top_holders=holders,
                period_date=c.get("period_date"),
            )
        )

    items.sort(key=lambda x: x.inst_own_pct or -1.0, reverse=True)
    return OwnershipListResponse(
        total_count=len(items),
        comparable_count=comparable,
        last_synced_at=last_synced,
        items=items,
    )


async def run_ownership_sync(
    mongo: Any,
    target_syms: list[str] | None = None,
) -> OwnershipSyncResponse:
    if target_syms:
        syms = target_syms
    else:
        cursor = mongo.db["market_snapshots"].find({"category": "equity"}, {"symbol": 1})
        pool = [str(d["symbol"]) async for d in cursor]
        syms = pool if pool else list(CORE_LEADER_SYMBOLS)

    async def _do_sync() -> OwnershipSyncResponse:
        batch = await asyncio.to_thread(_fetch_chips_batch_sync, syms)
        now = utc_now()
        period_date = now.strftime("%Y-%m-%d")

        # Archive only when the 13F institution ratio actually changes, so the daily
        # short-interest refresh does not append identical archive rows every day.
        latest_arch: dict[str, float] = {}
        if batch:
            arch_cursor = (
                mongo.db["institutional_archive"]
                .find(
                    {"symbol": {"$in": list(batch.keys())}, "inst_own_pct": {"$ne": None}},
                    {"symbol": 1, "inst_own_pct": 1},
                )
                .sort([("symbol", 1), ("period_date", -1)])
            )
            async for a in arch_cursor:
                sym_a = str(a["symbol"])
                if sym_a not in latest_arch:
                    latest_arch[sym_a] = float(a["inst_own_pct"])

        snap_ops: list[UpdateOne] = []
        arch_ops: list[UpdateOne] = []
        for sym, payload in batch.items():
            chips_doc = {**payload, "period_date": period_date, "synced_at": now}
            snap_ops.append(
                UpdateOne({"symbol": sym}, {"$set": {"chips": chips_doc}}, upsert=False)
            )
            new_pct = payload.get("inst_own_pct")
            if new_pct is not None:
                prev_pct = latest_arch.get(sym)
                if prev_pct is None or abs(prev_pct - float(new_pct)) >= 0.005:
                    arch_ops.append(
                        UpdateOne(
                            {"symbol": sym, "period_date": period_date},
                            {
                                "$set": {
                                    "symbol": sym,
                                    "period_date": period_date,
                                    "inst_own_pct": new_pct,
                                    "top3_pct": payload.get("top3_pct"),
                                    "updated_at": now,
                                }
                            },
                            upsert=True,
                        )
                    )

        updated = 0
        if snap_ops:
            res = await mongo.db["market_snapshots"].bulk_write(snap_ops, ordered=False)
            updated = int(res.modified_count)
        if arch_ops:
            await mongo.db["institutional_archive"].bulk_write(arch_ops, ordered=False)

        return OwnershipSyncResponse(
            synced_symbols=len(syms),
            updated_count=updated,
            synced_at=now,
        )

    return await _ownership_sync_flight.do(f"ownership_sync:{len(syms)}", _do_sync)


@router.post(
    "/ownership/sync",
    response_model=OwnershipSyncResponse,
    operation_id="syncChipsOwnership",
)
async def sync_chips_ownership(
    request: Request,
    symbols: str = Query(
        default="", description="Optional comma-separated symbols; defaults to core leaders"
    ),
    scope: Literal["core", "all"] = Query(
        default="core",
        description="core: sync core leaders synchronously; all: queue full-universe sync",
    ),
) -> OwnershipSyncResponse:
    mongo = getattr(request.app.state, "mongo", None)
    if mongo is None:
        raise HTTPException(status_code=503, detail="Database unavailable")

    if not symbols.strip() and scope == "all":
        async def _run_bg() -> None:
            try:
                await run_ownership_sync(mongo)
            except Exception as exc:
                logger.warning("chips.ownership_bg_sync_failed", error=str(exc))

        task = asyncio.create_task(_run_bg())
        _ownership_bg_tasks.add(task)
        task.add_done_callback(_ownership_bg_tasks.discard)
        return OwnershipSyncResponse(
            synced_symbols=0,
            updated_count=0,
            synced_at=utc_now(),
            background=True,
        )

    target_syms = (
        [s.strip().upper() for s in symbols.split(",") if s.strip()]
        if symbols.strip()
        else list(CORE_LEADER_SYMBOLS)
    )
    return await run_ownership_sync(mongo, target_syms=target_syms)


class StockChipsResponse(BaseModel):
    symbol: str
    short_interest: ShortInterestItemDTO | None = None
    ownership: OwnershipItemDTO | None = None
    insider_trades: list[InsiderTradeDTO]


@router.get(
    "/stock/{symbol}",
    response_model=StockChipsResponse,
    operation_id="getStockChips",
)
async def get_stock_chips(symbol: str, request: Request) -> StockChipsResponse:
    mongo = getattr(request.app.state, "mongo", None)
    if mongo is None:
        raise HTTPException(status_code=503, detail="Database unavailable")

    sym = symbol.strip().upper()
    insider_res = await get_insider_trades(request=request, symbol=sym, limit=60)

    snap = await mongo.db["market_snapshots"].find_one(
        {"symbol": sym}, {"symbol": 1, "name": 1, "sector_cn": 1, "chips": 1}
    )
    short_dto: ShortInterestItemDTO | None = None
    owner_dto: OwnershipItemDTO | None = None
    if snap and isinstance(snap.get("chips"), dict):
        c = snap["chips"]
        short_pct = c.get("short_pct_float")
        shares_s = c.get("shares_short")
        shares_p = c.get("shares_short_prior")
        short_delta_pp: float | None = None
        if short_pct is not None and shares_s and shares_p and float(shares_s) > 0:
            prev_pct = float(short_pct) * (float(shares_p) / float(shares_s))
            short_delta_pp = round(float(short_pct) - prev_pct, 2)

        if short_pct is not None or c.get("short_ratio") is not None:
            short_dto = ShortInterestItemDTO(
                symbol=sym,
                name=snap.get("name"),
                sector_cn=snap.get("sector_cn"),
                short_pct_float=short_pct,
                shares_short=shares_s,
                shares_short_prior=shares_p,
                short_delta_pct=c.get("short_delta_pct"),
                short_delta_pp=short_delta_pp,
                short_ratio=c.get("short_ratio"),
                short_date=c.get("short_date"),
            )

        if c.get("inst_own_pct") is not None or c.get("top_holders"):
            holders = [
                TopHolderDTO(
                    holder=str(h.get("holder") or ""),
                    pct_held=h.get("pct_held"),
                    shares=h.get("shares"),
                )
                for h in (c.get("top_holders") or [])
            ]
            owner_dto = OwnershipItemDTO(
                symbol=sym,
                name=snap.get("name"),
                sector_cn=snap.get("sector_cn"),
                inst_own_pct=c.get("inst_own_pct"),
                prev_inst_own_pct=None,
                inst_delta_pct=None,
                insider_own_pct=c.get("insider_own_pct"),
                top3_pct=c.get("top3_pct"),
                top_holders=holders,
                period_date=c.get("period_date"),
            )

    return StockChipsResponse(
        symbol=sym,
        short_interest=short_dto,
        ownership=owner_dto,
        insider_trades=insider_res.items,
    )
