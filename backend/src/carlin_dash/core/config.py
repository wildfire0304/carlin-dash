from functools import lru_cache
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Typed runtime configuration loaded from environment variables."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "Carlin-Dash"
    app_env: Literal["development", "production", "test"] = "development"
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR"] = "INFO"

    # HTTP & Security
    api_prefix: str = "/api/v1"
    cors_origins: list[str] = Field(default_factory=lambda: ["http://localhost:5173"])
    jwt_secret: str = "change-me-in-production"
    session_cookie_name: str = "carlin_session"
    session_ttl_days: int = 7
    cookie_secure: bool | None = None
    bootstrap_admin_username: str = ""
    bootstrap_admin_password: str = ""
    davi_webhook_secret: str = ""
    wire_webhook_secret: str = ""
    public_base_url: str = ""
    frontend_dist_dir: str = ""

    # MongoDB
    mongo_uri: str = "mongodb://localhost:27017"
    mongo_db_name: str = "carlin_dash"

    # External Providers (Optional in Phase 0/1)
    fred_api_key: str = ""
    sec_user_agent: str = "CarlinDash/0.1 (contact@example.com)"
    fmp_api_key: str = ""
    llm_api_base: str = ""
    llm_api_key: str = ""
    llm_model: str = ""

    # Moomoo Cloud WebSocket Quote API (Ed25519 API Key auth)
    moomoo_api_key: str = ""
    moomoo_private_key: str = ""
    moomoo_private_key_path: str = ""


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
