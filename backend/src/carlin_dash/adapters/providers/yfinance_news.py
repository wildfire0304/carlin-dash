"""Zero-cost on-demand per-symbol news fetcher using yfinance."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

import yfinance as yf


@dataclass(frozen=True, slots=True)
class YFinanceNewsRawItem:
    """Normalized news article returned by yfinance.Ticker(symbol).news."""

    external_id: str
    symbol: str
    text: str
    published_at: datetime
    url: str


def _parse_yf_item(symbol: str, raw: dict[str, Any]) -> YFinanceNewsRawItem | None:
    content = raw.get("content")
    if isinstance(content, dict):
        # yfinance >= 0.2.50 nested structure
        title = str(content.get("title") or "").strip()
        summary = str(content.get("summary") or "").strip()
        pub_str = str(content.get("pubDate") or content.get("displayTime") or "").strip()
        canonical = content.get("canonicalUrl")
        click = content.get("clickThroughUrl")
        url = ""
        if isinstance(canonical, dict):
            url = str(canonical.get("url") or "").strip()
        if not url and isinstance(click, dict):
            url = str(click.get("url") or "").strip()
        provider = content.get("provider")
        pub_name = (
            str(provider.get("displayName") or "").strip()
            if isinstance(provider, dict)
            else ""
        )
        uid = str(raw.get("id") or content.get("id") or url or title[:40]).strip()
        try:
            dt = datetime.fromisoformat(pub_str.replace("Z", "+00:00"))
            dt = dt.replace(tzinfo=UTC) if dt.tzinfo is None else dt.astimezone(UTC)
        except ValueError:
            dt = datetime.now(UTC)
    else:
        # Legacy flat yfinance structure
        title = str(raw.get("title") or "").strip()
        summary = ""
        url = str(raw.get("link") or "").strip()
        pub_name = str(raw.get("publisher") or "").strip()
        uid = str(raw.get("uuid") or url or title[:40]).strip()
        ts = raw.get("providerPublishTime")
        if isinstance(ts, (int, float)) and ts > 0:
            dt = datetime.fromtimestamp(float(ts), tz=UTC)
        else:
            dt = datetime.now(UTC)

    if not title:
        return None

    prefix = f"[{pub_name}] " if pub_name else ""
    body = f"{prefix}{title}"
    if summary and summary != title and len(summary) <= 220:
        body = f"{body}\n{summary}"

    return YFinanceNewsRawItem(
        external_id=f"yf:{symbol}:{uid}",
        symbol=symbol,
        text=body,
        published_at=dt,
        url=url,
    )


def _fetch_yf_news_sync(symbol: str, limit: int) -> list[YFinanceNewsRawItem]:
    ticker = yf.Ticker(symbol)
    raw_list = getattr(ticker, "news", None) or []
    items: list[YFinanceNewsRawItem] = []
    for entry in raw_list[:limit]:
        if isinstance(entry, dict):
            parsed = _parse_yf_item(symbol, entry)
            if parsed is not None:
                items.append(parsed)
    items.sort(key=lambda item: item.published_at, reverse=True)
    return items


async def fetch_yfinance_stock_news(
    symbol: str,
    limit: int = 15,
) -> list[YFinanceNewsRawItem]:
    """Fetch recent news for a single ticker via yfinance without API keys."""
    clean_sym = symbol.strip().upper()
    if not clean_sym:
        return []
    return await asyncio.to_thread(_fetch_yf_news_sync, clean_sym, limit)
