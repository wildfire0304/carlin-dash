"""Unit tests for YahooMarketProvider write-path stale-date healing."""

from __future__ import annotations

import asyncio

from carlin_dash.adapters.providers import yahoo as yahoo_mod
from carlin_dash.adapters.providers.yahoo import YahooHistoryBatch, YahooMarketProvider


def test_fetch_daily_closes_heals_stale_symbols(monkeypatch):
    def fake_download(chunk: list[str], period: str) -> YahooHistoryBatch:
        assert period == "1y"
        return YahooHistoryBatch(
            closes_by_symbol={
                "SPY": [500.0, 505.0],
                "QQQ": [400.0, 404.0],
                "NVDA": [130.0, 132.0],
                "AAPL": [220.0, 222.0],
                "SOXS": [43.95, 32.29],  # stale 12/17 bar
            },
            volumes_by_symbol={
                "SPY": [100.0, 110.0],
                "QQQ": [100.0, 110.0],
                "NVDA": [100.0, 110.0],
                "AAPL": [100.0, 110.0],
                "SOXS": [100.0, 172.0],
            },
            latest_date_by_symbol={
                "SPY": "2026-12-18",
                "QQQ": "2026-12-18",
                "NVDA": "2026-12-18",
                "AAPL": "2026-12-18",
                "SOXS": "2026-12-17",
            },
            failed_symbols=[],
            candles_30d_by_symbol={},
        )

    retried: list[str] = []

    def fake_heal(symbols: list[str], period: str):
        retried.extend(symbols)
        return {
            "SOXS": (
                [43.95, 32.29, 32.47],
                [100.0, 172.0, 134.0],
                "2026-12-18",
                [{"o": 34.42, "h": 35.97, "l": 32.32, "c": 32.47}],
            )
        }

    monkeypatch.setattr(yahoo_mod, "_download_chunk_sync", fake_download)
    monkeypatch.setattr(yahoo_mod, "_heal_stale_symbols_sync", fake_heal)

    provider = YahooMarketProvider(chunk_size=50, chunk_delay_sec=0.0)
    batch = asyncio.run(
        provider.fetch_daily_closes(["SPY", "QQQ", "NVDA", "AAPL", "SOXS"], period="1y")
    )

    assert retried == ["SOXS"]
    assert batch.latest_date_by_symbol["SOXS"] == "2026-12-18"
    assert batch.closes_by_symbol["SOXS"][-1] == 32.47
    assert batch.candles_30d_by_symbol["SOXS"][-1]["c"] == 32.47
