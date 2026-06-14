"""
Telegram Bot — entry point for the autonomous agent interface.

Uses long-polling with requests (python-telegram-bot has cffi issues in this env).
Connects to LLM Gateway for intelligence; checks kill-switch before every response.
"""
from __future__ import annotations

import asyncio
import logging
import os
import time
from collections import defaultdict

import requests

from core.enums import KillSwitchState
from handlers.commands import handle_commands
from handlers.messages import handle_message
from kill_switch import KillSwitchClient

logging.basicConfig(
    level=os.environ.get("LOG_LEVEL", "INFO"),
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
log = logging.getLogger(__name__)

TOKEN = os.environ["BOT_TOKEN"]
BASE_URL = f"https://api.telegram.org/bot{TOKEN}"
LLM_GATEWAY_URL = os.environ.get("LLM_GATEWAY_URL", "http://llm-gateway:8000")
REDIS_URL = os.environ.get("REDIS_URL", "redis://localhost:6379/0")
OWNER_ID = int(os.environ.get("OWNER_TELEGRAM_ID", "0"))

# Per-chat conversation history (in-memory; resets on restart)
_history: dict[int, list[dict[str, str]]] = defaultdict(list)


def _api(method: str, **kwargs) -> dict:
    try:
        r = requests.post(f"{BASE_URL}/{method}", json=kwargs, timeout=30)
        return r.json()
    except Exception as exc:
        log.error("Telegram API error on %s: %s", method, exc)
        return {}


def _send(chat_id: int, text: str, parse_mode: str = "Markdown") -> None:
    _api("sendMessage", chat_id=chat_id, text=text, parse_mode=parse_mode)


def _get_updates(offset: int | None = None) -> dict:
    params: dict = {"timeout": 30, "limit": 100}
    if offset is not None:
        params["offset"] = offset
    try:
        r = requests.get(f"{BASE_URL}/getUpdates", params=params, timeout=35)
        return r.json()
    except Exception as exc:
        log.error("getUpdates failed: %s", exc)
        return {}


async def _process_message(
    kill_switch: KillSwitchClient, chat_id: int, name: str, text: str
) -> None:
    # Check kill switch before every response
    ks_state = await kill_switch.check()
    if ks_state == KillSwitchState.KILL_ALL:
        _send(chat_id, "🛑 Система экстренно остановлена. Все операции заблокированы.")
        return
    if ks_state == KillSwitchState.INACTIVE:
        _send(chat_id, "⏸ Система приостановлена. Новые задачи не принимаются.")
        return

    # Handle commands
    command_reply = handle_commands(chat_id, name, text)
    if command_reply:
        _send(chat_id, command_reply)
        if text.startswith("/stop") and (OWNER_ID == 0 or chat_id == OWNER_ID):
            await kill_switch.set_state(KillSwitchState.INACTIVE, f"Owner /stop from {chat_id}")
        return

    # Route to LLM
    reply = await handle_message(chat_id, text, LLM_GATEWAY_URL, _history[chat_id])
    _send(chat_id, reply)


async def main() -> None:
    log.info("Starting Telegram bot (autonomous agent mode)...")

    kill_switch = KillSwitchClient(REDIS_URL)
    await kill_switch.connect()

    me = _api("getMe")
    if not me.get("ok"):
        log.error("Cannot connect to Telegram API — check BOT_TOKEN")
        return
    log.info("Bot started: @%s", me["result"]["username"])

    offset: int | None = None
    while True:
        data = _get_updates(offset)
        if not data.get("ok"):
            time.sleep(3)
            continue
        for update in data.get("result", []):
            offset = update["update_id"] + 1
            if "message" not in update:
                continue
            msg = update["message"]
            chat_id = msg["chat"]["id"]
            user = msg.get("from", {})
            name = user.get("first_name", "Гость")
            text = msg.get("text", "")
            if not text:
                continue
            log.info("[%s] %s: %s", chat_id, name, text[:100])
            try:
                await _process_message(kill_switch, chat_id, name, text)
            except Exception as exc:
                log.error("Error processing message from %s: %s", chat_id, exc)
                _send(chat_id, f"❌ Внутренняя ошибка: {exc}")


if __name__ == "__main__":
    asyncio.run(main())
