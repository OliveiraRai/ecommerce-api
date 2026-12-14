from functools import lru_cache

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_name: str = "Gamer Store API"
    database_url: str = "postgresql+psycopg://postgres:postgres@localhost:5432/gamer_store"
    customer_session_ttl_seconds: int = Field(default=1800, gt=0)
    customer_remember_session_ttl_seconds: int = Field(default=30 * 24 * 60 * 60, gt=0)
    cors_origins: list[str] = []

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")


@lru_cache
def get_settings() -> Settings:
    return Settings()
