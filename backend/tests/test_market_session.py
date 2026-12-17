from datetime import date, datetime

import pytest

from carlin_dash.adapters.providers.yahoo_ext_quotes import _parse_quote
from carlin_dash.domain import market_session
from carlin_dash.domain.market_session import (
    current_ext_quote,
    current_us_session,
    is_ext_quote_current,
)
from carlin_dash.interfaces.http.v1.screener import _build_item


@pytest.mark.parametrize(
    ("iso", "expected_session", "expected_date"),
    [
        # Wednesday 23:41 ET -> overnight session of Wednesday's trading day
        ("2026-12-16T23:41:00-05:00", "overnight", date(2026, 12, 16)),
        # Thursday 01:30 ET -> still Wednesday's overnight session
        ("2026-12-17T01:30:00-05:00", "overnight", date(2026, 12, 16)),
        ("2026-12-17T08:00:00-05:00", "pre", date(2026, 12, 17)),
        ("2026-12-17T10:00:00-05:00", "regular", date(2026, 12, 17)),
        ("2026-12-17T17:00:00-05:00", "post", date(2026, 12, 17)),
        ("2026-12-17T21:00:00-05:00", "overnight", date(2026, 12, 17)),
        # Friday night / weekend -> closed, last trading day Friday
        ("2026-12-18T21:00:00-05:00", "closed", date(2026, 12, 18)),
        ("2026-12-19T12:00:00-05:00", "closed", date(2026, 12, 18)),
        ("2026-12-20T12:00:00-05:00", "closed", date(2026, 12, 18)),
        # Sunday 20:00 ET opens the overnight session for Monday
        ("2026-12-20T21:00:00-05:00", "overnight", date(2026, 12, 20)),
        ("2026-12-21T02:00:00-05:00", "overnight", date(2026, 12, 20)),
    ],
)
def test_current_us_session(iso: str, expected_session: str, expected_date: date) -> None:
    session, trade_date = current_us_session(datetime.fromisoformat(iso))
    assert session == expected_session
    assert trade_date == expected_date


def test_ext_quote_valid_only_in_matching_session_and_date() -> None:
    post_today = {
        "session": "post",
        "price": 127.36,
        "change_pct": -0.2,
        "quote_date": "2026-12-16",
    }
    stale_post = {
        "session": "post",
        "price": 105.12,
        "change_pct": -0.18,
        "quote_date": "2026-12-11",
    }
    pre_today = {
        "session": "pre",
        "price": 128.0,
        "change_pct": 0.31,
        "quote_date": "2026-12-17",
    }

    overnight = datetime.fromisoformat("2026-12-16T23:41:00-05:00")
    assert is_ext_quote_current(post_today, overnight) is True
    # The CBRS bug: a post quote captured on Dec 11 must never show up on Dec 16 night
    assert is_ext_quote_current(stale_post, overnight) is False
    assert is_ext_quote_current(pre_today, overnight) is False

    # Regular session ignores extended quotes entirely
    regular = datetime.fromisoformat("2026-12-17T10:00:00-05:00")
    assert is_ext_quote_current(post_today, regular) is False

    # Post session rejects pre quotes and quotes from another date
    post = datetime.fromisoformat("2026-12-17T17:00:00-05:00")
    assert is_ext_quote_current(pre_today, post) is False
    assert is_ext_quote_current(post_today, post) is False  # date 12-16 != 12-17

    # Pre session accepts today's pre quote only
    pre = datetime.fromisoformat("2026-12-17T08:00:00-05:00")
    assert is_ext_quote_current(pre_today, pre) is True
    assert is_ext_quote_current(post_today, pre) is False


