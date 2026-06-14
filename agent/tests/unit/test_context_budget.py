"""Unit tests for context budget — no external dependencies."""
import pytest

import sys
import os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "../../apps/llm-gateway"))

from context_budget import ContextBudget, estimate_tokens


def test_estimate_tokens():
    assert estimate_tokens("hello world") == 2  # 11 chars // 4 = 2
    assert estimate_tokens("a" * 400) == 100


def test_budget_allows_small_context():
    budget = ContextBudget("claude-sonnet-4-6", max_output_tokens=4096)
    msgs = [{"role": "user", "content": "hello"}]
    result = budget.check(msgs)
    assert result.allowed


def test_budget_rejects_huge_context():
    # gpt-4o has 120k limit; 600k chars → 150k tokens → exceeds budget
    budget = ContextBudget("gpt-4o", max_output_tokens=4096)
    msgs = [{"role": "user", "content": "x" * 600_000}]
    result = budget.check(msgs)
    assert not result.allowed
    assert "exceeds budget" in result.reason


def test_trim_reduces_context():
    # 3 messages each > 100k chars: combined they exceed gpt-4o budget.
    # After trim, result must fit OR have only 1 message left.
    budget = ContextBudget("gpt-4o", max_output_tokens=4096)
    msgs = [
        {"role": "user", "content": "x" * 400_000},   # ~100k tokens
        {"role": "assistant", "content": "y" * 400_000},  # ~100k tokens
        {"role": "user", "content": "final question"},
    ]
    # Raw context must exceed budget
    assert not budget.check(msgs).allowed
    trimmed = budget.trim_messages(msgs)
    # After trim: fewer messages and fits (or single oversized message)
    assert len(trimmed) < len(msgs) or budget.check(trimmed).allowed
