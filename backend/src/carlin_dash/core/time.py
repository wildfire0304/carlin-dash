from datetime import UTC, datetime


def utc_now() -> datetime:
    """Return a timezone-aware UTC timestamp. All persisted timestamps MUST be UTC."""
    return datetime.now(tz=UTC)


def ensure_utc(dt: datetime) -> datetime:
    """Normalize any datetime to timezone-aware UTC."""
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)
