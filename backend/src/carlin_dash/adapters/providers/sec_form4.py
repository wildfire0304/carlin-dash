import asyncio
import xml.etree.ElementTree as ET
from datetime import date, timedelta
from typing import Literal

import httpx
import structlog

from carlin_dash.domain.insider import InsiderTradeRecord

logger = structlog.get_logger(__name__)

SEC_USER_AGENT = "CarlinDash/1.0 (research@carlin-dash.local)"
SEC_TICKERS_URL = "https://www.sec.gov/files/company_tickers.json"
SEC_SUBMISSIONS_URL = "https://data.sec.gov/submissions/CIK{cik}.json"


def _xml_text(parent: ET.Element | None, path: str) -> str:
    if parent is None:
        return ""
    node = parent.find(path)
    if node is None or node.text is None:
        return ""
    return node.text.strip()


def _parse_bool(val: str) -> bool:
    return val.strip().lower() in ("1", "true", "yes")


def _parse_float(val: str) -> float:
    try:
        return float(val.replace(",", "").strip())
    except (ValueError, AttributeError):
        return 0.0


def parse_form4_xml(
    xml_bytes: bytes,
    symbol: str,
    accession: str,
    filing_date: str,
    sec_url: str,
) -> list[InsiderTradeRecord]:
    """Parse SEC Form 4 XML and return open-market P/S transactions only."""
    try:
        root = ET.fromstring(xml_bytes)
    except ET.ParseError:
        return []

    owner = root.find("reportingOwner")
    insider_name = _xml_text(owner, "reportingOwnerId/rptOwnerName")
    if not insider_name:
        return []

    rel = owner.find("reportingOwnerRelationship") if owner is not None else None
    is_director = _parse_bool(_xml_text(rel, "isDirector"))
    is_officer = _parse_bool(_xml_text(rel, "isOfficer"))
    is_ten_pct = _parse_bool(_xml_text(rel, "isTenPercentOwner"))
    officer_title = _xml_text(rel, "officerTitle")
    if not officer_title:
        if is_director:
            officer_title = "Director"
        elif is_ten_pct:
            officer_title = "10% Owner"
        else:
            officer_title = "Insider"

    records: list[InsiderTradeRecord] = []
    tx_nodes = root.findall(".//nonDerivativeTransaction")
    for idx, tx in enumerate(tx_nodes):
        code = _xml_text(tx, "transactionCoding/transactionCode").upper()
        if code not in ("P", "S"):
            continue
        tx_code: Literal["P", "S"] = "P" if code == "P" else "S"

        tx_date = _xml_text(tx, "transactionDate/value") or filing_date
        shares = _parse_float(_xml_text(tx, "transactionAmounts/transactionShares/value"))
        price = _parse_float(_xml_text(tx, "transactionAmounts/transactionPricePerShare/value"))
        if shares <= 0:
            continue
        value_usd = round(shares * price, 2) if price > 0 else 0.0

        records.append(
            InsiderTradeRecord(
                external_id=f"{accession}:{idx}",
                symbol=symbol.upper(),
                filing_date=filing_date[:10],
                transaction_date=tx_date[:10],
                insider_name=insider_name,
                insider_title=officer_title,
                is_director=is_director,
                is_officer=is_officer,
                is_ten_percent_owner=is_ten_pct,
                transaction_code=tx_code,
                shares=round(shares, 2),
                price=round(price, 4),
                value_usd=value_usd,
                sec_url=sec_url,
            )
        )
    return records


class SecForm4Provider:
    """Polite SEC EDGAR Form 4 fetcher (<= 6 req/s with compliant User-Agent)."""

    def __init__(self, max_concurrency: int = 4) -> None:
        self._sem = asyncio.Semaphore(max_concurrency)
        self._cik_cache: dict[str, str] = {}

    async def _get_cik_map(self, client: httpx.AsyncClient) -> dict[str, str]:
        if self._cik_cache:
            return self._cik_cache
        resp = await client.get(SEC_TICKERS_URL)
        resp.raise_for_status()
        raw = resp.json()
        mapping: dict[str, str] = {}
        for item in raw.values():
            ticker = str(item.get("ticker", "")).upper().strip()
            cik = item.get("cik_str")
            if ticker and cik is not None:
                mapping[ticker] = str(cik).zfill(10)
        self._cik_cache = mapping
        return mapping

    async def _fetch_symbol_filings(
        self,
        client: httpx.AsyncClient,
        symbol: str,
        cik: str,
        cutoff_date: str,
        max_filings: int,
    ) -> list[InsiderTradeRecord]:
        try:
            async with self._sem:
                await asyncio.sleep(0.18)
                resp = await client.get(SEC_SUBMISSIONS_URL.format(cik=cik))
                if resp.status_code != 200:
                    return []
                data = resp.json()
        except Exception as exc:
            logger.warning("sec.submissions_failed", symbol=symbol, error=str(exc))
            return []

        recent = (data.get("filings") or {}).get("recent") or {}
        forms: list[str] = recent.get("form") or []
        dates: list[str] = recent.get("filingDate") or []
        accessions: list[str] = recent.get("accessionNumber") or []
        docs: list[str] = recent.get("primaryDocument") or []

        targets: list[tuple[str, str, str]] = []
        for form, fdate, acc, doc in zip(forms, dates, accessions, docs, strict=False):
            if form != "4":
                continue
            if fdate < cutoff_date:
                continue
            # Strip optional XSL prefix (e.g. "xslF345X05/form4.xml" -> "form4.xml")
            clean_doc = doc.split("/")[-1] if "/" in doc else doc
            if not clean_doc.lower().endswith(".xml"):
                continue
            targets.append((fdate, acc, clean_doc))
            if len(targets) >= max_filings:
                break

        cik_int = str(int(cik))
        results: list[InsiderTradeRecord] = []
        for fdate, acc, clean_doc in targets:
            acc_no_dash = acc.replace("-", "")
            xml_url = f"https://www.sec.gov/Archives/edgar/data/{cik_int}/{acc_no_dash}/{clean_doc}"
            sec_url = (
                f"https://www.sec.gov/Archives/edgar/data/{cik_int}/{acc_no_dash}/{acc}-index.htm"
            )
            try:
                async with self._sem:
                    await asyncio.sleep(0.18)
                    xresp = await client.get(xml_url)
                    if xresp.status_code != 200:
                        continue
                    parsed = parse_form4_xml(xresp.content, symbol, acc, fdate, sec_url)
                    results.extend(parsed)
            except Exception as exc:
                logger.warning("sec.form4_xml_failed", symbol=symbol, acc=acc, error=str(exc))
        return results

    async def fetch_recent_trades(
        self,
        symbols: list[str],
        lookback_days: int = 60,
        max_filings_per_symbol: int = 5,
    ) -> list[InsiderTradeRecord]:
        cutoff_date = (date.today() - timedelta(days=lookback_days)).isoformat()
        headers = {"User-Agent": SEC_USER_AGENT, "Accept-Encoding": "gzip, deflate"}
        async with httpx.AsyncClient(headers=headers, timeout=15.0) as client:
            cik_map = await self._get_cik_map(client)
            tasks = []
            for sym in symbols:
                upper = sym.upper().strip()
                cik = cik_map.get(upper)
                if cik:
                    tasks.append(
                        self._fetch_symbol_filings(
                            client, upper, cik, cutoff_date, max_filings_per_symbol
                        )
                    )
            batches = await asyncio.gather(*tasks, return_exceptions=True)

        trades: list[InsiderTradeRecord] = []
        for b in batches:
            if isinstance(b, list):
                trades.extend(b)
        return trades
