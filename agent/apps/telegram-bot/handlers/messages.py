from __future__ import annotations

import logging

import httpx

log = logging.getLogger(__name__)


async def handle_message(
    chat_id: int,
    text: str,
    llm_gateway_url: str,
    conversation_history: list[dict[str, str]],
) -> str:
    """Send user message to LLM Gateway and return the assistant reply."""
    conversation_history.append({"role": "user", "content": text})

    try:
        async with httpx.AsyncClient(timeout=60.0) as client:
            resp = await client.post(
                f"{llm_gateway_url}/complete",
                json={
                    "messages": conversation_history[-20:],  # last 20 turns
                    "system": _SYSTEM_PROMPT,
                    "max_tokens": 2048,
                },
            )
            if resp.status_code == 503:
                return "⚠️ Система временно приостановлена. Попробуй позже."
            if resp.status_code == 429:
                return "⛔ Достигнут дневной лимит расходов. Операции приостановлены до завтра."
            resp.raise_for_status()
            data = resp.json()
            reply = data["content"]
    except httpx.ConnectError:
        reply = (
            "🔧 LLM Gateway недоступен. "
            "Убедись что сервисы запущены командой `make up`."
        )
    except Exception as exc:
        log.error("LLM call failed for chat_id=%s: %s", chat_id, exc)
        reply = f"❌ Ошибка при обработке запроса: {exc}"

    conversation_history.append({"role": "assistant", "content": reply})
    return reply


_SYSTEM_PROMPT = """Ты — автономный AI-агент «Nevesty Agency».
Твоя роль: выполнять задачи пользователя максимально эффективно.

Принципы:
1. Суверенитет владельца — его решения всегда окончательны
2. Критические/необратимые действия — всегда запрашивать подтверждение
3. Финансовые операции — только с явного одобрения
4. Честность — никогда не скрывай ошибки и ограничения

Отвечай на языке пользователя. Будь конкретен и действенен."""
