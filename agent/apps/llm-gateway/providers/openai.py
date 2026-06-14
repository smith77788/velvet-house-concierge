from __future__ import annotations

from openai import AsyncOpenAI

from .base import LLMProvider, LLMResponse

# Pricing per 1M tokens (gpt-4o)
_INPUT_PRICE = 5.00 / 1_000_000
_OUTPUT_PRICE = 15.00 / 1_000_000


class OpenAIProvider(LLMProvider):
    def __init__(self, api_key: str, model: str = "gpt-4o") -> None:
        self._client = AsyncOpenAI(api_key=api_key)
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
        all_messages = []
        if system:
            all_messages.append({"role": "system", "content": system})
        all_messages.extend(messages)

        resp = await self._client.chat.completions.create(
            model=self._model,
            messages=all_messages,
            max_tokens=max_tokens,
            temperature=temperature,
        )
        content = resp.choices[0].message.content or ""
        inp = resp.usage.prompt_tokens
        out = resp.usage.completion_tokens
        cost = inp * _INPUT_PRICE + out * _OUTPUT_PRICE

        return LLMResponse(
            content=content,
            model=self._model,
            input_tokens=inp,
            output_tokens=out,
            cost_usd=cost,
            raw=resp.model_dump(),
        )
