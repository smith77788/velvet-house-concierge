"""
API Worker — idempotent HTTP client for external API calls.

Kill-switch checked before every request.
Idempotency keys prevent duplicate calls on retry.
"""
from __future__ import annotations

import logging
import os
from typing import Any

import httpx

from core.enums import KillSwitchState
from idempotency import IdempotencyState, IdempotencyStore
from kill_switch import KillSwitchClient

log = logging.getLogger(__name__)


class APIWorker:
    def __init__(self) -> None:
        redis_url = os.environ.get("REDIS_URL", "redis://localhost:6379/0")
        self._kill_switch = KillSwitchClient(redis_url)
        self._idem = IdempotencyStore(redis_url)

    async def start(self) -> None:
        await self._kill_switch.connect()
        await self._idem.connect()

    async def stop(self) -> None:
        await self._kill_switch.close()
        await self._idem.close()

    async def request(
        self,
        method: str,
        url: str,
        *,
        headers: dict[str, str] | None = None,
        json: Any = None,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        state = await self._kill_switch.check()
        if state != KillSwitchState.ACTIVE:
            return {"error": f"Kill switch {state.value}"}

        # Check idempotency if key provided
        if idempotency_key:
            idem_state, result = await self._idem.check(idempotency_key)
            if idem_state == IdempotencyState.DONE:
                return {"cached": True, "result": result}
            if idem_state == IdempotencyState.PROCESSING:
                return {"status": "processing"}
            await self._idem.mark_processing(idempotency_key)

        try:
            async with httpx.AsyncClient(timeout=30.0) as client:
                resp = await client.request(
                    method, url, headers=headers, json=json
                )
                result = {
                    "status_code": resp.status_code,
                    "body": resp.text[:10_000],  # cap response size
                }
                if idempotency_key:
                    await self._idem.mark_done(idempotency_key, result)
                return result
        except Exception as exc:
            log.error("API request failed %s %s: %s", method, url, exc)
            if idempotency_key:
                await self._idem.clear(idempotency_key)
            return {"error": str(exc)}
