"""
Event bus backed by Redis Streams.

Stream name pattern: agent:events:{event_type}
Consumer groups allow multiple services to independently consume events.
"""
from __future__ import annotations

import json
import logging
from collections.abc import AsyncIterator
from typing import Any

import redis.asyncio as aioredis

from core.enums import EventType

log = logging.getLogger(__name__)

STREAM_PREFIX = "agent:events"
MAX_LEN = 10_000  # cap each stream at 10k entries (approximate)


class EventBus:
    def __init__(self, redis_url: str) -> None:
        self._url = redis_url
        self._client: aioredis.Redis | None = None

    async def connect(self) -> None:
        self._client = aioredis.from_url(self._url, decode_responses=True)

    async def close(self) -> None:
        if self._client:
            await self._client.aclose()

    def _stream(self, event_type: EventType) -> str:
        return f"{STREAM_PREFIX}:{event_type.value}"

    async def publish(
        self,
        event_type: EventType,
        payload: dict[str, Any],
        *,
        maxlen: int = MAX_LEN,
    ) -> str:
        if self._client is None:
            raise RuntimeError("EventBus not connected")
        stream = self._stream(event_type)
        msg_id = await self._client.xadd(
            stream,
            {"payload": json.dumps(payload)},
            maxlen=maxlen,
            approximate=True,
        )
        log.debug("Event published: %s → %s", event_type.value, msg_id)
        return msg_id

    async def subscribe(
        self,
        event_type: EventType,
        group: str,
        consumer: str,
        *,
        count: int = 10,
        block_ms: int = 2_000,
    ) -> AsyncIterator[tuple[str, dict[str, Any]]]:
        """Yield (msg_id, payload) from a consumer group."""
        if self._client is None:
            raise RuntimeError("EventBus not connected")
        stream = self._stream(event_type)

        # Create group if missing
        try:
            await self._client.xgroup_create(stream, group, id="0", mkstream=True)
        except aioredis.ResponseError as e:
            if "BUSYGROUP" not in str(e):
                raise

        while True:
            results = await self._client.xreadgroup(
                groupname=group,
                consumername=consumer,
                streams={stream: ">"},
                count=count,
                block=block_ms,
            )
            if not results:
                continue
            for _stream, messages in results:
                for msg_id, data in messages:
                    payload = json.loads(data["payload"])
                    yield msg_id, payload
                    await self._client.xack(stream, group, msg_id)