def test_parse_quote_maps_yahoo_market_state() -> None:
    now = datetime.fromisoformat("2026-12-16T23:41:00-05:00")
    # postMarketTime = 2026-12-16 19:55:35 ET
    post_ts = 1797468935
    q_post = {
        "symbol": "CBRS",
        "marketState": "POSTPOST",
        "regularMarketPrice": 127.61,
        "postMarketPrice": 127.3573,
        "postMarketTime": post_ts,
        "postMarketChangePercent": -0.198,
    }
    parsed = _parse_quote(q_post, now)
    assert parsed == {
        "session": "post",
        "price": 127.36,
        "change_pct": -0.2,
        "quote_date": "2026-12-16",
    }

    # During regular hours Yahoo still carries yesterday's postMarketPrice: must be ignored
    assert _parse_quote({**q_post, "marketState": "REGULAR"}, now) is None
    assert _parse_quote({**q_post, "marketState": "CLOSED"}, now) is None
    assert _parse_quote({**q_post, "marketState": "PREPRE"}, now) is None

    # PRE state uses preMarketPrice / preMarketTime
    pre_ts = 1797511200  # 2026-12-17 07:40 ET
    q_pre = {
        "symbol": "NVDA",
        "marketState": "PRE",
        "regularMarketPrice": 123.28,
        "preMarketPrice": 124.0,
        "preMarketTime": pre_ts,
        "preMarketChangePercent": 0.58,
    }
    parsed_pre = _parse_quote(q_pre, now)
    assert parsed_pre is not None
    assert parsed_pre["session"] == "pre"
    assert parsed_pre["price"] == 124.0
    assert parsed_pre["quote_date"] == "2026-12-17"
    assert parsed_pre["change_pct"] == pytest.approx(0.58, abs=0.01)

    # Missing extended price -> no quote
    assert _parse_quote({**q_post, "postMarketPrice": None}, now) is None


def test_build_item_drops_stale_ext_quote(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        market_session,
        "current_us_session",
        lambda now=None: ("overnight", date(2026, 12, 16)),
    )
    doc = {
        "symbol": "CBRS",
        "name": "Cerebras Systems Inc.",
        "category": "equity",
        "quote": {"price": 127.61, "change_pct": 17.11},
        "levels": {"high_52w": 129.0, "low_52w": 90.0, "ma50": 105.0, "ma200": 100.0},
        "returns": {"w1": 1.0, "m1": 8.0, "m3": 12.0},
        "sparkline_30d": [100.0 + i * 0.5 for i in range(30)],
        "as_of_date": "2026-12-16",
        "ext_quote": {
            "session": "post",
            "price": 105.12,
            "change_pct": -0.18,
            "quote_date": "2026-12-11",
        },
    }
    stale_item = _build_item(doc, qqq_ret_1m=None, ai_lookup={})
    assert stale_item.ext_session is None
    assert stale_item.ext_price is None
    assert stale_item.ext_change_pct is None

    # Same-session same-day quote is exposed (overnight accepts the post-market print)
    doc["ext_quote"] = {
        "session": "post",
        "price": 127.36,
        "change_pct": -0.2,
        "quote_date": "2026-12-16",
    }
    fresh_item = _build_item(doc, qqq_ret_1m=None, ai_lookup={})
    assert fresh_item.ext_session == "post"
    assert fresh_item.ext_price == pytest.approx(127.36)
    assert fresh_item.ext_change_pct == pytest.approx(-0.2)
    assert current_ext_quote(doc)["price"] == pytest.approx(127.36)


class _FakeCollection:
    def __init__(self) -> None:
        self.ops: list[object] = []

    async def bulk_write(self, ops: list[object], ordered: bool = False) -> None:
        self.ops.extend(ops)


class _FakeDB:
    def __init__(self) -> None:
        self.coll = _FakeCollection()

    def __getitem__(self, _name: str) -> _FakeCollection:
        return self.coll


async def test_refresh_ext_quotes_persists_quotes_and_clears_stale(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from carlin_dash.application.services import ext_quotes

    now = datetime.fromisoformat("2026-12-16T23:41:00-05:00")

    def fake_fetch(symbols: list[str], now_arg: datetime | None = None) -> dict[str, dict]:
        assert set(symbols) == {"CBRS", "AAPL"}
        return {
            "CBRS": {
                "session": "post",
                "price": 127.36,
                "change_pct": -0.2,
                "quote_date": "2026-12-16",
            }
        }

    monkeypatch.setattr(ext_quotes, "fetch_ext_quotes_batch", fake_fetch)
    db = _FakeDB()
    result = await ext_quotes.refresh_ext_quotes(db, ["CBRS", "AAPL"], now)

    assert result["CBRS"] is not None
    assert result["CBRS"]["price"] == pytest.approx(127.36)
    assert result["CBRS"]["fetched_at"] == now
    # AAPL had no valid current-session ext quote -> stale quote is cleared
    assert result["AAPL"] is None

    sets = {op._filter["symbol"]: op._doc["$set"] for op in db.coll.ops}  # type: ignore[attr-defined]
    assert sets["CBRS"]["ext_quote"]["price"] == pytest.approx(127.36)
    assert sets["CBRS"]["ext_quote"]["quote_date"] == "2026-12-16"
    assert sets["CBRS"]["ext_checked_at"] == now
    assert sets["AAPL"]["ext_quote"] is None
    assert sets["AAPL"]["ext_checked_at"] == now
