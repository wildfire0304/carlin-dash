import asyncio
from dataclasses import dataclass

import pandas as pd
import structlog
import yfinance as yf

logger = structlog.get_logger(__name__)


@dataclass(frozen=True, slots=True)
class YahooHistoryBatch:
    closes_by_symbol: dict[str, list[float]]
    latest_date_by_symbol: dict[str, str]
    failed_symbols: list[str]


def _extract_closes(df: pd.DataFrame, symbol: str, multi: bool) -> tuple[list[float], str | None]:
    try:
        series = df[symbol]["Close"] if multi else df["Close"]
        if isinstance(series, pd.DataFrame):
            series = series.iloc[:, 0]
        clean = series.dropna()
        if clean.empty:
            return [], None
        values = [float(v) for v in clean.tolist()]
        last_idx = clean.index[-1]
        date_str = last_idx.strftime("%Y-%m-%d") if hasattr(last_idx, "strftime") else str(last_idx)
        return values, date_str
    except Exception:
        return [], None


def _download_chunk_sync(symbols: list[str], period: str) -> YahooHistoryBatch:
    closes_by_symbol: dict[str, list[float]] = {}
    latest_date_by_symbol: dict[str, str] = {}
    failed: list[str] = []

    if not symbols:
        return YahooHistoryBatch(closes_by_symbol, latest_date_by_symbol, failed)

    multi = len(symbols) > 1
    df = yf.download(
        tickers=symbols if multi else symbols[0],
        period=period,
        interval="1d",
        group_by="ticker" if multi else "column",
        auto_adjust=False,
        threads=True,
        progress=False,
    )

    if df is None or df.empty:
        return YahooHistoryBatch({}, {}, list(symbols))

    for sym in symbols:
        vals, dt = _extract_closes(df, sym, multi)
        if vals and dt:
            closes_by_symbol[sym] = vals
            latest_date_by_symbol[sym] = dt
        else:
            failed.append(sym)

    return YahooHistoryBatch(closes_by_symbol, latest_date_by_symbol, failed)


class YahooMarketProvider:
    """Batch Yahoo Finance daily history fetcher with polite chunking."""

    def __init__(self, chunk_size: int = 35, chunk_delay_sec: float = 0.8) -> None:
        self._chunk_size = chunk_size
        self._chunk_delay_sec = chunk_delay_sec

    async def fetch_daily_closes(
        self, symbols: list[str], period: str = "1y"
    ) -> YahooHistoryBatch:
        unique_syms = list(dict.fromkeys(symbols))
        all_closes: dict[str, list[float]] = {}
        all_dates: dict[str, str] = {}
        all_failed: list[str] = []

        for idx in range(0, len(unique_syms), self._chunk_size):
            chunk = unique_syms[idx : idx + self._chunk_size]
            batch = await asyncio.to_thread(_download_chunk_sync, chunk, period)
            all_closes.update(batch.closes_by_symbol)
            all_dates.update(batch.latest_date_by_symbol)
            all_failed.extend(batch.failed_symbols)
            if idx + self._chunk_size < len(unique_syms):
                await asyncio.sleep(self._chunk_delay_sec)

        logger.info(
            "yahoo.batch_fetched",
            period=period,
            requested=len(unique_syms),
            succeeded=len(all_closes),
            failed=len(all_failed),
        )
        return YahooHistoryBatch(all_closes, all_dates, all_failed)
