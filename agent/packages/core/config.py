from __future__ import annotations

import os
from dataclasses import dataclass, field

from .enums import AutonomyLevel


@dataclass
class Config:
    # Telegram
    bot_token: str = field(default_factory=lambda: _req("BOT_TOKEN"))
    owner_telegram_id: int = field(
        default_factory=lambda: int(_req("OWNER_TELEGRAM_ID"))
    )

    # LLM
    anthropic_api_key: str = field(
        default_factory=lambda: os.environ.get("ANTHROPIC_API_KEY", "")
    )
    openai_api_key: str = field(
        default_factory=lambda: os.environ.get("OPENAI_API_KEY", "")
    )
    ollama_base_url: str = field(
        default_factory=lambda: os.environ.get("OLLAMA_BASE_URL", "http://localhost:11434")
    )
    primary_model: str = "claude-sonnet-4-6"
    fallback_model: str = "gpt-4o"

    # Operational DB
    operational_db_dsn: str = field(
        default_factory=lambda: _build_dsn("OPERATIONAL_DB", 5432, "agent_ops")
    )

    # Knowledge DB
    knowledge_db_dsn: str = field(
        default_factory=lambda: _build_dsn("KNOWLEDGE_DB", 5433, "agent_knowledge")
    )

    # Redis
    redis_url: str = field(
        default_factory=lambda: _build_redis_url()
    )

    # Cost
    cost_daily_hard_limit_usd: float = field(
        default_factory=lambda: float(os.environ.get("COST_DAILY_HARD_LIMIT_USD", "20.0"))
    )
    cost_hourly_soft_limit_usd: float = field(
        default_factory=lambda: float(os.environ.get("COST_HOURLY_SOFT_LIMIT_USD", "5.0"))
    )

    # Behaviour
    default_autonomy_level: AutonomyLevel = field(
        default_factory=lambda: AutonomyLevel(
            os.environ.get("DEFAULT_AUTONOMY_LEVEL", "SUPERVISED")
        )
    )

    # Runtime
    environment: str = field(
        default_factory=lambda: os.environ.get("ENVIRONMENT", "development")
    )
    log_level: str = field(
        default_factory=lambda: os.environ.get("LOG_LEVEL", "INFO")
    )


def _req(key: str) -> str:
    val = os.environ.get(key, "")
    if not val:
        raise RuntimeError(f"Required env var {key!r} is not set")
    return val


def _build_dsn(prefix: str, default_port: int, default_db: str) -> str:
    host = os.environ.get(f"{prefix}_HOST", "localhost")
    port = os.environ.get(f"{prefix}_PORT", str(default_port))
    name = os.environ.get(f"{prefix}_NAME", default_db)
    user = os.environ.get(f"{prefix}_USER", "agent")
    password = os.environ.get(f"{prefix}_PASSWORD", "")
    return f"postgresql+asyncpg://{user}:{password}@{host}:{port}/{name}"


def _build_redis_url() -> str:
    host = os.environ.get("REDIS_HOST", "localhost")
    port = os.environ.get("REDIS_PORT", "6379")
    password = os.environ.get("REDIS_PASSWORD", "")
    auth = f":{password}@" if password else ""
    return f"redis://{auth}{host}:{port}/0"
