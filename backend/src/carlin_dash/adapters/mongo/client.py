import contextlib
from typing import Any

import structlog
from pymongo import ASCENDING, DESCENDING, AsyncMongoClient
from pymongo.asynchronous.database import AsyncDatabase
from pymongo.errors import CollectionInvalid

logger = structlog.get_logger(__name__)

TWO_DAYS_SECONDS = 2 * 24 * 3600
SEVEN_DAYS_SECONDS = 7 * 24 * 3600
THIRTY_DAYS_SECONDS = 30 * 24 * 3600
NINETY_DAYS_SECONDS = 90 * 24 * 3600
ONE_EIGHTY_DAYS_SECONDS = 180 * 24 * 3600


class MongoManager:
    """Lifecycle manager for MongoDB connections, Time Series collections, and indexes."""

    def __init__(self, uri: str, db_name: str) -> None:
        self._uri = uri
        self._db_name = db_name
        self._client: AsyncMongoClient[dict[str, Any]] | None = None

    @property
    def db(self) -> AsyncDatabase[dict[str, Any]]:
        if self._client is None:
            raise RuntimeError("MongoManager is not connected. Call connect() first.")
        return self._client[self._db_name]

    async def connect(self) -> None:
        self._client = AsyncMongoClient(
            self._uri,
            tz_aware=True,
            serverSelectionTimeoutMS=2000,
        )
        await self.ping()
        logger.info("mongo.connected", db_name=self._db_name)

    async def close(self) -> None:
        if self._client is not None:
            await self._client.close()
            self._client = None
            logger.info("mongo.closed")

    async def ping(self) -> bool:
        if self._client is None:
            return False
        await self._client.admin.command("ping")
        return True

    async def ensure_indexes(self) -> None:
        """Idempotently create Time Series collections and core indexes at startup."""
        db = self.db
        existing = set(await db.list_collection_names())

        if "daily_bars" not in existing:
            with contextlib.suppress(CollectionInvalid):
                await db.create_collection(
                    "daily_bars",
                    timeseries={
                        "timeField": "ts",
                        "metaField": "symbol",
                        "granularity": "hours",
                    },
                )

        if "quote_ticks" not in existing:
            with contextlib.suppress(CollectionInvalid):
                await db.create_collection(
                    "quote_ticks",
                    timeseries={
                        "timeField": "ts",
                        "metaField": "symbol",
                        "granularity": "minutes",
                    },
                    expireAfterSeconds=SEVEN_DAYS_SECONDS,
                )

        # Shared market collections
        await db["symbols"].create_index([("symbol", ASCENDING)], unique=True)
        await db["symbols"].create_index([("tier", ASCENDING), ("sector", ASCENDING)])

        await db["market_snapshots"].create_index([("symbol", ASCENDING)], unique=True)
        await db["market_snapshots"].create_index(
            [("sector", ASCENDING), ("market_cap", DESCENDING)]
        )
        await db["market_snapshots"].create_index([("levels.drawdown_52w_pct", ASCENDING)])

        await db["market_sentiment_daily"].create_index([("trade_date", DESCENDING)], unique=True)
        await db["sector_rotation_daily"].create_index(
            [("trade_date", DESCENDING), ("sector_key", ASCENDING), ("horizon", ASCENDING)],
            unique=True,
        )
        await db["insider_trades"].create_index(
            [("source_type", ASCENDING), ("external_id", ASCENDING)], unique=True
        )
        await db["insider_trades"].create_index(
            [("symbol", ASCENDING), ("filing_date", DESCENDING)]
        )
        await db["short_interest_archive"].create_index(
            [("symbol", ASCENDING), ("settlement_date", DESCENDING)], unique=True
        )
        await db["institutional_archive"].create_index(
            [("symbol", ASCENDING), ("report_quarter", DESCENDING)], unique=True
        )
        await db["earnings_archive"].create_index(
            [("symbol", ASCENDING), ("report_date", DESCENDING)], unique=True
        )
        await db["macro_fred_series"].create_index(
            [("series_id", ASCENDING), ("obs_date", DESCENDING)], unique=True
        )
        await db["news_wire"].create_index([("url_hash", ASCENDING)], unique=True)
        await db["news_wire"].create_index([("published_at", DESCENDING)])

        # User-scoped & ops collections
        await db["users"].create_index([("email", ASCENDING)], unique=True)
        await db["users"].create_index([("username", ASCENDING)], unique=True)
        await db["invite_codes"].create_index([("code", ASCENDING)], unique=True)
        await db["user_watchlists"].create_index(
            [("user_id", ASCENDING), ("symbol", ASCENDING)], unique=True
        )
        await db["user_watchlists"].create_index([("symbol", ASCENDING)])
        await db["user_preferences"].create_index([("user_id", ASCENDING)], unique=True)
        await db["alert_rules"].create_index([("enabled", ASCENDING), ("symbol", ASCENDING)])
        await db["alert_rules"].create_index([("user_id", ASCENDING)])
        await db["alert_logs"].create_index(
            [("triggered_at", ASCENDING)], expireAfterSeconds=NINETY_DAYS_SECONDS
        )
        await db["job_runs"].create_index(
            [("started_at", ASCENDING)], expireAfterSeconds=THIRTY_DAYS_SECONDS
        )
        await db["job_runs"].create_index([("job_id", ASCENDING), ("started_at", DESCENDING)])
        await db["intraday_bars"].create_index(
            [("fetched_at", ASCENDING)], expireAfterSeconds=TWO_DAYS_SECONDS
        )
        await db["wire_items"].create_index(
            [("published_at", ASCENDING)], expireAfterSeconds=NINETY_DAYS_SECONDS
        )
        await db["wire_alert_logs"].create_index(
            [("created_at", ASCENDING)], expireAfterSeconds=THIRTY_DAYS_SECONDS
        )
        await db["calendar_events"].create_index(
            [("synced_at", ASCENDING)], expireAfterSeconds=ONE_EIGHTY_DAYS_SECONDS
        )
        await db["calendar_macro_events"].create_index(
            [("synced_at", ASCENDING)], expireAfterSeconds=ONE_EIGHTY_DAYS_SECONDS
        )
        await db["davi_cards"].create_index([("id", ASCENDING)], unique=True)
        await db["davi_cards"].create_index([("id", DESCENDING)])
        await db["davi_cards"].create_index([("tickers", ASCENDING), ("id", DESCENDING)])

        logger.info("mongo.indexes_ensured")
