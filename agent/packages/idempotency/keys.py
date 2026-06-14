"""
Idempotency key store — prevents duplicate execution of the same operation.

Keys live in Redis with a TTL of 24 hours.
Pattern: agent:idem:{key}  → "PROCESSING" | "DONE:{result_json}"
"""
from __future__ import annotations

import json
import logging
from enum import Enum
from typing import Any

import redis.asyncio as aioredis

log = logging.getLogger(__name__)

_PREFIX = "agent:idem:"
_TTL = 86_400  # 24 hours


class IdempotencyState(str, Enum):
    NOT_SEEN = "NOT_SEEN"
    PROCESSING = "PROCESSING"
    DONE = "DONE"


class IdempotencyStore:
    def __init__(self, redis_url: str) -> None:
        self._url = redis_url
        self._client: aioredis.Redis | None = None

    async def connect(self) -> None:
        self._client = aioredis.from_url(self._url, decode_responses=True)

    async def close(self) -> None:
        if self._client:
            await self._client.aclose()

    async def check(self, key: str) -> tuple[IdempotencyState, Any]:
        """Return (state, result). result is None unless state is DONE."""
        if self._client is None:
            raise RuntimeError("IdempotencyStore not connected")
        raw = await self._client.get(f"{_PREFIX}{key}")
        if raw is None:
            return IdempotencyState.NOT_SEEN, None
        if raw == "PROCESSING":
            return IdempotencyState.PROCESSING, None
        if raw.startswith("DONE:"):
            return IdempotencyState.DONE, json.loads(raw[5:])
        return IdempotencyState.NOT_SEEN, None

    async def mark_processing(self, key: str) -> None:
        if self._client is None:
            raise RuntimeError("IdempotencyStore not connected")
        await self._client.set(f"{_PREFIX}{key}", "PROCESSING", ex=_TTL)

    async def mark_done(self, key: str, result: Any) -> None:
        if self._client is None:
            raise RuntimeError("IdempotencyStore not connected")
        await self._client.set(
            f"{_PREFIX}{key}", f"DONE:{json.dumps(result)}", ex=_TTL
        )

    async def clear(self, key: str) -> None:
        if self._client is None:
            raise RuntimeError("IdempotencyStore not connected")
        await self._client.delete(f"{_PREFIX}{key}")
