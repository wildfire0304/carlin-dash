"""Zero-cost yfinance financials & EPS surprise provider for /stock/:symbol Tab 2."""

from __future__ import annotations

import asyncio
import math
from typing import Any

import pandas as pd
import yfinance as yf


def _clean_num(val: Any) -> float | None:
    if val is None:
        return None
    try:
        f = float(val)
    except (TypeError, ValueError):
        return None
    if math.isnan(f) or math.isinf(f):
        return None
    return f


def _col_label(col: Any) -> str:
    if hasattr(col, "strftime"):
        return str(col.strftime("%Y-%m-%d"))
    return str(col)[:10]


def _extract_rows(
    df: pd.DataFrame | None,
    row_specs: list[tuple[tuple[str, ...] | str, str]],
    max_periods: int = 8,
) -> tuple[list[str], list[dict[str, Any]]]:
    if df is None or df.empty:
        return [], []
    cols = list(df.columns)[:max_periods]
    periods = [_col_label(c) for c in cols]
    rows: list[dict[str, Any]] = []
    for keys, label_cn in row_specs:
        candidates = (keys,) if isinstance(keys, str) else keys
        matched_key = next((k for k in candidates if k in df.index), None)
        if matched_key is None:
            continue
        series = df.loc[matched_key]
        values = [_clean_num(series.iloc[i]) for i in range(len(cols))]
        if all(v is None for v in values):
            continue
        rows.append({"key": matched_key, "label_cn": label_cn, "values": values})
    if not rows:
        return [], []
    # Drop trailing/empty period columns where every extracted row is None
    keep_indices = [
        idx for idx in range(len(periods)) if any(r["values"][idx] is not None for r in rows)
    ]
    if len(keep_indices) < len(periods):
        periods = [periods[idx] for idx in keep_indices]
        for r in rows:
            r["values"] = [r["values"][idx] for idx in keep_indices]
    return periods, rows


_INCOME_SPECS: list[tuple[tuple[str, ...] | str, str]] = [
    (("Total Revenue", "Operating Revenue"), "营业总收入"),
    (("Cost Of Revenue", "Reconciled Cost Of Revenue"), "营业成本"),
    ("Gross Profit", "毛利润"),
    ("Operating Expense", "营业费用"),
    (("Operating Income", "Total Operating Income As Reported"), "营业利润"),
    ("Net Income", "净利润"),
    (("EBITDA", "Normalized EBITDA"), "EBITDA"),
    ("Diluted EPS", "稀释每股收益 (EPS)"),
]

_BALANCE_SPECS: list[tuple[tuple[str, ...] | str, str]] = [
    ("Total Assets", "总资产"),
    ("Current Assets", "流动资产"),
    ("Cash And Cash Equivalents", "现金及现金等价物"),
    ("Total Liabilities Net Minority Interest", "总负债"),
    ("Current Liabilities", "流动负债"),
    ("Total Debt", "总有息债务"),
    ("Stockholders Equity", "股东权益"),
]

_CASHFLOW_SPECS: list[tuple[tuple[str, ...] | str, str]] = [
    ("Operating Cash Flow", "经营活动现金流"),
    ("Capital Expenditure", "资本开支 (CapEx)"),
    ("Free Cash Flow", "自由现金流 (FCF)"),
    ("Investing Cash Flow", "投资活动现金流"),
    ("Financing Cash Flow", "筹资活动现金流"),
]


def _extract_eps_quarters(ticker: yf.Ticker) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    try:
        df = ticker.get_earnings_dates(limit=12)
    except Exception:
        df = None
    if df is None or df.empty:
        return out

    for idx, row in df.iterrows():
        dt_str = _col_label(idx)
        est = _clean_num(row.get("EPS Estimate"))
        act = _clean_num(row.get("Reported EPS"))
        surp = _clean_num(row.get("Surprise(%)"))
        if est is not None and act is not None and abs(est) > 1e-9:
            surp = round(((act - est) / abs(est)) * 100.0, 2)
        elif surp is not None:
            surp = round(surp, 2)

        if act is None:
            status = "upcoming"
        elif est is None:
            status = "reported"
        elif act > est + 1e-6:
            status = "beat"
        elif act < est - 1e-6:
            status = "miss"
        else:
            status = "meet"

        out.append(
            {
                "date": dt_str,
                "eps_estimate": round(est, 3) if est is not None else None,
                "eps_actual": round(act, 3) if act is not None else None,
                "surprise_pct": surp,
                "status": status,
            }
        )
    # Sort descending by date and keep latest 10 (including upcoming if any)
    out.sort(key=lambda x: str(x["date"]), reverse=True)
    return out[:10]


