from dataclasses import dataclass
from datetime import date
from typing import Literal

SignalTag = Literal["cluster_buy", "cluster_sell", "exec_buy", "large_buy"]


@dataclass(frozen=True, slots=True)
class InsiderTradeRecord:
    external_id: str
    symbol: str
    filing_date: str
    transaction_date: str
    insider_name: str
    insider_title: str
    is_director: bool
    is_officer: bool
    is_ten_percent_owner: bool
    transaction_code: Literal["P", "S"]
    shares: float
    price: float
    value_usd: float
    sec_url: str


def is_top_exec_title(title: str, is_officer: bool) -> bool:
    """Return True if the insider is a CEO, Chairman, or President."""
    if not is_officer and not title:
        return False
    upper = title.upper()
    keywords = ("CEO", "CHIEF EXECUTIVE", "CHAIR", "PRESIDENT")
    return any(kw in upper for kw in keywords)


def classify_insider_signals(
    trades: list[InsiderTradeRecord],
) -> dict[str, list[SignalTag]]:
    """Compute rule-based anomaly tags (`cluster`, `large_buy`, `exec_buy`)."""
    tags_by_id: dict[str, set[SignalTag]] = {t.external_id: set() for t in trades}

    # 1. large_buy: single-day open-market P buy total >= $1,000,000 per (symbol, transaction_date)
    daily_buy_sum: dict[tuple[str, str], float] = {}
    for t in trades:
        if t.transaction_code == "P":
            key = (t.symbol, t.transaction_date)
            daily_buy_sum[key] = daily_buy_sum.get(key, 0.0) + t.value_usd

    for t in trades:
        if t.transaction_code == "P":
            if daily_buy_sum.get((t.symbol, t.transaction_date), 0.0) >= 1_000_000.0:
                tags_by_id[t.external_id].add("large_buy")
            # 2. exec_buy: CEO / Chairman / President open-market buy >= $100,000
            if t.value_usd >= 100_000.0 and is_top_exec_title(t.insider_title, t.is_officer):
                tags_by_id[t.external_id].add("exec_buy")

    # 3. cluster_buy / cluster_sell: >= 3 distinct insiders trading same direction within 7 days
    by_sym_dir: dict[tuple[str, str], list[tuple[date, InsiderTradeRecord]]] = {}
    for t in trades:
        try:
            dt = date.fromisoformat(t.transaction_date[:10])
        except ValueError:
            continue
        by_sym_dir.setdefault((t.symbol, t.transaction_code), []).append((dt, t))

    for (sym_key, tx_code), group in by_sym_dir.items():
        _ = sym_key
        if len(group) < 3:
            continue
        tag: SignalTag = "cluster_buy" if tx_code == "P" else "cluster_sell"
        for anchor_dt, anchor_trade in group:
            distinct_insiders = {
                rec.insider_name.strip().upper()
                for dt, rec in group
                if abs((dt - anchor_dt).days) <= 7
            }
            if len(distinct_insiders) >= 3:
                tags_by_id[anchor_trade.external_id].add(tag)

    ordered: list[SignalTag] = ["cluster_buy", "exec_buy", "large_buy", "cluster_sell"]
    return {
        ext_id: [tag for tag in ordered if tag in tag_set]
        for ext_id, tag_set in tags_by_id.items()
    }
