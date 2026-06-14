"""
Kill-switch client — checked before every agent action.

Fail-safe contract: if Redis is unavailable, returns KILL_ALL.
This ensures the system halts rather than acting without safety checks.
"""
from __future__ import annotations

import logging
from contextlib import suppress

import redis.asyncio as aioredis

from core.enums import KillSwitchState

REDIS_KEY = "agent:kill_switch"
log = logging.getLogger(__name__)


class KillSwitchClient:
    def __init__(self, redis_url: str) -> None:
        self._url = redis_url
        self._client: aioredis.Redis | None = None

    async def connect(self) -> None:
        self._client = aioredis.from_url(self._url, decode_responses=True)

    async def close(self) -> None:
        if self._client:
            with suppress(Exception):
                await self._client.aclose()

    async def check(self) -> KillSwitchState:
        """Return current state. Returns KILL_ALL if Redis is unreachable."""
        if self._client is None:
            log.critical("KillSwitchClient not connected — failing safe: KILL_ALL")
            return KillSwitchState.KILL_ALL
        try:
            raw = await self._client.get(REDIS_KEY)
            if raw is None:
                # Key absent → system was never explicitly killed → ACTIVE
                return KillSwitchState.ACTIVE
            return KillSwitchState(raw)
        except Exception as exc:
            log.critical("Redis unreachable during kill-switch check: %s — KILL_ALL", exc)
            return KillSwitchState.KILL_ALL

    async def set_state(self, state: KillSwitchState, reason: str = "") -> None:
        if self._client is None:
            raise RuntimeError("KillSwitchClient not connected")
        await self._client.set(REDIS_KEY, state.value)
        if reason:
            await self._client.set(f"{REDIS_KEY}:reason", reason)
        log.warning("Kill switch set to %s — %s", state.value, reason)

    async def is_operational(self) -> bool:
        """Convenience: True only when state is ACTIVE."""
        return await self.check() == KillSwitchState.ACTIVE
