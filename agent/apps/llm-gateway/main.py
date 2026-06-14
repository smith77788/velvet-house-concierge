"""
LLM Gateway — single entry point for all LLM calls in the system.

Responsibilities:
- Kill-switch check before every call
- Context budget enforcement
- Cost tracking with hard limit enforcement
- Provider fallback: Claude → GPT-4o
- Audit logging of all LLM calls
"""
from __future__ import annotations

import logging
import os
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

from context_budget import ContextBudget
from cost import CostLimitExceeded, CostTracker
from kill_switch import KillSwitchClient
from core.enums import KillSwitchState
from providers import AnthropicProvider, LLMResponse, OpenAIProvider

log = logging.getLogger(__name__)

_kill_switch: KillSwitchClient | None = None
_cost_tracker: CostTracker | None = None
_primary: AnthropicProvider | None = None
_fallback: OpenAIProvider | None = None


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _kill_switch, _cost_tracker, _primary, _fallback
    redis_url = os.environ["REDIS_URL"]

    _kill_switch = KillSwitchClient(redis_url)
    await _kill_switch.connect()

    _cost_tracker = CostTracker(
        redis_url,
        daily_hard_limit=float(os.environ.get("COST_DAILY_HARD_LIMIT_USD", "20")),
        hourly_soft_limit=float(os.environ.get("COST_HOURLY_SOFT_LIMIT_USD", "5")),
    )
    await _cost_tracker.connect()

    anthropic_key = os.environ.get("ANTHROPIC_API_KEY", "")
    openai_key = os.environ.get("OPENAI_API_KEY", "")

    if anthropic_key:
        _primary = AnthropicProvider(anthropic_key)
    if openai_key:
        _fallback = OpenAIProvider(openai_key)

    log.info(
        "LLM Gateway ready — primary=%s fallback=%s",
        "claude-sonnet-4-6" if _primary else "none",
        "gpt-4o" if _fallback else "none",
    )
    yield
    if _kill_switch:
        await _kill_switch.close()
    if _cost_tracker:
        await _cost_tracker.close()


app = FastAPI(title="LLM Gateway", lifespan=lifespan)


class CompletionRequest(BaseModel):
    messages: list[dict[str, str]]
    system: str | None = None
    max_tokens: int = 4096
    temperature: float = 0.7
    task_id: str | None = None


class CompletionResponse(BaseModel):
    content: str
    model: str
    input_tokens: int
    output_tokens: int
    cost_usd: float


@app.post("/complete", response_model=CompletionResponse)
async def complete(req: CompletionRequest) -> CompletionResponse:
    # 1. Kill-switch check — fail-safe
    state = await _kill_switch.check()
    if state != KillSwitchState.ACTIVE:
        raise HTTPException(503, f"Kill switch is {state.value} — all LLM calls blocked")

    # 2. Select provider
    provider = _primary or _fallback
    if provider is None:
        raise HTTPException(503, "No LLM provider configured")

    # 3. Context budget
    budget = ContextBudget(provider.model_id, req.max_tokens)
    budget_result = budget.check(req.messages, req.system)
    if not budget_result.allowed:
        req = req.model_copy(
            update={"messages": budget.trim_messages(req.messages, req.system)}
        )

    # 4. Call primary, fallback on error
    resp: LLMResponse | None = None
    try:
        resp = await provider.complete(
            req.messages, req.system, req.max_tokens, req.temperature
        )
    except Exception as primary_err:
        log.warning("Primary LLM failed (%s), trying fallback: %s", provider.model_id, primary_err)
        if _fallback and provider is not _fallback:
            resp = await _fallback.complete(
                req.messages, req.system, req.max_tokens, req.temperature
            )
        else:
            raise HTTPException(502, f"All LLM providers failed: {primary_err}") from primary_err

    # 5. Cost tracking — may raise CostLimitExceeded
    try:
        await _cost_tracker.record(
            model=resp.model,
            input_tokens=resp.input_tokens,
            output_tokens=resp.output_tokens,
            cost_usd=resp.cost_usd,
            task_id=req.task_id,
        )
    except CostLimitExceeded as exc:
        # Trigger kill switch to halt further spending
        await _kill_switch.set_state(KillSwitchState.INACTIVE, str(exc))
        raise HTTPException(429, str(exc)) from exc

    return CompletionResponse(
        content=resp.content,
        model=resp.model,
        input_tokens=resp.input_tokens,
        output_tokens=resp.output_tokens,
        cost_usd=resp.cost_usd,
    )


@app.get("/health")
async def health() -> dict[str, Any]:
    state = await _kill_switch.check() if _kill_switch else KillSwitchState.KILL_ALL
    daily = await _cost_tracker.get_daily_total() if _cost_tracker else 0.0
    return {
        "status": "ok",
        "kill_switch": state.value,
        "daily_cost_usd": daily,
        "primary": _primary.model_id if _primary else None,
        "fallback": _fallback.model_id if _fallback else None,
    }
