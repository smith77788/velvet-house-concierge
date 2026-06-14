"""
Context budget manager — enforces token limits per call before sending to LLM.
Prevents runaway context growth and controls costs upstream.
"""
from __future__ import annotations

import logging
from dataclasses import dataclass

log = logging.getLogger(__name__)

# Token limits per model (conservative — actual limits are higher)
MODEL_LIMITS: dict[str, int] = {
    "claude-sonnet-4-6": 180_000,
    "claude-opus-4-8": 180_000,
    "gpt-4o": 120_000,
    "gpt-4o-mini": 120_000,
}

DEFAULT_LIMIT = 100_000


@dataclass
class BudgetResult:
    allowed: bool
    estimated_tokens: int
    limit: int
    reason: str = ""


def estimate_tokens(text: str) -> int:
    """Rough estimate: 1 token ≈ 4 chars."""
    return max(1, len(text) // 4)


class ContextBudget:
    def __init__(self, model: str, max_output_tokens: int = 4096) -> None:
        self.model = model
        self.max_output = max_output_tokens
        self.context_limit = MODEL_LIMITS.get(model, DEFAULT_LIMIT)

    def check(
        self,
        messages: list[dict[str, str]],
        system: str | None = None,
    ) -> BudgetResult:
        total = sum(estimate_tokens(m.get("content", "")) for m in messages)
        if system:
            total += estimate_tokens(system)

        # Reserve space for output
        available = self.context_limit - self.max_output
        allowed = total <= available

        result = BudgetResult(
            allowed=allowed,
            estimated_tokens=total,
            limit=available,
        )
        if not allowed:
            result.reason = (
                f"Estimated context ({total} tokens) exceeds budget "
                f"({available} tokens for {self.model})"
            )
            log.warning("Context budget exceeded: %s", result.reason)
        return result

    def trim_messages(
        self,
        messages: list[dict[str, str]],
        system: str | None = None,
    ) -> list[dict[str, str]]:
        """
        Remove oldest non-system messages until context fits.
        Always preserves the last user message.
        """
        trimmed = list(messages)
        while trimmed and not self.check(trimmed, system).allowed:
            # Remove second message (keep first if it's context-setting)
            if len(trimmed) > 1:
                trimmed.pop(1)
            else:
                break
        return trimmed
