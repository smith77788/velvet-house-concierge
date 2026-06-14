from __future__ import annotations

import logging

log = logging.getLogger(__name__)


def handle_commands(chat_id: int, name: str, text: str) -> str | None:
    """Return reply text for slash commands, or None if not a command."""
    if text.startswith("/start"):
        return (
            f"👋 Привет, *{name}*!\n\n"
            "Я автономный AI-агент «Nevesty Agency».\n\n"
            "*Команды:*\n"
            "/start — приветствие\n"
            "/help — справка\n"
            "/status — статус системы\n"
            "/tasks — активные задачи\n"
            "/stop — остановить все операции\n\n"
            "Просто напиши задачу — я выполню."
        )
    if text.startswith("/help"):
        return (
            "*Справка*\n\n"
            "Я умею:\n"
            "• Выполнять задачи автономно\n"
            "• Работать в браузере\n"
            "• Запускать код\n"
            "• Запоминать контекст\n\n"
            "*Команды:*\n"
            "/start — начало работы\n"
            "/help — эта справка\n"
            "/status — статус системы и расходы\n"
            "/tasks — список активных задач\n"
            "/stop — экстренная остановка"
        )
    if text.startswith("/stop"):
        return (
            "🛑 *Получена команда остановки.*\n\n"
            "Все активные операции будут завершены безопасно.\n"
            "Используй /start для возобновления работы."
        )
    return None
