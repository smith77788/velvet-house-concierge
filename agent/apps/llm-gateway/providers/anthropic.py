from __future__ import annotations

import anthropic

from .base import LLMProvider, LLMResponse

# Pricing per 1M tokens (claude-sonnet-4-6)
_INPUT_PRICE = 3.00 / 1_000_000
_OUTPUT_PRICE = 15.00 / 1_000_000


class AnthropicProvider(LLMProvider):
    def __init__(self, api_key: str, model: str = "claude-sonnet-4-6") -> None:
        self._client = anthropic.AsyncAnthropic(api_key=api_key)
        self._model = model

    @property
    def model_id(self) -> str:
        return self._model

    async def complete(
        self,
        messages: list[dict[str, str]],
        system: str | None = None,
        max_tokens: int = 4096,
        temperature: float = 0.7,
    ) -> LLMResponse:
        kwargs: dict = dict(
            model=self._model,
            messages=messages,
            max_tokens=max_tokens,
            temperature=temperature,
        )
        if system:
            kwargs["system"] = system

        resp = await self._client.messages.create(**kwargs)
        content = resp.content[0].text
        inp = resp.usage.input_tokens
        out = resp.usage.output_tokens
        cost = inp * _INPUT_PRICE + out * _OUTPUT_PRICE

        return LLMResponse(
            content=content,
            model=self._model,
            input_tokens=inp,
            output_tokens=out,
            cost_usd=cost,
            raw=resp.model_dump(),
        )
