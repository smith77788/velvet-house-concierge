"""
Telegram Bot — conversational core with persistent memory.

Flow for each message:
  1. Save user message → PostgreSQL
  2. Load last 20 messages → conversation history
  3. Embed query → search pgvector for relevant past context
  4. Call Claude with history + memory context
  5. Save assistant response → PostgreSQL
  6. Store exchange embedding → pgvector (async, non-blocking)
  7. Send reply

Survives restarts: all state in PostgreSQL.
"""
from __future__ import annotations

import asyncio
import logging
import os
import time
from typing import Any

import requests

import db
import memory as mem
from handlers.commands import handle_command
from llm import LLMResult, call_llm, get_embedding

logging.basicConfig(
    level=os.environ.get("LOG_LEVEL", "INFO"),
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
log = logging.getLogger(__name__)

TOKEN = os.environ["BOT_TOKEN"]
BASE_URL = f"https://api.telegram.org/bot{TOKEN}"
OWNER_ID = int(os.environ.get("OWNER_TELEGRAM_ID", "0"))

# Build DB DSNs from env
_OPS_DSN = (
    f"postgresql://{os.environ.get('OPERATIONAL_DB_USER', 'agent')}:"
    f"{os.environ.get('OPERATIONAL_DB_PASSWORD', 'devpassword')}@"
    f"{os.environ.get('OPERATIONAL_DB_HOST', 'localhost')}:"
    f"{os.environ.get('OPERATIONAL_DB_PORT', '5432')}/"
    f"{os.environ.get('OPERATIONAL_DB_NAME', 'agent_ops')}"
)
_KNOW_DSN = (
    f"postgresql://{os.environ.get('KNOWLEDGE_DB_USER', 'agent')}:"
    f"{os.environ.get('KNOWLEDGE_DB_PASSWORD', 'devpassword')}@"
    f"{os.environ.get('KNOWLEDGE_DB_HOST', 'localhost')}:"
    f"{os.environ.get('KNOWLEDGE_DB_PORT', '5433')}/"
    f"{os.environ.get('KNOWLEDGE_DB_NAME', 'agent_knowledge')}"
)

# Daily cost accumulator (in-process; resets on restart, DB tracking TODO Phase 2)
_daily_cost: float = 0.0
COST_HARD_LIMIT = float(os.environ.get("COST_DAILY_HARD_LIMIT_USD", "20.0"))

# Kill switch (simple flag; Redis integration in Phase 2)
_halted = False


# ── Telegram helpers ─────────────────────────────────────────────────────────

def _api(method: str, **kwargs: Any) -> dict:
    try:
        r = requests.post(f"{BASE_URL}/{method}", json=kwargs, timeout=30)
        return r.json()
    except Exception as exc:
        log.error("Telegram API %s failed: %s", method, exc)
        return {}


def _send(chat_id: int, text: str, parse_mode: str = "Markdown") -> None:
    _api("sendMessage", chat_id=chat_id, text=text, parse_mode=parse_mode)


def _typing(chat_id: int) -> None:
    _api("sendChatAction", chat_id=chat_id, action="typing")


def _get_updates(offset: int | None) -> dict:
    params: dict = {"timeout": 30, "limit": 100}
    if offset is not None:
        params["offset"] = offset
    try:
        r = requests.get(f"{BASE_URL}/getUpdates", params=params, timeout=35)
        return r.json()
    except Exception as exc:
        log.error("getUpdates failed: %s", exc)
        return {}


# ── Core message handler ──────────────────────────────────────────────────────

async def process_message(
    ops_pool,
    know_pool,
    vector_ready: bool,
    chat_id: int,
    user: dict,
    text: str,
) -> None:
    global _daily_cost, _halted

    name = user.get("first_name", "Гость")
    user_id = user.get("id", 0)
    username = user.get("username")
    is_owner = OWNER_ID != 0 and user_id == OWNER_ID

    # Guard: halted
    if _halted:
        _send(chat_id, "🛑 Агент остановлен. Используй /start для возобновления.")
        return

    # Guard: cost limit
    if _daily_cost >= COST_HARD_LIMIT:
        _send(
            chat_id,
            f"⛔ Дневной лимит расходов (${COST_HARD_LIMIT:.2f}) достигнут.\n"
            "Операции приостановлены до завтра.",
        )
        return

    # Upsert session
    await db.upsert_session(
        ops_pool, chat_id=chat_id, user_id=user_id,
        username=username, first_name=name,
    )

    # Handle slash commands
    cmd_reply = await handle_command(
        text, name, chat_id,
        daily_cost=_daily_cost,
        is_owner=is_owner,
    )
    if cmd_reply == "__FORGET__":
        count = await db.clear_history(ops_pool, chat_id)
        _send(chat_id, f"🗑 История очищена ({count} сообщений удалено).")
        return
    if cmd_reply == "__STOP__":
        _halted = True
        _send(chat_id, "🛑 Агент остановлен. Все операции прекращены.")
        return
    if cmd_reply:
        _send(chat_id, cmd_reply)
        return

    # Save user message
    _typing(chat_id)
    await db.save_message(ops_pool, chat_id=chat_id, role="user", content=text)

    # Load conversation history (last 20 turns)
    history = await db.load_history(ops_pool, chat_id, limit=20)

    # Semantic memory retrieval
    memory_snippets: list[str] = []
    query_embedding: list[float] | None = None
    if vector_ready:
        query_embedding = await get_embedding(text)
        if query_embedding:
            memory_snippets = await mem.retrieve_relevant(
                know_pool,
                chat_id=chat_id,
                query_embedding=query_embedding,
                limit=3,
                similarity_threshold=0.72,
            )
            if memory_snippets:
                log.info(
                    "[%s] Injecting %d memory snippets", chat_id, len(memory_snippets)
                )

    # Call LLM
    try:
        result: LLMResult = await call_llm(history, memory_snippets=memory_snippets)
        _daily_cost += result.cost_usd
        log.info(
            "[%s] LLM: model=%s tokens=%d+%d cost=$%.4f | daily=$%.4f",
            chat_id, result.model,
            result.input_tokens, result.output_tokens,
            result.cost_usd, _daily_cost,
        )
    except Exception as exc:
        log.error("[%s] LLM call failed: %s", chat_id, exc)
        _send(chat_id, f"❌ Ошибка LLM: {exc}")
        return

    # Save assistant response
    await db.save_message(ops_pool, chat_id=chat_id, role="assistant", content=result.content)

    # Send reply
    _send(chat_id, result.content)

    # Store memory embedding (non-blocking — failure is non-fatal)
    if vector_ready:
        asyncio.create_task(
            _store_memory_async(
                know_pool, chat_id=chat_id, user_text=text, assistant_text=result.content
            )
        )


async def _store_memory_async(
    know_pool, *, chat_id: int, user_text: str, assistant_text: str
) -> None:
    """Embed the exchange and store for future retrieval."""
    combined = f"Пользователь: {user_text}\nАссистент: {assistant_text}"
    embedding = await get_embedding(combined)
    await mem.store_memory(
        know_pool,
        chat_id=chat_id,
        content=combined,
        embedding=embedding,
        metadata={"user": user_text[:200], "assistant": assistant_text[:200]},
    )


# ── Main loop ─────────────────────────────────────────────────────────────────

async def main() -> None:
    log.info("Starting conversational agent...")

    # Connect to DBs
    try:
        ops_pool = await db.create_pool(_OPS_DSN)
    except Exception as exc:
        log.critical("Cannot connect to operational DB: %s", exc)
        log.critical("DSN: %s", _OPS_DSN.replace(os.environ.get("OPERATIONAL_DB_PASSWORD", ""), "***"))
        return

    try:
        know_pool = await db.create_pool(_KNOW_DSN)
        vector_ready = await mem.setup_memory_db(know_pool)
    except Exception as exc:
        log.warning("Knowledge DB unavailable — running without semantic memory: %s", exc)
        know_pool = None
        vector_ready = False

    # Verify Telegram token
    me = _api("getMe")
    if not me.get("ok"):
        log.critical("Telegram API failed — check BOT_TOKEN")
        return
    log.info("Bot online: @%s", me["result"]["username"])
    log.info(
        "Memory: %s | Cost limit: $%.2f/day",
        "pgvector" if vector_ready else "conversation history only",
        COST_HARD_LIMIT,
    )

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
            text = msg.get("text", "").strip()
            if not text:
                continue
            log.info("[%s] @%s: %s", chat_id, user.get("username", "?"), text[:80])
            try:
                await process_message(
                    ops_pool, know_pool, vector_ready, chat_id, user, text
                )
            except Exception as exc:
                log.error("[%s] Unhandled error: %s", chat_id, exc)
                _send(chat_id, f"❌ Внутренняя ошибка: {exc}")


if __name__ == "__main__":
    asyncio.run(main())