def _extract_revenue_margins(
    q_inc: pd.DataFrame | None,
) -> list[dict[str, Any]]:
    if q_inc is None or q_inc.empty:
        return []
    cols = list(q_inc.columns)[:8]
    points: list[dict[str, Any]] = []
    def _val_at(row_names: tuple[str, ...] | str, col_idx: int) -> float | None:
        candidates = (row_names,) if isinstance(row_names, str) else row_names
        for row_name in candidates:
            if row_name in q_inc.index:
                val = _clean_num(q_inc.loc[row_name].iloc[col_idx])
                if val is not None:
                    return val
        return None

    for i in reversed(range(len(cols))):
        c = cols[i]
        rev = _val_at(("Total Revenue", "Operating Revenue"), i)
        gp = _val_at("Gross Profit", i)
        oi = _val_at(("Operating Income", "Total Operating Income As Reported"), i)
        ni = _val_at("Net Income", i)
        if rev is None and ni is None:
            continue
        gm = round((gp / rev) * 100.0, 2) if (gp is not None and rev and rev > 0) else None
        om = round((oi / rev) * 100.0, 2) if (oi is not None and rev and rev > 0) else None
        nm = round((ni / rev) * 100.0, 2) if (ni is not None and rev and rev > 0) else None
        points.append(
            {
                "period": _col_label(c),
                "revenue": rev,
                "net_income": ni,
                "gross_margin_pct": gm,
                "operating_margin_pct": om,
                "net_margin_pct": nm,
            }
        )
    return points


def _fetch_financials_sync(symbol: str) -> dict[str, Any]:
    ticker = yf.Ticker(symbol)
    q_inc = getattr(ticker, "quarterly_income_stmt", None)
    a_inc = getattr(ticker, "income_stmt", None)
    q_bal = getattr(ticker, "quarterly_balance_sheet", None)
    a_bal = getattr(ticker, "balance_sheet", None)
    q_cf = getattr(ticker, "quarterly_cashflow", None)
    a_cf = getattr(ticker, "cashflow", None)

    q_inc_p, q_inc_r = _extract_rows(q_inc, _INCOME_SPECS)
    a_inc_p, a_inc_r = _extract_rows(a_inc, _INCOME_SPECS)
    q_bal_p, q_bal_r = _extract_rows(q_bal, _BALANCE_SPECS)
    a_bal_p, a_bal_r = _extract_rows(a_bal, _BALANCE_SPECS)
    q_cf_p, q_cf_r = _extract_rows(q_cf, _CASHFLOW_SPECS)
    a_cf_p, a_cf_r = _extract_rows(a_cf, _CASHFLOW_SPECS)

    return {
        "symbol": symbol,
        "eps_quarters": _extract_eps_quarters(ticker),
        "revenue_trend": _extract_revenue_margins(q_inc),
        "quarterly": {
            "income_periods": q_inc_p,
            "income_rows": q_inc_r,
            "balance_periods": q_bal_p,
            "balance_rows": q_bal_r,
            "cashflow_periods": q_cf_p,
            "cashflow_rows": q_cf_r,
        },
        "annual": {
            "income_periods": a_inc_p,
            "income_rows": a_inc_r,
            "balance_periods": a_bal_p,
            "balance_rows": a_bal_r,
            "cashflow_periods": a_cf_p,
            "cashflow_rows": a_cf_r,
        },
    }


async def fetch_yfinance_financials(symbol: str) -> dict[str, Any]:
    """Fetch EPS surprises, margin trends, and 3 financial statements via yfinance."""
    return await asyncio.to_thread(_fetch_financials_sync, symbol.strip().upper())
