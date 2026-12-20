"""Unit tests for the unified QuoteDTO resolver across all 5 US market sessions."""

from __future__ import annotations

from datetime import datetime
from zoneinfo import ZoneInfo

from carlin_dash.application.services.quote_view import resolve_quote_dto

ET = ZoneInfo("America/New_York")


def _sample_doc(
    *,
    price: float = 326.57,
    change_pct: float = -0.34,
    ext_session: str | None = None,
    ext_price: float | None = None,
    ext_change_pct: float | None = None,
    quote_date: str = "2026-12-17",
) -> dict:
    doc: dict = {
        "symbol": "AAPL",
        "quote": {"price": price, "change_pct": change_pct},
    }
    if ext_session is not None:
        doc["ext_quote"] = {
            "session": ext_session,
            "price": ext_price,
            "change_pct": ext_change_pct,
            "quote_date": quote_date,
        }
    return doc


def test_regular_session_ignores_ext_quote():
    now = datetime(2026, 12, 17, 10, 30, tzinfo=ET)  # Thu 10:30 ET
    doc = _sample_doc(ext_session="pre", ext_price=330.0, ext_change_pct=1.05)
    q = resolve_quote_dto(doc, now)
    assert q.session == "regular"
    assert q.is_regular is True
    assert q.has_ext is False
    assert q.is_close_fallback is False
    assert q.display_price == 326.57
    assert q.display_change_pct == -0.34
    assert q.prev_close_price == 326.57
    assert q.prev_close_change_pct == -0.34


def test_pre_market_with_valid_print():
    now = datetime(2026, 12, 17, 7, 15, tzinfo=ET)  # Thu 07:15 ET
    doc = _sample_doc(ext_session="pre", ext_price=331.20, ext_change_pct=1.42)
    q = resolve_quote_dto(doc, now)
    assert q.session == "pre"
    assert q.is_regular is False
    assert q.ext_label == "盘前"
    assert q.has_ext is True
    assert q.is_close_fallback is False
    assert q.display_price == 331.20
    assert q.display_change_pct == 1.42
    assert q.prev_close_price == 326.57
    assert q.prev_close_change_pct == -0.34


def test_post_market_without_print_uses_close_fallback():
    now = datetime(2026, 12, 17, 17, 0, tzinfo=ET)  # Thu 17:00 ET
    doc = _sample_doc(ext_session="pre", ext_price=331.20, ext_change_pct=1.42)  # stale pre
    q = resolve_quote_dto(doc, now)
    assert q.session == "post"
    assert q.is_regular is False
    assert q.ext_label == "盘后"
    assert q.has_ext is False
    assert q.is_close_fallback is True
    assert q.display_price == 326.57
    assert q.display_change_pct is None
    assert q.prev_close_price == 326.57
    assert q.prev_close_change_pct == -0.34


def test_overnight_accepts_overnight_or_same_day_post():
    now = datetime(2026, 12, 17, 21, 30, tzinfo=ET)  # Thu 21:30 ET
    doc_on = _sample_doc(ext_session="overnight", ext_price=328.0, ext_change_pct=0.44)
    q_on = resolve_quote_dto(doc_on, now)
    assert q_on.session == "overnight"
    assert q_on.ext_label == "夜盘"
    assert q_on.has_ext is True
    assert q_on.display_price == 328.0
    assert q_on.display_change_pct == 0.44

    doc_post = _sample_doc(ext_session="post", ext_price=327.1, ext_change_pct=0.16)
    q_post = resolve_quote_dto(doc_post, now)
    assert q_post.has_ext is True
    assert q_post.display_price == 327.1
    assert q_post.display_change_pct == 0.16


def test_weekend_closed_shows_last_regular_close():
    now = datetime(2026, 12, 19, 12, 0, tzinfo=ET)  # Sat 12:00 ET
    doc = _sample_doc(
        ext_session="post",
        ext_price=327.1,
        ext_change_pct=0.16,
        quote_date="2026-12-18",
    )
    q = resolve_quote_dto(doc, now)
    assert q.session == "closed"
    assert q.is_regular is False
    assert q.ext_session is None
    assert q.ext_label is None
    assert q.has_ext is False
    assert q.is_close_fallback is False
    assert q.display_price == 326.57
    assert q.display_change_pct == -0.34
    assert q.prev_close_price == 326.57
    assert q.prev_close_change_pct == -0.34


def test_ext_quote_reg_price_aligns_prev_close_over_stale_yahoo_bar():
    # Reproduces TWST 2026-12-17: Yahoo 1d bar for 12/17 was NaN so snapshot stayed at
    # 12/16 (115.91 +14.38%), while CNBC carried 12/17 post 124.34 (+1.67%) + reg 122.30 (+5.51%).
    now = datetime(2026, 12, 18, 0, 18, tzinfo=ET)
    doc = {
        "symbol": "TWST",
        "quote": {"price": 115.91, "change_pct": 14.38},
        "ext_quote": {
            "session": "post",
            "price": 124.34,
            "change_pct": 1.67,
            "quote_date": "2026-12-17",
            "reg_price": 122.30,
            "reg_change_pct": 5.51,
        },
    }
    q = resolve_quote_dto(doc, now)
    assert q.session == "overnight"
    assert q.has_ext is True
    assert q.display_price == 124.34
    assert q.display_change_pct == 1.67
    assert q.prev_close_price == 122.30
    assert q.prev_close_change_pct == 5.51
