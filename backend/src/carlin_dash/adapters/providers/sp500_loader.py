import csv
import io
import json
from pathlib import Path

import httpx
import structlog
from pydantic import BaseModel

logger = structlog.get_logger(__name__)

SP500_CSV_URL = (
    "https://raw.githubusercontent.com/datasets/s-and-p-500-companies/main/data/constituents.csv"
)

GICS_CN_MAP: dict[str, str] = {
    "Information Technology": "信息技术",
    "Communication Services": "通信服务",
    "Consumer Discretionary": "可选消费",
    "Consumer Staples": "必选消费",
    "Health Care": "医疗健康",
    "Financials": "金融",
    "Industrials": "工业",
    "Energy": "能源",
    "Utilities": "公用事业",
    "Real Estate": "房地产",
    "Materials": "原材料",
}


class Sp500Constituent(BaseModel):
    symbol: str
    name: str
    gics_sector: str
    gics_sector_cn: str
    gics_sub_industry: str


def _resolve_data_dir() -> Path:
    here = Path(__file__).resolve()
    for parent in here.parents:
        candidate = parent / "data"
        if candidate.exists():
            return candidate
    raise FileNotFoundError("Could not locate data/ directory")


def _normalize_yahoo_symbol(sym: str) -> str:
    # Yahoo Finance uses '-' instead of '.' for share classes (BRK.B -> BRK-B)
    return sym.strip().replace(".", "-")


async def load_sp500_constituents(force_refresh: bool = False) -> list[Sp500Constituent]:
    """Load ~500 S&P 500 constituents from local cache or GitHub public CSV."""
    cache_path = _resolve_data_dir() / "sp500_cache.json"

    if cache_path.exists() and not force_refresh:
        try:
            raw = json.loads(cache_path.read_text(encoding="utf-8"))
            if isinstance(raw, list) and len(raw) >= 400:
                return [Sp500Constituent.model_validate(item) for item in raw]
        except Exception:
            pass

    try:
        async with httpx.AsyncClient(timeout=15.0, follow_redirects=True) as client:
            resp = await client.get(SP500_CSV_URL)
            resp.raise_for_status()

        reader = csv.DictReader(io.StringIO(resp.text))
        items: list[Sp500Constituent] = []
        for row in reader:
            raw_sym = row.get("Symbol") or ""
            if not raw_sym:
                continue
            gics = (row.get("GICS Sector") or "Other").strip()
            items.append(
                Sp500Constituent(
                    symbol=_normalize_yahoo_symbol(raw_sym),
                    name=(row.get("Security") or raw_sym).strip(),
                    gics_sector=gics,
                    gics_sector_cn=GICS_CN_MAP.get(gics, gics),
                    gics_sub_industry=(row.get("GICS Sub-Industry") or "").strip(),
                )
            )

        if items:
            cache_path.write_text(
                json.dumps([i.model_dump() for i in items], ensure_ascii=False, indent=2),
                encoding="utf-8",
            )
            logger.info("sp500.loaded_remote", count=len(items))
            return items
    except Exception as exc:
        logger.warning("sp500.remote_fetch_failed", error=str(exc))

    if cache_path.exists():
        raw = json.loads(cache_path.read_text(encoding="utf-8"))
        return [Sp500Constituent.model_validate(item) for item in raw]

    return []
