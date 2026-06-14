"""
Conversation persistence layer — PostgreSQL.

Stores every message and session; survives bot restarts.
Daily cost is persisted here so it survives process restarts.
"""
from __future__ import annotations

import json
import logging
from typing import Any

import asyncpg

log = logging.getLogger(__name__)

_CREATE_TABLES = """
CREATE TABLE IF NOT EXISTS sessions (
    chat_id     BIGINT PRIMARY KEY,
    user_id     BIGINT NOT NULL,
    username    TEXT,
    first_name  TEXT,
    state       JSONB NOT NULL DEFAULT '{}',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS messages (
    id          BIGSERIAL PRIMARY KEY,
    chat_id     BIGINT NOT NULL,
    role        TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content     TEXT NOT NULL,
    metadata    JSONB NOT NULL DEFAULT '{}',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_messages_chat_created
    ON messages (chat_id, created_at DESC);

CREATE TABLE IF NOT EXISTS cost_ledger (
    id           BIGSERIAL PRIMARY KEY,
    chat_id      BIGINT,
    model        TEXT NOT NULL,
    input_tokens  INT NOT NULL DEFAULT 0,
    output_tokens INT NOT NULL DEFAULT 0,
    cost_usd     NUMERIC(10,6) NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cost_created ON cost_ledger (created_at DESC);
"""


async def create_pool(dsn: str) -> asyncpg.Pool:
    pool = await asyncpg.create_pool(dsn, min_size=1, max_size=5)
    async with pool.acquire() as conn:
        await conn.execute(_CREATE_TABLES)
    log.info("DB pool ready")
    return pool


async def upsert_session(
    pool: asyncpg.Pool,
    *,
    chat_id: int,
    user_id: int,
    username: str | None,
    first_name: str | None,
) -> None:
    async with pool.acquire() as conn:
        await conn.execute(
            """
            INSERT INTO sessions (chat_id, user_id, username, first_name, updated_at)
            VALUES ($1, $2, $3, $4, NOW())
            ON CONFLICT (chat_id) DO UPDATE
                SET user_id    = EXCLUDED.user_id,
                    username   = EXCLUDED.username,
                    first_name = EXCLUDED.first_name,
                    updated_at = NOW()
            """,
            chat_id, user_id, username, first_name,
        )


async def save_message(
    pool: asyncpg.Pool,
    *,
    chat_id: int,
    role: str,
    content: str,
    metadata: dict[str, Any] | None = None,
) -> int:
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """
            INSERT INTO messages (chat_id, role, content, metadata)
            VALUES ($1, $2, $3, $4::jsonb)
            RETURNING id
            """,
            chat_id, role, content, json.dumps(metadata or {}),
        )
        return row["id"]


async def load_history(
    pool: asyncpg.Pool,
    chat_id: int,
    limit: int = 20,
) -> list[dict[str, str]]:
    """Return last `limit` user/assistant messages, oldest first."""
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """
            SELECT role, content FROM messages
            WHERE chat_id = $1
              AND role IN ('user', 'assistant')
            ORDER BY created_at DESC
            LIMIT $2
            """,
            chat_id, limit,
        )
    return [{"role": r["role"], "content": r["content"]} for r in reversed(rows)]


async def clear_history(pool: asyncpg.Pool, chat_id: int) -> int:
    async with pool.acquire() as conn:
        result = await conn.execute(
            "DELETE FROM messages WHERE chat_id = $1", chat_id
        )
        count = int(result.split()[-1])
        log.info("Cleared %d messages for chat_id=%s", count, chat_id)
        return count


async def record_cost(
    pool: asyncpg.Pool,
    *,
    chat_id: int,
    model: str,
    input_tokens: int,
    output_tokens: int,
    cost_usd: float,
) -> None:
    """Persist LLM cost to DB so daily totals survive restarts."""
    async with pool.acquire() as conn:
        await conn.execute(
            """
            INSERT INTO cost_ledger
                (chat_id, model, input_tokens, output_tokens, cost_usd)
            VALUES ($1, $2, $3, $4, $5)
            """,
            chat_id, model, input_tokens, output_tokens, cost_usd,
        )


async def load_daily_cost(pool: asyncpg.Pool) -> float:
    """Sum today's costs from DB — survives restarts."""
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """
            SELECT COALESCE(SUM(cost_usd), 0) AS total
            FROM cost_ledger
            WHERE created_at >= CURRENT_DATE
            """,
        )
        return float(row["total"])
