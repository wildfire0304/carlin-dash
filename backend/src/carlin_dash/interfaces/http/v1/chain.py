import json
from functools import lru_cache
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from carlin_dash.application.services.live_quotes import apply_live_quotes

router = APIRouter(prefix="/chain", tags=["chain"])

_DATA_FILE = Path(__file__).resolve().parents[6] / "data" / "chain_clean.json"


class BenchmarkMetricDTO(BaseModel):
    value: str
    label_cn: str
    source: str
    source_date: str


class SupplyRelationItemDTO(BaseModel):
    symbol: str
    name_cn: str
    note: str
    price: float | None = None
    change_pct: float | None = None


class SupplyRelationsDTO(BaseModel):
    symbol: str
    suppliers: list[SupplyRelationItemDTO] = []
    customers: list[SupplyRelationItemDTO] = []
    partners: list[SupplyRelationItemDTO] = []
    competitors: list[SupplyRelationItemDTO] = []


class ChainMemberDTO(BaseModel):
    symbol: str
    name_cn: str
    name_en: str
    blurb_cn: str = ""
    price: float | None = None
    change_pct: float | None = None
    ret_1w_pct: float | None = None
    ret_1m_pct: float | None = None
    drawdown_52w_pct: float | None = None
    market_cap: float | None = None
    cap_share_pct: float | None = None
    gross_margin_pct: float | None = None
    sparkline_30d: list[float] = []
    has_relations: bool = False


class ChainSubsectorDTO(BaseModel):
    key: str
    name_cn: str
    tam: BenchmarkMetricDTO | None = None
    growth: BenchmarkMetricDTO | None = None
    margin: BenchmarkMetricDTO | None = None
    has_photonics_zoom: bool = False
    stock_count: int
    avg_change_pct: float | None = None
    total_market_cap: float | None = None
    members: list[ChainMemberDTO]


class ChainStageDTO(BaseModel):
    key: str
    name_cn: str
    name_en: str
    summary_cn: str
    has_photonics_zoom: bool = False
    stock_count: int
    avg_change_pct: float | None = None
    total_market_cap: float | None = None
    leader_symbol: str | None = None
    leader_name_cn: str | None = None
    leader_change_pct: float | None = None
    subsectors: list[ChainSubsectorDTO]


class PhotonicsSegmentDTO(BaseModel):
    key: str
    name_cn: str
    name_en: str
    summary_cn: str
    tam: BenchmarkMetricDTO | None = None
    growth: BenchmarkMetricDTO | None = None
    stock_count: int
    avg_change_pct: float | None = None
    total_market_cap: float | None = None
    members: list[ChainMemberDTO]


class TrackSubgroupDTO(BaseModel):
    key: str
    name_cn: str
    stock_count: int
    avg_change_pct: float | None = None
    total_market_cap: float | None = None
    members: list[ChainMemberDTO]


class ChainTrackDTO(BaseModel):
    key: str
    name_cn: str
    summary_cn: str
    has_photonics_zoom: bool = False
    stock_count: int
    avg_change_pct: float | None = None
    total_market_cap: float | None = None
    leader_symbol: str | None = None
    leader_name_cn: str | None = None
    leader_market_cap: float | None = None
    runner_up_symbol: str | None = None
    runner_up_name_cn: str | None = None
    runner_up_market_cap: float | None = None
    subtracks: list[TrackSubgroupDTO]


class ChainOverviewResponse(BaseModel):
    version: str
    ai_stages: list[ChainStageDTO]
    photonics_segments: list[PhotonicsSegmentDTO]
    tracks: list[ChainTrackDTO]
    supply_relations: dict[str, SupplyRelationsDTO]


@lru_cache(maxsize=4)
def _load_chain_clean_cached(mtime_ns: int) -> dict[str, Any]:
    _ = mtime_ns
    return dict(json.loads(_DATA_FILE.read_text(encoding="utf-8")))


def _load_chain_clean() -> dict[str, Any]:
    if not _DATA_FILE.exists():
        return {
            "version": "0.0.0",
            "ai_stages": [],
            "photonics_segments": [],
            "tracks": [],
            "supply_relations": {},
            "symbol_profiles": {},
        }
    return _load_chain_clean_cached(_DATA_FILE.stat().st_mtime_ns)


