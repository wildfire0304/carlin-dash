import json
from pathlib import Path

from pydantic import BaseModel


class BenchmarkSeed(BaseModel):
    symbol: str
    name: str
    name_cn: str
    category: str


class SectorSeed(BaseModel):
    key: str
    name_cn: str
    name_en: str
    symbols: list[str]


class SeedConfig(BaseModel):
    version: str
    benchmarks: list[BenchmarkSeed]
    sectors: list[SectorSeed]


def resolve_seed_path() -> Path:
    """Locate data/seed_sectors.json relative to the repository root."""
    here = Path(__file__).resolve()
    for parent in here.parents:
        candidate = parent / "data" / "seed_sectors.json"
        if candidate.exists():
            return candidate
    raise FileNotFoundError("Could not locate data/seed_sectors.json")


def load_seed_config() -> SeedConfig:
    path = resolve_seed_path()
    return SeedConfig.model_validate(json.loads(path.read_text(encoding="utf-8")))
