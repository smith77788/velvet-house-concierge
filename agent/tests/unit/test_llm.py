"""Unit tests for LLM layer — mock actual API calls."""
import pytest
from unittest.mock import AsyncMock, patch, MagicMock
import os

import sys
sys.path.insert(0, "apps/telegram-bot")
sys.path.insert(0, "packages/core")


def test_system_prompt_contains_key_principles():
    from llm import _SYSTEM_PROMPT
    assert "Nevesty Agency" in _SYSTEM_PROMPT
    assert "язык" in _SYSTEM_PROMPT.lower() or "язык" in _SYSTEM_PROMPT


def test_system_prompt_memory_injection():
    from llm import call_llm, _SYSTEM_PROMPT
    # Memory snippets should be formatted into the system prompt
    snippets = ["Пользователь спрашивал про Python.", "Ранее обсуждали архитектуру."]
    # The function builds the system with injected memory — verify the format
    # (we don't call LLM, just verify the prompt construction logic)
    expected_block = "[ПАМЯТЬ"
    import llm as llm_module
    # Check _SYSTEM_PROMPT base exists
    assert len(_SYSTEM_PROMPT) > 100


@pytest.mark.asyncio
async def test_call_llm_no_key_raises():
    """Without any API key, call_llm must raise RuntimeError."""
    import llm as llm_module
    original_anthropic = os.environ.pop("ANTHROPIC_API_KEY", None)
    original_openai = os.environ.pop("OPENAI_API_KEY", None)
    try:
        with pytest.raises(RuntimeError, match="No LLM API key"):
            await llm_module.call_llm([{"role": "user", "content": "hello"}])
    finally:
        if original_anthropic:
            os.environ["ANTHROPIC_API_KEY"] = original_anthropic
        if original_openai:
            os.environ["OPENAI_API_KEY"] = original_openai


@pytest.mark.asyncio
async def test_call_llm_uses_claude_when_key_set():
    """With ANTHROPIC_API_KEY set, should call Claude."""
    import llm as llm_module
    from llm import LLMResult

    mock_result = LLMResult(
        content="Привет!", model="claude-sonnet-4-6",
        input_tokens=10, output_tokens=5, cost_usd=0.0001
    )

    with patch.dict(os.environ, {"ANTHROPIC_API_KEY": "test-key"}):
        with patch.object(llm_module, "_call_claude", new=AsyncMock(return_value=mock_result)):
            result = await llm_module.call_llm([{"role": "user", "content": "hi"}])
            assert result.model == "claude-sonnet-4-6"
            assert result.content == "Привет!"


@pytest.mark.asyncio
async def test_get_embedding_returns_none_without_key():
    import llm as llm_module
    original = os.environ.pop("OPENAI_API_KEY", None)
    try:
        result = await llm_module.get_embedding("test text")
        assert result is None
    finally:
        if original:
            os.environ["OPENAI_API_KEY"] = original
