import asyncio
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field

import pandas as pd
import structlog
import yfinance as yf

logger = structlog.get_logger(__name__)


@dataclass(frozen=True, slots=True)
class YahooHistoryBatch:
    closes_by_symbol: dict[str, list[float]]
    volumes_by_symbol: dict[str, list[float]]
    latest_date_by_symbol: dict[str, str]
    failed_symbols: list[str]
    candles_30d_by_symbol: dict[str, list[dict[str, float]]] = field(default_factory=dict)


def _extract_series(
    sub: pd.DataFrame, col: str, index: pd.Index, fallback: pd.Series
) -> list[float]:
    if col not in sub:
        return [float(v) for v in fallback.tolist()]
    s = sub[col]
    if isinstance(s, pd.DataFrame):
        s = s.iloc[:, 0]
    aligned = s.reindex(index).fillna(fallback)
    return [float(v) for v in aligned.tolist()]


def _extract_ohlcv(
    df: pd.DataFrame, symbol: str, multi: bool
) -> tuple[list[float], list[float], str | None, list[dict[str, float]]]:
    try:
        sub = df[symbol] if multi else df
        close_s = sub["Close"]
        if isinstance(close_s, pd.DataFrame):
            close_s = close_s.iloc[:, 0]
        clean_close = close_s.dropna()
        if clean_close.empty:
            return [], [], None, []

        values = [float(v) for v in clean_close.tolist()]
        last_idx = clean_close.index[-1]
        date_str = last_idx.strftime("%Y-%m-%d") if hasattr(last_idx, "strftime") else str(last_idx)

        vol_vals: list[float] = []
        if "Volume" in sub:
            vol_s = sub["Volume"]
            if isinstance(vol_s, pd.DataFrame):
                vol_s = vol_s.iloc[:, 0]
            aligned_vol = vol_s.reindex(clean_close.index).fillna(0.0)
            vol_vals = [float(v) for v in aligned_vol.tolist()]

        tail_close = clean_close.iloc[-30:]
        tail_idx = tail_close.index
        opens = _extract_series(sub, "Open", tail_idx, tail_close)
        highs = _extract_series(sub, "High", tail_idx, tail_close)
        lows = _extract_series(sub, "Low", tail_idx, tail_close)
        closes_30 = [float(v) for v in tail_close.tolist()]
        candles_30d = [
            {
                "o": round(o, 4),
                "h": round(max(o, h, c), 4),
                "l": round(min(o, l_val, c), 4),
                "c": round(c, 4),
            }
            for o, h, l_val, c in zip(opens, highs, lows, closes_30, strict=True)
        ]

        return values, vol_vals, date_str, candles_30d
    except Exception:
        return [], [], None, []


def _download_chunk_sync(symbols: list[str], period: str) -> YahooHistoryBatch:
    closes_by_symbol: dict[str, list[float]] = {}
    volumes_by_symbol: dict[str, list[float]] = {}
    latest_date_by_symbol: dict[str, str] = {}
    candles_30d_by_symbol: dict[str, list[dict[str, float]]] = {}
    failed: list[str] = []

    if not symbols:
        return YahooHistoryBatch(
            closes_by_symbol,
            volumes_by_symbol,
            latest_date_by_symbol,
            failed,
            candles_30d_by_symbol,
        )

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
        return YahooHistoryBatch({}, {}, {}, list(symbols))

    for sym in symbols:
        vals, vols, dt, candles_30d = _extract_ohlcv(df, sym, multi)
        if vals and dt:
            closes_by_symbol[sym] = vals
            volumes_by_symbol[sym] = vols
            latest_date_by_symbol[sym] = dt
            if candles_30d:
                candles_30d_by_symbol[sym] = candles_30d
        else:
            failed.append(sym)

    return YahooHistoryBatch(
        closes_by_symbol,
        volumes_by_symbol,
        latest_date_by_symbol,
        failed,
        candles_30d_by_symbol,
    )


def _fetch_single_mcap(symbol: str) -> tuple[str, float | None]:
    try:
        ticker = yf.Ticker(symbol)
        mcap = ticker.fast_info.get("marketCap")
        if mcap and float(mcap) > 0:
            return symbol, float(mcap)
        # ETFs report fund AUM via info["totalAssets"] rather than fast_info["marketCap"]
        info = ticker.info or {}
        aum = info.get("totalAssets") or info.get("netAssets") or info.get("marketCap")
        return symbol, float(aum) if aum and float(aum) > 0 else None
    except Exception:
        return symbol, None


def _fetch_market_caps_sync(symbols: list[str]) -> dict[str, float]:
    caps: dict[str, float] = {}
    with ThreadPoolExecutor(max_workers=10) as pool:
        for sym, mcap in pool.map(_fetch_single_mcap, symbols):
            if mcap is not None:
                caps[sym] = mcap
    return caps


class YahooMarketProvider:
    """Batch Yahoo Finance daily history & market-cap fetcher with polite chunking."""

    def __init__(self, chunk_size: int = 50, chunk_delay_sec: float = 0.6) -> None:
        self._chunk_size = chunk_size
        self._chunk_delay_sec = chunk_delay_sec

    async def fetch_daily_closes(self, symbols: list[str], period: str = "1y") -> YahooHistoryBatch:
        unique_syms = list(dict.fromkeys(symbols))
        all_closes: dict[str, list[float]] = {}
        all_volumes: dict[str, list[float]] = {}
        all_dates: dict[str, str] = {}
        all_candles: dict[str, list[dict[str, float]]] = {}
        all_failed: list[str] = []

        for idx in range(0, len(unique_syms), self._chunk_size):
            chunk = unique_syms[idx : idx + self._chunk_size]
            batch = await asyncio.to_thread(_download_chunk_sync, chunk, period)
            all_closes.update(batch.closes_by_symbol)
            all_volumes.update(batch.volumes_by_symbol)
            all_dates.update(batch.latest_date_by_symbol)
            all_candles.update(batch.candles_30d_by_symbol)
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
        return YahooHistoryBatch(all_closes, all_volumes, all_dates, all_failed, all_candles)

    async def fetch_market_caps(self, symbols: list[str]) -> dict[str, float]:
        unique_syms = list(dict.fromkeys(symbols))
        caps = await asyncio.to_thread(_fetch_market_caps_sync, unique_syms)
        logger.info("yahoo.market_caps_fetched", requested=len(unique_syms), succeeded=len(caps))
        return caps