def _parse_metric(raw: dict[str, Any] | None) -> BenchmarkMetricDTO | None:
    if not raw or not isinstance(raw, dict):
        return None
    val = raw.get("value")
    if not val:
        return None
    return BenchmarkMetricDTO(
        value=str(val),
        label_cn=str(raw.get("label_cn") or ""),
        source=str(raw.get("source") or ""),
        source_date=str(raw.get("source_date") or ""),
    )


def _build_members(
    symbols: list[str],
    snaps: dict[str, dict[str, Any]],
    profiles: dict[str, dict[str, str]],
    margins: dict[str, float],
    relations_keys: set[str],
) -> tuple[list[ChainMemberDTO], float | None, float | None]:
    raw_members: list[ChainMemberDTO] = []
    seen: set[str] = set()
    for sym in symbols:
        if sym in seen:
            continue
        seen.add(sym)
        doc = snaps.get(sym)
        prof = profiles.get(sym, {})
        quote = (doc or {}).get("quote") or {}
        rets = (doc or {}).get("returns") or {}
        levels = (doc or {}).get("levels") or {}
        price = float(quote["price"]) if quote.get("price") is not None else None
        chg = float(quote["change_pct"]) if quote.get("change_pct") is not None else None
        mcap = float(doc["market_cap"]) if doc and doc.get("market_cap") is not None else None
        gm = margins.get(sym)
        raw_members.append(
            ChainMemberDTO(
                symbol=sym,
                name_cn=prof.get("name_cn") or (doc.get("name_cn") if doc else None) or sym,
                name_en=prof.get("name_en") or (doc.get("name") if doc else None) or sym,
                blurb_cn=prof.get("blurb_cn", ""),
                price=price,
                change_pct=chg,
                ret_1w_pct=float(rets["w1"]) if rets.get("w1") is not None else None,
                ret_1m_pct=float(rets["m1"]) if rets.get("m1") is not None else None,
                drawdown_52w_pct=(
                    float(levels["drawdown_52w_pct"])
                    if levels.get("drawdown_52w_pct") is not None
                    else None
                ),
                market_cap=mcap,
                gross_margin_pct=gm,
                sparkline_30d=list((doc or {}).get("sparkline_30d") or []),
                has_relations=sym in relations_keys,
            )
        )

    raw_members.sort(key=lambda m: (m.market_cap is not None, m.market_cap or 0.0), reverse=True)
    total_cap = sum(m.market_cap for m in raw_members if m.market_cap and m.market_cap > 0)
    if total_cap > 0:
        for m in raw_members:
            if m.market_cap and m.market_cap > 0:
                m.cap_share_pct = round(m.market_cap / total_cap * 100.0, 1)

    chgs = [m.change_pct for m in raw_members if m.change_pct is not None]
    avg_chg = round(sum(chgs) / len(chgs), 2) if chgs else None
    return raw_members, avg_chg, (total_cap if total_cap > 0 else None)


async def _load_margins(db: Any, symbols: set[str]) -> dict[str, float]:
    margins: dict[str, float] = {}
    if not symbols:
        return margins
    cursor = db["stock_financials"].find(
        {"symbol": {"$in": list(symbols)}},
        {"symbol": 1, "ratios.gross_margin": 1, "gross_margin": 1},
    )
    async for doc in cursor:
        sym = doc.get("symbol")
        if not isinstance(sym, str):
            continue
        ratios = doc.get("ratios") or {}
        gm = ratios.get("gross_margin") if isinstance(ratios, dict) else None
        if gm is None:
            gm = doc.get("gross_margin")
        if isinstance(gm, (int, float)):
            val = float(gm)
            margins[sym] = round(val * 100.0, 1) if abs(val) <= 1.0 else round(val, 1)
    return margins


