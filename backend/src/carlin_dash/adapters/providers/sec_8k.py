"""Zero-cost SEC EDGAR 8-K provider for core US equity leaders."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

import httpx

from carlin_dash.adapters.providers.sec_form4 import (
    SEC_SUBMISSIONS_URL,
    SEC_TICKERS_URL,
    SEC_USER_AGENT,
)

_ITEM_DESCRIPTIONS: dict[str, str] = {
    "1.01": "签订重大协议",
    "1.02": "终止重大协议",
    "2.01": "完成重大资产收购或处置",
    "2.02": "披露季度/年度业绩",
    "2.05": "重组与裁员/退出成本",
    "3.02": "未注册股权发行",
    "4.02": "过往财报重述警告",
    "5.02": "董事或高管任免变动",
    "5.03": "公司章程修订",
    "7.01": "Regulation FD 重大披露",
    "8.01": "其他重大事项",
    "9.01": "财务报表与附件",
}


@dataclass(frozen=True, slots=True)
class Sec8kRawItem:
    """Normalized SEC 8-K filing summary."""

    external_id: str
    symbol: str
    text: str
    published_at: datetime
    url: str


def _parse_sec_datetime(acceptance_dt: str, filing_date: str) -> datetime:
    if acceptance_dt:
        try:
            dt = datetime.fromisoformat(acceptance_dt.replace("Z", "+00:00"))
            return dt.replace(tzinfo=UTC) if dt.tzinfo is None else dt.astimezone(UTC)
        except ValueError:
            pass
    try:
        d = datetime.strptime(filing_date, "%Y-%m-%d")
        return d.replace(tzinfo=UTC)
    except ValueError:
        return datetime.now(UTC)


def _format_items_zh(items_raw: object) -> str:
    if not isinstance(items_raw, list):
        return "重大事项披露"
    codes = [str(code).strip() for code in items_raw if str(code).strip()]
    if not codes:
        return "重大事项披露"
    labels = [
        f"Item {code} ({_ITEM_DESCRIPTIONS.get(code, '专项披露')})"
        for code in codes[:4]
    ]
    return "、".join(labels)


async def fetch_recent_sec_8k(
    symbols: list[str],
    days: int = 14,
    limit: int = 30,
) -> list[Sec8kRawItem]:
    """Fetch recent SEC EDGAR 8-K filings for the given ticker symbols."""
    cutoff = datetime.now(UTC) - timedelta(days=days)
    headers = {"User-Agent": SEC_USER_AGENT, "Accept": "application/json"}
    sem = asyncio.Semaphore(6)
    results: list[Sec8kRawItem] = []

    async with httpx.AsyncClient(timeout=15.0, headers=headers) as client:
        ticker_resp = await client.get(SEC_TICKERS_URL)
        ticker_resp.raise_for_status()
        raw_tickers = ticker_resp.json()
        ticker_to_cik: dict[str, str] = {}
        if isinstance(raw_tickers, dict):
            for entry in raw_tickers.values():
                if not isinstance(entry, dict):
                    continue
                t = str(entry.get("ticker", "")).upper()
                cik_str = str(entry.get("cik_str", "")).strip()
                if t and cik_str.isdigit():
                    ticker_to_cik[t] = cik_str.zfill(10)

        async def _fetch_one(symbol: str) -> list[Sec8kRawItem]:
            cik = ticker_to_cik.get(symbol.upper())
            if not cik:
                return []
            async with sem:
                resp = await client.get(SEC_SUBMISSIONS_URL.format(cik=cik))
                if resp.status_code != 200:
                    return []
                payload = resp.json()
            recent = payload.get("filings", {}).get("recent", {})
            forms = recent.get("form", [])
            dates = recent.get("filingDate", [])
            accept_dts = recent.get("acceptanceDateTime", [])
            accessions = recent.get("accessionNumber", [])
            items_list = recent.get("items", [])
            primary_docs = recent.get("primaryDocument", [])

            out: list[Sec8kRawItem] = []
            for idx, form in enumerate(forms):
                if form != "8-K":
                    continue
                fdate = dates[idx] if idx < len(dates) else ""
                adt = accept_dts[idx] if idx < len(accept_dts) else ""
                pub_dt = _parse_sec_datetime(adt, fdate)
                if pub_dt < cutoff:
                    continue
                acc = accessions[idx] if idx < len(accessions) else ""
                doc = primary_docs[idx] if idx < len(primary_docs) else ""
                items_raw = items_list[idx] if idx < len(items_list) else []
                summary_zh = _format_items_zh(items_raw)
                acc_nodash = acc.replace("-", "")
                cik_int = str(int(cik))
                url = (
                    f"https://www.sec.gov/Archives/edgar/data/{cik_int}/{acc_nodash}/{doc}"
                    if acc_nodash and doc
                    else f"https://www.sec.gov/edgar/browse/?CIK={cik}"
                )
                out.append(
                    Sec8kRawItem(
                        external_id=f"sec8k:{symbol.upper()}:{acc or fdate}",
                        symbol=symbol.upper(),
                        text=f"{symbol.upper()} 提交 SEC 8-K 备案：{summary_zh}（{fdate}）",
                        published_at=pub_dt,
                        url=url,
                    )
                )
            return out

        batches = await asyncio.gather(
            *[_fetch_one(sym) for sym in symbols],
            return_exceptions=True,
        )
        for batch in batches:
            if isinstance(batch, list):
                results.extend(batch)

    results.sort(key=lambda item: item.published_at, reverse=True)
    return results[:limit]
