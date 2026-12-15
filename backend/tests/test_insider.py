from carlin_dash.domain.insider import InsiderTradeRecord, classify_insider_signals


def _make_trade(
    ext_id: str,
    symbol: str = "NVDA",
    tx_date: str = "2026-12-01",
    insider_name: str = "Jensen Huang",
    title: str = "CEO",
    is_officer: bool = True,
    code: str = "P",
    value_usd: float = 150_000.0,
) -> InsiderTradeRecord:
    return InsiderTradeRecord(
        external_id=ext_id,
        symbol=symbol,
        filing_date=tx_date,
        transaction_date=tx_date,
        insider_name=insider_name,
        insider_title=title,
        is_director=False,
        is_officer=is_officer,
        is_ten_percent_owner=False,
        transaction_code="P" if code == "P" else "S",
        shares=1000.0,
        price=value_usd / 1000.0,
        value_usd=value_usd,
        sec_url="https://www.sec.gov/example",
    )


def test_exec_and_large_buy_tags() -> None:
    trades = [
        _make_trade("1", title="President and CEO", value_usd=1_200_000.0),
        _make_trade(
            "2",
            symbol="AMD",
            title="VP Engineering",
            insider_name="Jane Doe",
            value_usd=120_000.0,
        ),
    ]
    tags = classify_insider_signals(trades)
    assert tags["1"] == ["exec_buy", "large_buy"]
    assert tags["2"] == []


def test_cluster_buy_within_7_days() -> None:
    trades = [
        _make_trade("a", tx_date="2026-12-01", insider_name="Alice", title="Director"),
        _make_trade("b", tx_date="2026-12-03", insider_name="Bob", title="CFO"),
        _make_trade("c", tx_date="2026-12-07", insider_name="Charlie", title="COO"),
        _make_trade("d", tx_date="2026-12-20", insider_name="Dave", title="VP"),
    ]
    tags = classify_insider_signals(trades)
    assert "cluster_buy" in tags["a"]
    assert "cluster_buy" in tags["b"]
    assert "cluster_buy" in tags["c"]
    assert "cluster_buy" not in tags["d"]


def test_sell_does_not_trigger_buy_tags() -> None:
    trades = [
        _make_trade("s1", code="S", title="CEO", value_usd=5_000_000.0),
    ]
    tags = classify_insider_signals(trades)
    assert tags["s1"] == []


def test_cluster_sell_within_7_days() -> None:
    trades = [
        _make_trade("sa", code="S", tx_date="2026-12-01", insider_name="Alice", title="Director"),
        _make_trade("sb", code="S", tx_date="2026-12-02", insider_name="Bob", title="CFO"),
        _make_trade("sc", code="S", tx_date="2026-12-05", insider_name="Charlie", title="COO"),
    ]
    tags = classify_insider_signals(trades)
    assert tags["sa"] == ["cluster_sell"]
    assert tags["sb"] == ["cluster_sell"]
    assert tags["sc"] == ["cluster_sell"]
