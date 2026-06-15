from __future__ import annotations

import logging

log = logging.getLogger(__name__)

COMMANDS = {
    "/start": "приветствие",
    "/help": "справка",
    "/status": "статус системы и расходы",
    "/forget": "очистить историю этого чата",
    "/setkey": "установить API ключ (только owner)",
    "/stop": "экстренная остановка всех операций",
}


async def handle_command(
    text: str,
    name: str,
    chat_id: int,
    daily_cost: float = 0.0,
    is_owner: bool = False,
) -> str | None:
    """Return reply string for slash commands, or None if not a command."""

    if text.startswith("/start"):
        return (
            f"👋 Привет, *{name}*!\n\n"
            "Я автономный AI-агент «Nevesty Agency».\n"
            "Я помню наши разговоры и использую прошлый контекст.\n\n"
            "*Команды:*\n"
            + "\n".join(f"`{cmd}` — {desc}" for cmd, desc in COMMANDS.items())
            + "\n\nПросто напиши мне — я отвечу с учётом памяти."
        )

    if text.startswith("/help"):
        return (
            "*Справка — Nevesty Agency Agent*\n\n"
            "Я запоминаю каждый разговор в базе данных.\n"
            "При следующем сообщении я найду релевантный прошлый контекст "
            "и использую его в ответе.\n\n"
            "*Команды:*\n"
            + "\n".join(f"`{cmd}` — {desc}" for cmd, desc in COMMANDS.items())
        )

    if text.startswith("/status"):
        import os
        cost_str = f"${daily_cost:.4f}" if daily_cost else "$0.0000"
        if os.environ.get("GLM_API_KEY"):
            model = os.environ.get("GLM_MODEL", "glm-4-flash")
            llm_label = f"GLM {model} (основная, бесплатно)"
        elif os.environ.get("ANTHROPIC_API_KEY"):
            llm_label = "Claude claude-sonnet-4-6"
        elif os.environ.get("OPENAI_API_KEY"):
            llm_label = "GPT-4o"
        else:
            llm_label = "Bridge (Claude Code)"
        return (
            "✅ *Статус: онлайн*\n\n"
            f"Расходы сегодня: {cost_str}\n"
            "Память: PostgreSQL + pgvector\n"
            f"LLM: {llm_label}"
        )

    if text.startswith("/forget"):
        return "__FORGET__"

    if text.startswith("/setkey") and is_owner:
        parts = text.split(None, 1)
        if len(parts) < 2 or "=" not in parts[1]:
            return (
                "🔑 *Формат:*\n"
                "`/setkey anthropic=sk-ant-...`\n"
                "`/setkey openai=sk-...`\n"
                "`/setkey glm=<zhipuai-key>`\n\n"
                "Ключ будет установлен немедленно и сообщение удалено."
            )
        return f"__SETKEY__{parts[1].strip()}"

    if text.startswith("/stop") and is_owner:
        return "__STOP__"

    return None
