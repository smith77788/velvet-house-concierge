"""
LLM client with conversation history + memory context injection.

Priority: Claude → OpenAI → GLM-4-Flash (free, Zhipu AI) → Bridge
Embeddings: text-embedding-3-small (OpenAI) or none
"""
from __future__ import annotations

import logging
import os
from dataclasses import dataclass

log = logging.getLogger(__name__)

# Token pricing (per token)
_CLAUDE_INPUT   = 3.00  / 1_000_000
_CLAUDE_OUTPUT  = 15.00 / 1_000_000
_GPT4O_INPUT    = 5.00  / 1_000_000
_GPT4O_OUTPUT   = 15.00 / 1_000_000
_GLM_INPUT      = 0.0   / 1_000_000   # glm-4-flash is free
_GLM_OUTPUT     = 0.0   / 1_000_000

_GLM_BASE_URL = os.environ.get("GLM_BASE_URL", "https://api.z.ai/api/paas/v4/")
_GLM_MODEL    = os.environ.get("GLM_MODEL", "glm-5.2")  # released June 2026, 1M context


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
    chat_id: int = 0,
) -> LLMResult:
    """
    Call LLM with conversation history and optional memory context.
    Priority: Anthropic key → OpenAI key → Bridge (Claude Code session).
    """
    system = _SYSTEM_PROMPT
    if memory_snippets:
        memory_block = "\n\n[ПАМЯТЬ — релевантный прошлый контекст]\n" + "\n---\n".join(
            memory_snippets
        )
        system = system + memory_block

    # GLM is primary — free tier, no per-token cost
    glm_key = os.environ.get("GLM_API_KEY", "")
    if glm_key:
        return await _call_glm(messages, system, glm_key)

    anthropic_key = os.environ.get("ANTHROPIC_API_KEY", "")
    if anthropic_key:
        return await _call_claude(messages, system, anthropic_key)

    openai_key = os.environ.get("OPENAI_API_KEY", "")
    if openai_key:
        return await _call_openai(messages, system, openai_key)

    # Bridge mode — route through Claude Code session (no external key needed)
    return await _call_bridge(messages, memory_snippets, chat_id)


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


async def _call_glm(
    messages: list[dict[str, str]], system: str, api_key: str
) -> LLMResult:
    """GLM-4-Flash via Zhipu AI (OpenAI-compatible). Free tier, no cost."""
    from openai import AsyncOpenAI

    client = AsyncOpenAI(api_key=api_key, base_url=_GLM_BASE_URL)
    all_msgs = [{"role": "system", "content": system}] + messages
    resp = await client.chat.completions.create(
        model=_GLM_MODEL,
        messages=all_msgs,
        max_tokens=2048,
    )
    content = resp.choices[0].message.content or ""
    inp = resp.usage.prompt_tokens if resp.usage else 0
    out = resp.usage.completion_tokens if resp.usage else 0
    return LLMResult(
        content=content,
        model=_GLM_MODEL,
        input_tokens=inp,
        output_tokens=out,
        cost_usd=0.0,
    )


async def _call_bridge(
    messages: list[dict[str, str]],
    memory_snippets: list[str] | None,
    chat_id: int,
) -> LLMResult:
    """Bridge mode: Claude Code session serves as LLM backend."""
    from bridge import ask_claude
    content = await ask_claude(messages, memory_snippets, chat_id=chat_id)
    return LLMResult(
        content=content,
        model="claude-bridge",
        input_tokens=0,
        output_tokens=0,
        cost_usd=0.0,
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
