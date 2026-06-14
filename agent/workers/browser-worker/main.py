"""
Browser Worker — Playwright-based web automation with stealth mode.

Phase 0: skeleton with kill-switch gate.
Phase 1: full stealth, verification, screenshot capture.
"""
from __future__ import annotations

import logging
import os
from typing import Any

from core.enums import KillSwitchState
from kill_switch import KillSwitchClient

log = logging.getLogger(__name__)


class BrowserWorker:
    def __init__(self) -> None:
        self._kill_switch = KillSwitchClient(
            os.environ.get("REDIS_URL", "redis://localhost:6379/0")
        )

    async def start(self) -> None:
        await self._kill_switch.connect()

    async def stop(self) -> None:
        await self._kill_switch.close()

    async def navigate(self, url: str, task_id: str | None = None) -> dict[str, Any]:
        state = await self._kill_switch.check()
        if state != KillSwitchState.ACTIVE:
            return {"error": f"Kill switch {state.value}", "url": url}

        # Phase 1: implement Playwright stealth navigation
        log.info("Browser navigate: %s (task=%s)", url, task_id)
        return {"status": "stub", "url": url, "note": "Phase 1 implementation pending"}

    async def extract(self, url: str, selector: str) -> dict[str, Any]:
        state = await self._kill_switch.check()
        if state != KillSwitchState.ACTIVE:
            return {"error": f"Kill switch {state.value}"}
        return {"status": "stub", "selector": selector}
