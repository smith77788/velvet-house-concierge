"""
LLM client with conversation history + memory context injection.

Primary: Claude (claude-sonnet-4-6)
Fallback: GPT-4o (if OPENAI_API_KEY set)
Embeddings: text-embedding-3-small (if OPENAI_API_KEY set), else None
"""
from __future__ import annotations

import logging
import os
from dataclasses import dataclass
from typing import Any

log = logging.getLogger(__name__)

# Token pricing (per token)
_CLAUDE_INPUT = 3.00 / 1_000_000
_CLAUDE_OUTPUT = 15.00 / 1_000_000
_GPT4O_INPUT = 5.00 / 1_000_000
_GPT4O_OUTPUT = 15.00 / 1_000_000


@dataclass
class LLMResult:
    content: str
    model: str
    input_tokens: int
    output_tokens: int
    cost_usd: float


_SYSTEM_PROMPT = """\
Ты — автономный AI-агент «Nevesty Agency».

Ты умный, конкретный, и действуешь в интересах пользователя.
Ты помнишь предыдущие разговоры и используешь эту память.

Принципы:
• Отвечай на языке пользователя
• Будь конкретным и практичным
• Если не знаешь — скажи об этом
• Критические/необратимые действия — всегда спрашивай подтверждение
• Финансовые операции — только с явного разрешения

Когда в контексте есть [ПАМЯТЬ], используй её для более персонализированных ответов.\
"""


async def call_llm(
    messages: list[dict[str, str]],
    memory_snippets: list[str] | None = None,
) -> LLMResult:
    """
    Call LLM with conversation history and optional memory context.
    Injects memory as additional system context before calling.
    """
    system = _SYSTEM_PROMPT
    if memory_snippets:
        memory_block = "\n\n[ПАМЯТЬ — релевантный прошлый контекст]\n" + "\n---\n".join(
            memory_snippets
        )
        system = system + memory_block

    anthropic_key = os.environ.get("ANTHROPIC_API_KEY", "")
    if anthropic_key:
        return await _call_claude(messages, system, anthropic_key)

    openai_key = os.environ.get("OPENAI_API_KEY", "")
    if openai_key:
        return await _call_openai(messages, system, openai_key)

    raise RuntimeError(
        "No LLM API key configured. Set ANTHROPIC_API_KEY or OPENAI_API_KEY."
    )


async def _call_claude(
    messages: list[dict[str, str]], system: str, api_key: str
) -> LLMResult:
    import anthropic

    client = anthropic.AsyncAnthropic(api_key=api_key)
    resp = await client.messages.create(
        model="claude-sonnet-4-6",
        messages=messages,
        system=system,
        max_tokens=2048,
    )
    content = resp.content[0].text
    inp = resp.usage.input_tokens
    out = resp.usage.output_tokens
    return LLMResult(
        content=content,
        model="claude-sonnet-4-6",
        input_tokens=inp,
        output_tokens=out,
        cost_usd=inp * _CLAUDE_INPUT + out * _CLAUDE_OUTPUT,
    )


async def _call_openai(
    messages: list[dict[str, str]], system: str, api_key: str
) -> LLMResult:
    from openai import AsyncOpenAI

    client = AsyncOpenAI(api_key=api_key)
    all_msgs = [{"role": "system", "content": system}] + messages
    resp = await client.chat.completions.create(
        model="gpt-4o",
        messages=all_msgs,
        max_tokens=2048,
    )
    content = resp.choices[0].message.content or ""
    inp = resp.usage.prompt_tokens
    out = resp.usage.completion_tokens
    return LLMResult(
        content=content,
        model="gpt-4o",
        input_tokens=inp,
        output_tokens=out,
        cost_usd=inp * _GPT4O_INPUT + out * _GPT4O_OUTPUT,
    )


async def get_embedding(text: str) -> list[float] | None:
    """Generate embedding vector. Returns None if OpenAI key not set."""
    openai_key = os.environ.get("OPENAI_API_KEY", "")
    if not openai_key:
        return None
    try:
        from openai import AsyncOpenAI
        client = AsyncOpenAI(api_key=openai_key)
        resp = await client.embeddings.create(
            model="text-embedding-3-small",
            input=text[:8000],  # cap input
        )
        return resp.data[0].embedding
    except Exception as exc:
        log.warning("Embedding generation failed (non-fatal): %s", exc)
        return None
