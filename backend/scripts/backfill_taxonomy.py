"""Backfill sector / ai_chain taxonomy fields on existing market_snapshots.

The sync pipeline now writes these fields itself; this script exists so an
existing database can be aligned without paying for a full Yahoo re-fetch.

Run from ``backend/``::

    PYTHONPATH=src uv run python scripts/backfill_taxonomy.py [--dry-run]
"""

from __future__ import annotations

import argparse

from pymongo import MongoClient, UpdateOne

from carlin_dash.adapters.providers.seed_loader import load_ai_chain_config, load_seed_config
from carlin_dash.core.config import get_settings
from carlin_dash.domain.taxonomy import gics_sector_key


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true", help="report without writing")
    args = parser.parse_args()

    cfg = get_settings()
    seed = load_seed_config()
    ai_chain = load_ai_chain_config()

    symbol_to_sector = {sym: sec.key for sec in seed.sectors for sym in sec.symbols}
    symbol_to_ai: dict[str, tuple[str, str, str]] = {}
    for stage in ai_chain.stages:
        for sub in stage.subsectors:
            for sym in sub.symbols:
                symbol_to_ai.setdefault(sym, (stage.key, stage.name_cn, sub.name_cn))

    client = MongoClient(cfg.mongo_uri)
    try:
        db = client[cfg.mongo_db_name]
        coll = db["market_snapshots"]

        # ``symbols`` keeps curated keys that never made it into the seed file
        # (e.g. the legacy ``crypto_equity`` bucket). Use it as a last resort so a
        # backfill can never silently drop a label it did not invent.
        legacy_sector = {
            d["symbol"]: d["sector"]
            for d in db["symbols"].find({"sector": {"$ne": None}}, {"symbol": 1, "sector": 1})
        }

        ops: list[UpdateOne] = []
        sector_changed = ai_changed = 0

        for doc in coll.find(
            {"category": "equity"},
            {
                "symbol": 1,
                "sector": 1,
                "gics_sector": 1,
                "ai_chain_stage_key": 1,
                "ai_chain_stage_cn": 1,
                "ai_chain_subsector_cn": 1,
            },
        ):
            sym = doc["symbol"]
            existing = doc.get("sector")
            desired_sector = (
                symbol_to_sector.get(sym)
                or gics_sector_key(doc.get("gics_sector"))
                or legacy_sector.get(sym)
            )
            # Never null out a label we cannot replace.
            if desired_sector is None:
                desired_sector = existing
            desired_ai = symbol_to_ai.get(sym)
            fields: dict[str, str | None] = {}

            if existing != desired_sector:
                fields["sector"] = desired_sector
                sector_changed += 1
            ai_stage_cn, ai_sub_cn = doc.get("ai_chain_stage_cn"), doc.get("ai_chain_subsector_cn")
            if desired_ai:
                if doc.get("ai_chain_stage_key") != desired_ai[0]:
                    fields["ai_chain_stage_key"] = desired_ai[0]
                    ai_changed += 1
                if ai_stage_cn != desired_ai[1]:
                    fields["ai_chain_stage_cn"] = desired_ai[1]
                if ai_sub_cn != desired_ai[2]:
                    fields["ai_chain_subsector_cn"] = desired_ai[2]

            if fields:
                ops.append(UpdateOne({"symbol": sym}, {"$set": fields}))

        if ops and not args.dry_run:
            coll.bulk_write(ops, ordered=False)

        remaining = coll.count_documents({"category": "equity", "sector": None})
        total = coll.count_documents({"category": "equity"})
        print(f"equity docs          : {total}")
        print(f"sector  updated      : {sector_changed}")
        print(f"ai_chain updated     : {ai_changed}")
        print(f"sector still null    : {remaining}")
        print(f"dry-run              : {args.dry_run}")
    finally:
        client.close()


if __name__ == "__main__":
    main()