def _enrich_relations(
    raw_relations: dict[str, Any],
    snaps: dict[str, dict[str, Any]],
) -> dict[str, SupplyRelationsDTO]:
    out: dict[str, SupplyRelationsDTO] = {}
    for sym, rels in raw_relations.items():
        if not isinstance(rels, dict):
            continue
        dto_kwargs: dict[str, list[SupplyRelationItemDTO]] = {}
        for kind in ("suppliers", "customers", "partners", "competitors"):
            items: list[SupplyRelationItemDTO] = []
            for it in rels.get(kind, []) or []:
                target = str(it.get("symbol") or "").upper()
                if not target:
                    continue
                doc = snaps.get(target)
                quote = (doc or {}).get("quote") or {}
                items.append(
                    SupplyRelationItemDTO(
                        symbol=target,
                        name_cn=str(it.get("name_cn") or target),
                        note=str(it.get("note") or ""),
                        price=float(quote["price"]) if quote.get("price") is not None else None,
                        change_pct=(
                            float(quote["change_pct"])
                            if quote.get("change_pct") is not None
                            else None
                        ),
                    )
                )
            dto_kwargs[kind] = items
        out[sym] = SupplyRelationsDTO(symbol=sym, **dto_kwargs)
    return out


@router.get("/overview", response_model=ChainOverviewResponse, operation_id="getChainOverview")
async def get_chain_overview(request: Request) -> ChainOverviewResponse:
    mongo = getattr(request.app.state, "mongo", None)
    if mongo is None:
        raise HTTPException(status_code=503, detail="Database unavailable")

    raw = _load_chain_clean()
    profiles: dict[str, dict[str, str]] = raw.get("symbol_profiles") or {}
    raw_relations: dict[str, Any] = raw.get("supply_relations") or {}
    relations_keys = set(raw_relations.keys())

    all_syms: set[str] = set(relations_keys)
    for st in raw.get("ai_stages", []):
        for sub in st.get("subsectors", []):
            all_syms.update(sub.get("symbols", []))
    for seg in raw.get("photonics_segments", []):
        all_syms.update(seg.get("symbols", []))
    for tr in raw.get("tracks", []):
        for sub in tr.get("subtracks", []):
            all_syms.update(sub.get("symbols", []))
    for rels in raw_relations.values():
        if isinstance(rels, dict):
            for items in rels.values():
                for it in items or []:
                    if it.get("symbol"):
                        all_syms.add(str(it["symbol"]))

    snap_cursor = mongo.db["market_snapshots"].find(
        {"symbol": {"$in": list(all_syms)}},
        {
            "symbol": 1,
            "name": 1,
            "name_cn": 1,
            "quote": 1,
            "returns": 1,
            "levels": 1,
            "market_cap": 1,
            "sparkline_30d": 1,
        },
    )
    snaps: dict[str, dict[str, Any]] = {
        str(d["symbol"]): d async for d in snap_cursor if d.get("symbol")
    }
    await apply_live_quotes(list(snaps.values()))
    margins = await _load_margins(mongo.db, all_syms)

    # 1. AI 8-stage value chain
    ai_stages: list[ChainStageDTO] = []
    for st in raw.get("ai_stages", []):
        sub_dtos: list[ChainSubsectorDTO] = []
        stage_syms: list[str] = []
        for sub in st.get("subsectors", []):
            syms = list(sub.get("symbols", []))
            stage_syms.extend(syms)
            members, avg_chg, total_cap = _build_members(
                syms, snaps, profiles, margins, relations_keys
            )
            sub_dtos.append(
                ChainSubsectorDTO(
                    key=str(sub["key"]),
                    name_cn=str(sub["name_cn"]),
                    tam=_parse_metric(sub.get("tam")),
                    growth=_parse_metric(sub.get("growth")),
                    margin=_parse_metric(sub.get("margin")),
                    has_photonics_zoom=bool(sub.get("has_photonics_zoom", False)),
                    stock_count=len(members),
                    avg_change_pct=avg_chg,
                    total_market_cap=total_cap,
                    members=members,
                )
            )
        stage_members, st_avg, st_cap = _build_members(
            stage_syms, snaps, profiles, margins, relations_keys
        )
        leader = stage_members[0] if stage_members else None
        ai_stages.append(
            ChainStageDTO(
                key=str(st["key"]),
                name_cn=str(st["name_cn"]),
                name_en=str(st.get("name_en", "")),
                summary_cn=str(st.get("summary_cn", "")),
                has_photonics_zoom=bool(st.get("has_photonics_zoom", False)),
                stock_count=len(stage_members),
                avg_change_pct=st_avg,
                total_market_cap=st_cap,
                leader_symbol=leader.symbol if leader else None,
                leader_name_cn=leader.name_cn if leader else None,
                leader_change_pct=leader.change_pct if leader else None,
                subsectors=sub_dtos,
            )
        )

    # 2. Photonics 8-segment deep dive
    photonics_segments: list[PhotonicsSegmentDTO] = []
    for seg in raw.get("photonics_segments", []):
        members, avg_chg, total_cap = _build_members(
            list(seg.get("symbols", [])), snaps, profiles, margins, relations_keys
        )
        photonics_segments.append(
            PhotonicsSegmentDTO(
                key=str(seg["key"]),
                name_cn=str(seg["name_cn"]),
                name_en=str(seg.get("name_en", "")),
                summary_cn=str(seg.get("summary_cn", "")),
                tam=_parse_metric(seg.get("tam")),
                growth=_parse_metric(seg.get("growth")),
                stock_count=len(members),
                avg_change_pct=avg_chg,
                total_market_cap=total_cap,
                members=members,
            )
        )

    # 3. 14 formal tracks with dynamic market-cap leaders
    tracks: list[ChainTrackDTO] = []
    for tr in raw.get("tracks", []):
        subtrack_dtos: list[TrackSubgroupDTO] = []
        track_syms: list[str] = []
        for sub in tr.get("subtracks", []):
            syms = list(sub.get("symbols", []))
            track_syms.extend(syms)
            members, avg_chg, total_cap = _build_members(
                syms, snaps, profiles, margins, relations_keys
            )
            subtrack_dtos.append(
                TrackSubgroupDTO(
                    key=str(sub["key"]),
                    name_cn=str(sub["name_cn"]),
                    stock_count=len(members),
                    avg_change_pct=avg_chg,
                    total_market_cap=total_cap,
                    members=members,
                )
            )
        tr_members, tr_avg, tr_cap = _build_members(
            track_syms, snaps, profiles, margins, relations_keys
        )
        leader = tr_members[0] if len(tr_members) >= 1 else None
        runner = tr_members[1] if len(tr_members) >= 2 else None
        tracks.append(
            ChainTrackDTO(
                key=str(tr["key"]),
                name_cn=str(tr["name_cn"]),
                summary_cn=str(tr.get("summary_cn", "")),
                has_photonics_zoom=bool(tr.get("has_photonics_zoom", False)),
                stock_count=len(tr_members),
                avg_change_pct=tr_avg,
                total_market_cap=tr_cap,
                leader_symbol=leader.symbol if leader else None,
                leader_name_cn=leader.name_cn if leader else None,
                leader_market_cap=leader.market_cap if leader else None,
                runner_up_symbol=runner.symbol if runner else None,
                runner_up_name_cn=runner.name_cn if runner else None,
                runner_up_market_cap=runner.market_cap if runner else None,
                subtracks=subtrack_dtos,
            )
        )

    enriched_relations = _enrich_relations(raw_relations, snaps)
    return ChainOverviewResponse(
        version=str(raw.get("version", "1.0.0")),
        ai_stages=ai_stages,
        photonics_segments=photonics_segments,
        tracks=tracks,
        supply_relations=enriched_relations,
    )


@router.get(
    "/relations/{symbol}",
    response_model=SupplyRelationsDTO,
    operation_id="getSymbolSupplyRelations",
)
async def get_symbol_supply_relations(symbol: str, request: Request) -> SupplyRelationsDTO:
    sym = symbol.strip().upper()
    raw = _load_chain_clean()
    raw_rels = (raw.get("supply_relations") or {}).get(sym)
    if not raw_rels:
        return SupplyRelationsDTO(symbol=sym)

    target_syms: set[str] = set()
    for items in raw_rels.values():
        for it in items or []:
            if it.get("symbol"):
                target_syms.add(str(it["symbol"]).upper())

    snaps: dict[str, dict[str, Any]] = {}
    mongo = getattr(request.app.state, "mongo", None)
    if mongo is not None and target_syms:
        cursor = mongo.db["market_snapshots"].find(
            {"symbol": {"$in": list(target_syms)}},
            {"symbol": 1, "quote": 1},
        )
        snaps = {str(d["symbol"]): d async for d in cursor if d.get("symbol")}
        await apply_live_quotes(list(snaps.values()))

    enriched = _enrich_relations({sym: raw_rels}, snaps)
    return enriched.get(sym, SupplyRelationsDTO(symbol=sym))
