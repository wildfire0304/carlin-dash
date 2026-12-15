from dataclasses import dataclass
from typing import Literal

import httpx
import structlog

logger = structlog.get_logger(__name__)

CONGRESS_TRADES_URL = (
    "https://raw.githubusercontent.com/kadoa-org/congress-trading-monitor/main/public/data/trades.json"
)


@dataclass(frozen=True, slots=True)
class CongressTradeRecord:
    external_id: str
    symbol: str
    filing_date: str
    transaction_date: str
    insider_name: str
    insider_title: str
    transaction_code: Literal["P", "S"]
    amount_label: str
    value_usd: float
    sec_url: str


def _format_congress_title(item: dict[str, object]) -> str:
    chamber = str(item.get("chamber") or "").lower()
    branch = str(item.get("branch") or "").lower()
    party = str(item.get("party") or "").upper()
    state = str(item.get("state") or "").upper()
    office = str(item.get("office") or "").strip()

    if chamber == "house":
        role = "众议员"
    elif chamber == "senate":
        role = "参议员"
    elif branch == "executive":
        role = f"行政官员 · {office}" if office else "行政官员"
    else:
        role = "政客披露"

    tag = "-".join(p for p in (party, state) if p)
    return f"{role} ({tag})" if tag else role


class CongressTradesProvider:
    """Fetches public STOCK Act congressional & executive trade disclosures."""

    async def fetch_recent(
        self,
        allowed_symbols: set[str] | None = None,
        min_date: str = "2026-01-01",
    ) -> list[CongressTradeRecord]:
        try:
            async with httpx.AsyncClient(timeout=90.0, follow_redirects=True) as client:
                resp = await client.get(CONGRESS_TRADES_URL)
                resp.raise_for_status()
                raw = resp.json()
        except Exception as exc:
            logger.warning("congress.fetch_failed", error=str(exc))
            return []

        rows = raw if isinstance(raw, list) else raw.get("trades", [])
        results: list[CongressTradeRecord] = []
        for item in rows:
            if not isinstance(item, dict):
                continue
            sym = str(item.get("ticker") or "").strip().upper()
            if (
                not sym
                or sym == "--"
                or (allowed_symbols is not None and sym not in allowed_symbols)
            ):
                continue

            tx_date = str(item.get("transaction_date") or "")[:10]
            filing_date = str(item.get("filing_date") or tx_date)[:10]
            if tx_date < min_date:
                continue

            tx_type = str(item.get("transaction_type") or "").lower()
            if "purchase" in tx_type:
                code: Literal["P", "S"] = "P"
            elif "sale" in tx_type:
                code = "S"
            else:
                continue

            low = float(item.get("amount_range_low") or 0.0)
            high = float(item.get("amount_range_high") or low)
            mid_val = round((low + high) / 2.0, 2) if high > 0 else low

            results.append(
                CongressTradeRecord(
                    external_id=str(item.get("id") or f"{sym}:{tx_date}:{item.get('filer_name')}"),
                    symbol=sym,
                    filing_date=filing_date,
                    transaction_date=tx_date,
                    insider_name=str(item.get("filer_name") or "").strip() or "Unknown",
                    insider_title=_format_congress_title(item),
                    transaction_code=code,
                    amount_label=str(item.get("amount_range_label") or ""),
                    value_usd=mid_val,
                    sec_url=str(item.get("doc_url") or ""),
                )
            )
        return results
