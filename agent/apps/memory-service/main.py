"""
Memory Service — 4-tier memory: Hot (Redis) → Warm (PostgreSQL+pgvector) → Cold → Glacier.

Phase 0: Hot + Warm tiers implemented.
Phase 1: Cold archiving + UKG federated graph query layer.
"""
from __future__ import annotations

import logging
import os
from contextlib import asynccontextmanager
from typing import Any

import asyncpg
import redis.asyncio as aioredis
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

log = logging.getLogger(__name__)

_pool: asyncpg.Pool | None = None
_redis: aioredis.Redis | None = None


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _pool, _redis
    _pool = await asyncpg.create_pool(
        os.environ.get("KNOWLEDGE_DB_DSN", ""), min_size=2, max_size=10
    )
    _redis = aioredis.from_url(
        os.environ.get("REDIS_URL", "redis://localhost:6379/0"), decode_responses=True
    )
    log.info("Memory Service ready")
    yield
    if _pool:
        await _pool.close()
    if _redis:
        await _redis.aclose()


app = FastAPI(title="Memory Service", lifespan=lifespan)


class StoreRequest(BaseModel):
    content: str
    source_type: str = "conversation"
    source_id: str | None = None
    metadata: dict[str, Any] = {}
    embedding: list[float] | None = None  # caller provides embedding


class SearchRequest(BaseModel):
    query_embedding: list[float]
    limit: int = 5
    source_type: str | None = None


@app.post("/store")
async def store(req: StoreRequest) -> dict[str, str]:
    if _pool is None:
        raise HTTPException(503, "DB not ready")
    # Hot tier: store recent content key in Redis (last 100 items)
    if _redis:
        await _redis.lpush("memory:recent", req.content[:500])
        await _redis.ltrim("memory:recent", 0, 99)

    # Warm tier: store with embedding in pgvector
    if req.embedding:
        async with _pool.acquire() as conn:
            row = await conn.fetchrow(
                """INSERT INTO embeddings (content, embedding, source_type, source_id, metadata)
                   VALUES ($1, $2::vector, $3, $4, $5::jsonb) RETURNING id""",
                req.content,
                req.embedding,
                req.source_type,
                req.source_id,
                str(req.metadata),
            )
            return {"id": str(row["id"])}

    return {"id": "hot-only"}


@app.post("/search")
async def search(req: SearchRequest) -> list[dict[str, Any]]:
    if _pool is None:
        raise HTTPException(503, "DB not ready")
    query = """
        SELECT id, content, source_type, source_id, metadata,
               1 - (embedding <=> $1::vector) AS similarity
        FROM embeddings
        WHERE ($2::text IS NULL OR source_type = $2)
        ORDER BY embedding <=> $1::vector
        LIMIT $3
    """
    async with _pool.acquire() as conn:
        rows = await conn.fetch(query, req.query_embedding, req.source_type, req.limit)
    return [dict(r) for r in rows]


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}
