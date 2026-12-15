"""Sector taxonomy keys shared by the sync pipeline, API layer and backfills.

Two taxonomies coexist on purpose:

* the curated 12 AI-theme sectors live in ``data/seed_sectors.json`` and own
  short keys such as ``ai_semiconductors``;
* everything else falls back to its GICS bucket, keyed as
  ``gics_information_technology`` so a curated key can never collide with a
  fallback one.

The frontend mirrors the ``gics_`` prefix when it splits the filter row in two.
"""

import re

GICS_PREFIX = "gics_"

# Bucket for symbols that have neither a curated sector nor a GICS sector.
UNCLASSIFIED_KEY = "unclassified"

_SLUG_RE = re.compile(r"[^a-z0-9]+")


def gics_sector_key(gics_sector: str | None) -> str | None:
    """Map a raw GICS sector name to a stable filter key.

    ``"Information Technology"`` -> ``"gics_information_technology"``
    """
    if not gics_sector:
        return None
    slug = _SLUG_RE.sub("_", gics_sector.strip().lower()).strip("_")
    return f"{GICS_PREFIX}{slug}" if slug else None
