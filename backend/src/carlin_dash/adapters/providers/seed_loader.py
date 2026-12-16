import json
from pathlib import Path

from pydantic import BaseModel, Field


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


class EtfSeed(BaseModel):
    symbol: str
    name: str
    name_cn: str
    group_cn: str


class SeedConfig(BaseModel):
    version: str
    benchmarks: list[BenchmarkSeed]
    sectors: list[SectorSeed]
    etfs: list[EtfSeed] = []


class AiSubsectorSeed(BaseModel):
    key: str
    name_cn: str
    symbols: list[str]


class SupplyLinkSeed(BaseModel):
    from_symbol: str = Field(alias="from")
    to: list[str]
    note_cn: str


class AiStageSeed(BaseModel):
    key: str
    order: int
    type: str  # "vertical" | "horizontal"
    name_cn: str
    name_en: str
    desc_cn: str
    subsectors: list[AiSubsectorSeed]
    supply_links: list[SupplyLinkSeed] = []


class AiChainConfig(BaseModel):
    version: str
    stages: list[AiStageSeed]


def _resolve_data_file(filename: str) -> Path:
    here = Path(__file__).resolve()
    for parent in here.parents:
        candidate = parent / "data" / filename
        if candidate.exists():
            return candidate
    raise FileNotFoundError(f"Could not locate data/{filename}")


def load_seed_config() -> SeedConfig:
    path = _resolve_data_file("seed_sectors.json")
    return SeedConfig.model_validate(json.loads(path.read_text(encoding="utf-8")))


def load_ai_chain_config() -> AiChainConfig:
    path = _resolve_data_file("ai_chain.json")
    return AiChainConfig.model_validate(json.loads(path.read_text(encoding="utf-8")))
