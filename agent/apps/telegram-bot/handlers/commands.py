from __future__ import annotations

import logging

log = logging.getLogger(__name__)

COMMANDS = {
    "/start": "приветствие",
    "/help": "справка",
    "/status": "статус системы и расходы",
    "/forget": "очистить историю этого чата",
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
        cost_str = f"${daily_cost:.4f}" if daily_cost else "не отслеживается"
        return (
            "✅ *Статус: онлайн*\n\n"
            f"Расходы сегодня: {cost_str}\n"
            "Память: PostgreSQL + pgvector\n"
            "LLM: Claude claude-sonnet-4-6"
        )

    if text.startswith("/forget"):
        return "__FORGET__"  # sentinel — caller handles DB clear

    if text.startswith("/stop") and is_owner:
        return "__STOP__"  # sentinel — caller handles kill switch

    return None
