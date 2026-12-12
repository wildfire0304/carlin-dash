from enum import StrEnum


class UserRole(StrEnum):
    ADMIN = "admin"
    MEMBER = "member"


class ColorScheme(StrEnum):
    CN = "cn"  # Red up, green down
    US = "us"  # Green up, red down


class TimeHorizon(StrEnum):
    W1 = "1w"
    M1 = "1m"
    M3 = "3m"


class MarketRegime(StrEnum):
    EXTREME_FEAR = "extreme_fear"
    FEAR = "fear"
    NEUTRAL = "neutral"
    GREED = "greed"
    EXTREME_GREED = "extreme_greed"


class JobStatus(StrEnum):
    RUNNING = "running"
    SUCCEEDED = "succeeded"
    FAILED = "failed"
    DEGRADED = "degraded"
