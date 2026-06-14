"""
Agent Orchestrator — task lifecycle management and worker dispatch.

Enforces: kill-switch check, idempotency, risk-level approval gates.
"""
from __future__ import annotations

import logging
import os
import uuid
from contextlib import asynccontextmanager
from typing import Any

import asyncpg
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

from core.enums import AutonomyLevel, KillSwitchState, RiskLevel, TaskStatus
from idempotency import IdempotencyState, IdempotencyStore
from kill_switch import KillSwitchClient

log = logging.getLogger(__name__)

_kill_switch: KillSwitchClient | None = None
_idem: IdempotencyStore | None = None
_pool: asyncpg.Pool | None = None


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _kill_switch, _idem, _pool
    redis_url = os.environ.get("REDIS_URL", "redis://localhost:6379/0")

    _kill_switch = KillSwitchClient(redis_url)
    await _kill_switch.connect()

    _idem = IdempotencyStore(redis_url)
    await _idem.connect()

    db_dsn = os.environ.get("OPERATIONAL_DB_DSN", "")
    if db_dsn:
        _pool = await asyncpg.create_pool(db_dsn.replace("+asyncpg", ""), min_size=2, max_size=10)

    log.info("Agent Orchestrator ready")
    yield
    if _kill_switch:
        await _kill_switch.close()
    if _idem:
        await _idem.close()
    if _pool:
        await _pool.close()


app = FastAPI(title="Agent Orchestrator", lifespan=lifespan)

# Map risk level → minimum autonomy level required to auto-execute
_APPROVAL_MATRIX: dict[RiskLevel, AutonomyLevel] = {
    RiskLevel.LOW: AutonomyLevel.SUPERVISED,
    RiskLevel.MEDIUM: AutonomyLevel.SUPERVISED,
    RiskLevel.HIGH: AutonomyLevel.AUTONOMOUS,
    RiskLevel.CRITICAL: None,  # type: ignore[assignment]  # always requires approval
}


class DispatchRequest(BaseModel):
    title: str
    description: str
    risk_level: RiskLevel = RiskLevel.LOW
    worker_type: str = "API"
    payload: dict[str, Any] = {}
    idempotency_key: str | None = None
    autonomy_level: AutonomyLevel = AutonomyLevel.SUPERVISED


@app.post("/dispatch")
async def dispatch(req: DispatchRequest) -> dict[str, Any]:
    # 1. Kill switch
    state = await _kill_switch.check()
    if state != KillSwitchState.ACTIVE:
        raise HTTPException(503, f"Kill switch {state.value}")

    # 2. Idempotency
    ikey = req.idempotency_key or str(uuid.uuid4())
    idem_state, idem_result = await _idem.check(ikey)
    if idem_state == IdempotencyState.DONE:
        return {"status": "already_done", "result": idem_result, "idempotency_key": ikey}
    if idem_state == IdempotencyState.PROCESSING:
        return {"status": "processing", "idempotency_key": ikey}

    # 3. Risk / approval gate
    required_autonomy = _APPROVAL_MATRIX[req.risk_level]
    needs_approval = (
        required_autonomy is None  # CRITICAL always needs approval
        or (req.risk_level == RiskLevel.HIGH and req.autonomy_level != AutonomyLevel.AUTONOMOUS)
    )

    if needs_approval:
        return {
            "status": "awaiting_approval",
            "task_title": req.title,
            "risk_level": req.risk_level.value,
            "idempotency_key": ikey,
        }

    # 4. Mark processing and dispatch
    await _idem.mark_processing(ikey)
    task_id = str(uuid.uuid4())

    log.info("Dispatching task %s: %s [%s]", task_id, req.title, req.risk_level.value)
    # TODO Phase 1: actual worker dispatch via event bus
    result = {"task_id": task_id, "status": TaskStatus.QUEUED.value}
    await _idem.mark_done(ikey, result)

    return result


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}
