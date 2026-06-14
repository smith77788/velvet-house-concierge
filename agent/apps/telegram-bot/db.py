"""
Conversation persistence layer — PostgreSQL.

Stores every message and session; survives bot restarts.
"""
from __future__ import annotations

import json
import logging
from datetime import datetime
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
    role        TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
    content     TEXT NOT NULL,
    metadata    JSONB NOT NULL DEFAULT '{}',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_messages_chat_created
    ON messages (chat_id, created_at DESC);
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
                SET user_id = EXCLUDED.user_id,
                    username = EXCLUDED.username,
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
    """Return last `limit` messages as list of {role, content} dicts, oldest first."""
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """
            SELECT role, content FROM messages
            WHERE chat_id = $1
            ORDER BY created_at DESC
            LIMIT $2
            """,
            chat_id, limit,
        )
    # reverse so oldest is first (for LLM context)
    return [{"role": r["role"], "content": r["content"]} for r in reversed(rows)]


async def clear_history(pool: asyncpg.Pool, chat_id: int) -> int:
    async with pool.acquire() as conn:
        result = await conn.execute("DELETE FROM messages WHERE chat_id = $1", chat_id)
        count = int(result.split()[-1])
        log.info("Cleared %d messages for chat_id=%s", count, chat_id)
        return count
