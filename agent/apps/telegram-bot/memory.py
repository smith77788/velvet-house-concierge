"""
Semantic memory — pgvector storage + retrieval.

Stores conversation exchanges as embeddings; retrieves relevant past context
when building the LLM prompt. Falls back gracefully if no embedding model
is configured (bot still works, just without long-term semantic recall).
"""
from __future__ import annotations

import json
import logging
from typing import Any

import asyncpg

log = logging.getLogger(__name__)

_CREATE_TABLES = """
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS memory_embeddings (
    id          BIGSERIAL PRIMARY KEY,
    chat_id     BIGINT NOT NULL,
    content     TEXT NOT NULL,
    summary     TEXT,
    embedding   vector(1536),
    source_type TEXT NOT NULL DEFAULT 'conversation',
    metadata    JSONB NOT NULL DEFAULT '{}',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_memory_chat ON memory_embeddings (chat_id, created_at DESC);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_indexes
        WHERE indexname = 'idx_memory_hnsw'
    ) THEN
        CREATE INDEX idx_memory_hnsw
            ON memory_embeddings USING hnsw (embedding vector_cosine_ops)
            WITH (m = 16, ef_construction = 64);
    END IF;
END $$;
"""


async def setup_memory_db(pool: asyncpg.Pool) -> bool:
    """Create tables. Returns True if vector extension is available."""
    try:
        async with pool.acquire() as conn:
            await conn.execute(_CREATE_TABLES)
        log.info("Memory DB (pgvector) ready")
        return True
    except Exception as exc:
        log.warning("pgvector not available — running without semantic memory: %s", exc)
        return False


async def store_memory(
    pool: asyncpg.Pool,
    *,
    chat_id: int,
    content: str,
    embedding: list[float] | None,
    summary: str | None = None,
    metadata: dict[str, Any] | None = None,
) -> None:
    """Store a conversation exchange in memory."""
    try:
        async with pool.acquire() as conn:
            await conn.execute(
                """
                INSERT INTO memory_embeddings
                    (chat_id, content, summary, embedding, metadata)
                VALUES ($1, $2, $3, $4::vector, $5::jsonb)
                """,
                chat_id,
                content,
                summary,
                embedding,
                json.dumps(metadata or {}),
            )
    except Exception as exc:
        log.warning("Failed to store memory: %s", exc)


async def retrieve_relevant(
    pool: asyncpg.Pool,
    *,
    chat_id: int,
    query_embedding: list[float],
    limit: int = 3,
    similarity_threshold: float = 0.75,
) -> list[str]:
    """Return relevant past context snippets for the current query."""
    try:
        async with pool.acquire() as conn:
            rows = await conn.fetch(
                """
                SELECT content, 1 - (embedding <=> $1::vector) AS similarity
                FROM memory_embeddings
                WHERE chat_id = $2
                  AND embedding IS NOT NULL
                  AND 1 - (embedding <=> $1::vector) >= $3
                ORDER BY embedding <=> $1::vector
                LIMIT $4
                """,
                query_embedding,
                chat_id,
                similarity_threshold,
                limit,
            )
        return [r["content"] for r in rows]
    except Exception as exc:
        log.debug("Memory retrieval failed (non-fatal): %s", exc)
        return []
