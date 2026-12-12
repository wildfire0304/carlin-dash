from dataclasses import dataclass

import httpx
import structlog

logger = structlog.get_logger(__name__)

CNN_FG_URL = "https://production.dataviz.cnn.io/index/fearandgreed/graphdata"


@dataclass(frozen=True, slots=True)
class CnnFearGreed:
    score: float
    rating: str
    previous_close: float | None
    previous_1_week: float | None
    previous_1_month: float | None


class CnnSentimentProvider:
    """Optional CNN Fear & Greed fetcher for side-by-side comparison."""

    async def fetch(self) -> CnnFearGreed | None:
        headers = {
            "User-Agent": (
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
            ),
            "Accept": "application/json",
            "Referer": "https://www.cnn.com/markets/fear-and-greed",
        }
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                resp = await client.get(CNN_FG_URL, headers=headers)
                resp.raise_for_status()
                fg = resp.json().get("fear_and_greed", {})
                score = fg.get("score")
                if score is None:
                    return None
                return CnnFearGreed(
                    score=round(float(score), 1),
                    rating=str(fg.get("rating", "")),
                    previous_close=(
                        round(float(fg["previous_close"]), 1)
                        if fg.get("previous_close") is not None
                        else None
                    ),
                    previous_1_week=(
                        round(float(fg["previous_1_week"]), 1)
                        if fg.get("previous_1_week") is not None
                        else None
                    ),
                    previous_1_month=(
                        round(float(fg["previous_1_month"]), 1)
                        if fg.get("previous_1_month") is not None
                        else None
                    ),
                )
        except Exception as exc:
            logger.warning("cnn.fetch_failed", error=str(exc))
            return None
