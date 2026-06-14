"""
Append-only audit log. No UPDATE or DELETE — only INSERT.
The DB trigger enforces this at the database level as well.
"""
from __future__ import annotations

import json
import logging
from datetime import datetime
from typing import Any

import asyncpg

log = logging.getLogger(__name__)

_INSERT = """
INSERT INTO audit_log (actor_id, action, resource_type, resource_id, payload, risk_level, created_at)
VALUES ($1, $2, $3, $4, $5, $6, $7)
"""


class AuditLogger:
    def __init__(self, pool: asyncpg.Pool) -> None:
        self._pool = pool

    async def log(
        self,
        *,
        actor_id: str,
        action: str,
        resource_type: str,
        resource_id: str,
        payload: dict[str, Any] | None = None,
        risk_level: str = "LOW",
    ) -> None:
        try:
            async with self._pool.acquire() as conn:
                await conn.execute(
                    _INSERT,
                    actor_id,
                    action,
                    resource_type,
                    resource_id,
                    json.dumps(payload or {}),
                    risk_level,
                    datetime.utcnow(),
                )
        except Exception as exc:
            # Audit failures must never silently swallow — escalate to critical log
            log.critical(
                "AUDIT WRITE FAILED — actor=%s action=%s: %s", actor_id, action, exc
            )
            raise
