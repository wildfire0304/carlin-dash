import csv
import io
from dataclasses import dataclass

import httpx
import structlog

logger = structlog.get_logger(__name__)

FRED_CSV_URL = "https://fred.stlouisfed.org/graph/fredgraph.csv"


@dataclass(frozen=True, slots=True)
class MacroMetric:
    series_id: str
    label_cn: str
    obs_date: str
    value: float
    display_value: str
    delta: float | None
    delta_display: str
    unit: str


FRED_SERIES_SPEC: list[tuple[str, str, str, bool]] = [
    # (series_id, label_cn, unit, compute_yoy_from_index)
    ("DGS10", "10年期美债收益率", "%", False),
    ("DFF", "联邦基金利率", "%", False),
    ("CPIAUCSL", "CPI 同比", "%", True),
    ("UNRATE", "美国失业率", "%", False),
    ("BAMLH0A0HYM2", "高收益债利差", "%", False),
    ("UMCSENT", "密歇根消费者信心", "", False),
]


class FredMacroProvider:
    """Zero-key FRED public CSV fetcher for macro indicators & HY OAS history."""

    async def _fetch_series_points(
        self, client: httpx.AsyncClient, series_id: str
    ) -> list[tuple[str, float]]:
        resp = await client.get(FRED_CSV_URL, params={"id": series_id})
        resp.raise_for_status()
        reader = csv.reader(io.StringIO(resp.text))
        next(reader, None)  # header
        points: list[tuple[str, float]] = []
        for row in reader:
            if len(row) < 2 or not row[1] or row[1] == ".":
                continue
            try:
                points.append((row[0], float(row[1])))
            except ValueError:
                continue
        return points

    async def fetch_macro_bundle(self) -> tuple[list[MacroMetric], list[float]]:
        """Return (6 core macro metrics, last 260 HY OAS values for sentiment)."""
        metrics: list[MacroMetric] = []
        hy_oas_history: list[float] = []

        async with httpx.AsyncClient(timeout=15.0, follow_redirects=True) as client:
            for series_id, label_cn, unit, is_yoy_index in FRED_SERIES_SPEC:
                try:
                    pts = await self._fetch_series_points(client, series_id)
                    if not pts:
                        continue

                    if series_id == "BAMLH0A0HYM2":
                        hy_oas_history = [v for _, v in pts[-260:]]

                    obs_date, latest_raw = pts[-1]
                    delta: float | None
                    if is_yoy_index and len(pts) >= 14:
                        yoy_now = ((pts[-1][1] / pts[-13][1]) - 1.0) * 100.0
                        yoy_prev = ((pts[-2][1] / pts[-14][1]) - 1.0) * 100.0
                        val = round(yoy_now, 2)
                        delta = round(yoy_now - yoy_prev, 2)
                    else:
                        val = round(latest_raw, 2)
                        prev_val = pts[-2][1] if len(pts) >= 2 else None
                        delta = round(val - prev_val, 2) if prev_val is not None else None

                    sign = "+" if (delta is not None and delta > 0) else ""
                    delta_display = f"{sign}{delta:.2f}{unit}" if delta is not None else "—"
                    metrics.append(
                        MacroMetric(
                            series_id=series_id,
                            label_cn=label_cn,
                            obs_date=obs_date,
                            value=val,
                            display_value=f"{val:.2f}{unit}",
                            delta=delta,
                            delta_display=delta_display,
                            unit=unit,
                        )
                    )
                except Exception as exc:
                    logger.warning("fred.series_failed", series_id=series_id, error=str(exc))

        logger.info("fred.bundle_fetched", metrics=len(metrics), hy_oas_pts=len(hy_oas_history))
        return metrics, hy_oas_history
