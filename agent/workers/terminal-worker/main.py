"""
Terminal Worker — sandboxed command execution.

Security: all commands run in Docker-isolated sandbox.
Kill-switch checked before every execution.
Phase 0: skeleton. Phase 1: full sandbox + output capture.
"""
from __future__ import annotations

import logging
import os
from typing import Any

from core.enums import KillSwitchState
from kill_switch import KillSwitchClient

log = logging.getLogger(__name__)

# Commands blocked regardless of autonomy level
_BLOCKED = {"rm -rf /", "dd if=", "mkfs", ":(){:|:&};:"}


class TerminalWorker:
    def __init__(self) -> None:
        self._kill_switch = KillSwitchClient(
            os.environ.get("REDIS_URL", "redis://localhost:6379/0")
        )

    async def start(self) -> None:
        await self._kill_switch.connect()

    async def stop(self) -> None:
        await self._kill_switch.close()

    async def execute(self, command: str, task_id: str | None = None) -> dict[str, Any]:
        state = await self._kill_switch.check()
        if state != KillSwitchState.ACTIVE:
            return {"error": f"Kill switch {state.value}", "command": command}

        # Hard block dangerous commands
        for blocked in _BLOCKED:
            if blocked in command:
                log.critical("BLOCKED dangerous command: %s", command)
                return {"error": "Command blocked by safety policy", "command": command}

        log.info("Terminal execute: %s (task=%s)", command[:100], task_id)
        # Phase 1: implement sandbox execution
        return {"status": "stub", "command": command, "note": "Phase 1 implementation pending"}
