"""
Strategic Executive — top-level goal understanding and priority engine.

Receives high-level goals from Telegram bot, decomposes them into tasks,
assigns risk levels, and routes to Agent Orchestrator.
"""
from __future__ import annotations

import logging
import os
from contextlib import asynccontextmanager
from typing import Any

import httpx
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

from core.enums import KillSwitchState, RiskLevel
from kill_switch import KillSwitchClient

log = logging.getLogger(__name__)

_kill_switch: KillSwitchClient | None = None


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _kill_switch
    _kill_switch = KillSwitchClient(os.environ.get("REDIS_URL", "redis://localhost:6379/0"))
    await _kill_switch.connect()
    log.info("Strategic Executive ready")
    yield
    if _kill_switch:
        await _kill_switch.close()


app = FastAPI(title="Strategic Executive", lifespan=lifespan)

LLM_GATEWAY_URL = os.environ.get("LLM_GATEWAY_URL", "http://llm-gateway:8000")
ORCHESTRATOR_URL = os.environ.get("ORCHESTRATOR_URL", "http://agent-orchestrator:8002")


class GoalRequest(BaseModel):
    goal: str
    context: dict[str, Any] = {}
    chat_id: int | None = None


class TaskSpec(BaseModel):
    title: str
    description: str
    risk_level: RiskLevel = RiskLevel.LOW
    worker_type: str = "API"


@app.post("/submit-goal")
async def submit_goal(req: GoalRequest) -> dict[str, Any]:
    state = await _kill_switch.check()
    if state != KillSwitchState.ACTIVE:
        raise HTTPException(503, f"System halted: {state.value}")

    # Use LLM Gateway to decompose goal into tasks
    async with httpx.AsyncClient(timeout=30.0) as client:
        try:
            resp = await client.post(
                f"{LLM_GATEWAY_URL}/complete",
                json={
                    "messages": [{"role": "user", "content": (
                        f"Decompose this goal into 1-5 concrete tasks. "
                        f"For each task, specify: title, description, risk_level (LOW/MEDIUM/HIGH/CRITICAL), "
                        f"worker_type (BROWSER/TERMINAL/API). "
                        f"Respond as JSON array.\n\nGoal: {req.goal}"
                    )}],
                    "system": "You are a task decomposition engine. Output only valid JSON.",
                    "max_tokens": 1024,
                },
            )
            resp.raise_for_status()
            llm_output = resp.json()["content"]
        except Exception as exc:
            log.error("LLM call failed: %s", exc)
            raise HTTPException(502, f"Goal decomposition failed: {exc}") from exc

    return {"goal": req.goal, "llm_plan": llm_output, "status": "planned"}


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}
