from typing import Any, Protocol


class MarketDataPort(Protocol):
    """Port for pluggable upstream market data providers (Yahoo, FMP, Polygon, etc.)."""

    async def fetch_quotes(self, symbols: list[str]) -> dict[str, dict[str, Any]]: ...

    async def fetch_daily_bars(
        self, symbols: list[str], lookback_days: int
    ) -> dict[str, list[dict[str, Any]]]: ...


class NotifierPort(Protocol):
    """Port for outbound user alert notifications (Feishu, Telegram, Email)."""

    async def send(self, target: str, title: str, body: str) -> None: ...


class LlmPort(Protocol):
    """Port for AI news deduplication and plain-Chinese summarization."""

    async def summarize(self, prompt: str, content: str) -> str: ...
