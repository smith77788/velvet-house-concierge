"""
Telegram Bot — conversational core with persistent memory.

Flow for each message:
  1. Save user message → PostgreSQL
  2. Load last 20 messages → conversation history
  3. Embed query → search pgvector for relevant past context
  4. Call Claude with history + memory context
  5. Save assistant response → PostgreSQL
  6. Store exchange embedding → pgvector (tracked task — no GC drop)
  7. Send reply

Fully async: httpx for Telegram API, asyncpg for DB.
Survives restarts: all conversation state in PostgreSQL.
"""
from __future__ import annotations

import asyncio
import logging
import os
from typing import Any

import httpx

import db
import memory as mem
from db import record_cost
from handlers.commands import handle_command
from llm import LLMResult, call_llm, get_embedding
from utils import split_message

logging.basicConfig(
    level=os.environ.get("LOG_LEVEL", "INFO"),
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
log = logging.getLogger(__name__)

TOKEN = os.environ["BOT_TOKEN"]
BASE_URL = f"https://api.telegram.org/bot{TOKEN}"
OWNER_ID = int(os.environ.get("OWNER_TELEGRAM_ID", "0"))

COST_HARD_LIMIT = float(os.environ.get("COST_DAILY_HARD_LIMIT_USD", "20.0"))
TG_MAX_LEN = 4096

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

# Tracks background embedding tasks so they aren't GC'd
_bg_tasks: set[asyncio.Task] = set()

# Halt flag (in-memory; persists until restart — acceptable for Phase 0)
_halted = False


# ── Telegram helpers (fully async) ───────────────────────────────────────────

async def _tg(client: httpx.AsyncClient, method: str, **kwargs: Any) -> dict:
    try:
        r = await client.post(f"{BASE_URL}/{method}", json=kwargs, timeout=30)
        return r.json()
    except Exception as exc:
        log.error("Telegram %s failed: %s", method, exc)
        return {}


async def _send(client: httpx.AsyncClient, chat_id: int, text: str) -> None:
    """Send message, splitting if >4096 chars. Falls back to plain text on Markdown error."""
    chunks = split_message(text, TG_MAX_LEN)
    for chunk in chunks:
        result = await _tg(
            client, "sendMessage",
            chat_id=chat_id, text=chunk, parse_mode="Markdown",
        )
        # Markdown parsing failed → resend as plain text
        if not result.get("ok") and result.get("error_code") == 400:
            await _tg(client, "sendMessage", chat_id=chat_id, text=chunk)



async def _typing(client: httpx.AsyncClient, chat_id: int) -> None:
    await _tg(client, "sendChatAction", chat_id=chat_id, action="typing")


async def _get_updates(client: httpx.AsyncClient, offset: int | None) -> dict:
    params: dict = {"timeout": 30, "limit": 100}
    if offset is not None:
        params["offset"] = offset
    try:
        r = await client.get(f"{BASE_URL}/getUpdates", params=params, timeout=35)
        return r.json()
    except Exception as exc:
        log.error("getUpdates failed: %s", exc)
        return {}


# ── Core message handler ──────────────────────────────────────────────────────

async def _handle_setkey(
    client: httpx.AsyncClient, chat_id: int, msg_id: int, kv: str
) -> None:
    """Set an API key from /setkey command, then delete the message."""
    # Delete the message immediately so the key isn't visible in chat history
    await _tg(client, "deleteMessage", chat_id=chat_id, message_id=msg_id)
    try:
        provider, key = kv.split("=", 1)
        provider = provider.strip().lower()
        key = key.strip()
        if provider == "anthropic":
            os.environ["ANTHROPIC_API_KEY"] = key
            await _send(client, chat_id, "✅ Anthropic API ключ установлен. Бот готов к работе!")
        elif provider == "openai":
            os.environ["OPENAI_API_KEY"] = key
            await _send(client, chat_id, "✅ OpenAI API ключ установлен.")
        elif provider == "glm":
            os.environ["GLM_API_KEY"] = key
            model = os.environ.get("GLM_MODEL", "glm-4-flash")
            await _send(client, chat_id, f"✅ GLM API ключ установлен. Модель: `{model}` (бесплатно, Zhipu AI).")
        else:
            await _send(client, chat_id, f"❌ Неизвестный провайдер: `{provider}`. Используй `anthropic`, `openai` или `glm`.")
        log.info("API key set for provider: %s", provider)
    except Exception as exc:
        await _send(client, chat_id, f"❌ Ошибка установки ключа: {exc}")


async def process_message(
    client: httpx.AsyncClient,
    ops_pool,
    know_pool,
    vector_ready: bool,
    daily_cost: list[float],  # mutable box so it survives across calls
    chat_id: int,
    msg_id: int,
    user: dict,
    text: str,
) -> None:
    global _halted

    name = user.get("first_name", "Гость")
    user_id = user.get("id", 0)
    username = user.get("username")
    is_owner = OWNER_ID != 0 and user_id == OWNER_ID

    if _halted:
        await _send(client, chat_id, "🛑 Агент остановлен. Используй /start для возобновления.")
        return

    if daily_cost[0] >= COST_HARD_LIMIT:
        await _send(
            client, chat_id,
            f"⛔ Дневной лимит расходов (${COST_HARD_LIMIT:.2f}) достигнут.\n"
            "Операции приостановлены до завтра.",
        )
        return

    # Upsert session (non-fatal if fails)
    try:
        await db.upsert_session(
            ops_pool, chat_id=chat_id, user_id=user_id,
            username=username, first_name=name,
        )
    except Exception as exc:
        log.warning("Session upsert failed (non-fatal): %s", exc)

    # Handle slash commands
    cmd_reply = await handle_command(
        text, name, chat_id,
        daily_cost=daily_cost[0],
        is_owner=is_owner,
    )
    if cmd_reply == "__FORGET__":
        count = await db.clear_history(ops_pool, chat_id)
        await _send(client, chat_id, f"🗑 История очищена ({count} сообщений удалено).")
        return
    if cmd_reply == "__STOP__":
        _halted = True
        await _send(client, chat_id, "🛑 Агент остановлен. Все операции прекращены.")
        return
    if cmd_reply and cmd_reply.startswith("__SETKEY__"):
        await _handle_setkey(client, chat_id, msg_id, cmd_reply[10:])
        return
    if cmd_reply:
        await _send(client, chat_id, cmd_reply)
        return

    # Show typing indicator, then save user message
    await _typing(client, chat_id)
    await db.save_message(ops_pool, chat_id=chat_id, role="user", content=text)

    # Load conversation history (last 20 user/assistant turns)
    history = await db.load_history(ops_pool, chat_id, limit=20)

    # Semantic memory retrieval (non-blocking if unavailable)
    memory_snippets: list[str] = []
    query_embedding: list[float] | None = None
    if vector_ready and know_pool is not None:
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
                log.info("[%s] Injecting %d memory snippets", chat_id, len(memory_snippets))

    # Call LLM
    try:
        result: LLMResult = await call_llm(history, memory_snippets=memory_snippets, chat_id=chat_id)
        daily_cost[0] += result.cost_usd
        log.info(
            "[%s] model=%s in=%d out=%d cost=$%.4f daily=$%.4f",
            chat_id, result.model,
            result.input_tokens, result.output_tokens,
            result.cost_usd, daily_cost[0],
        )
        # Persist cost so daily total survives restarts
        try:
            await record_cost(
                ops_pool, chat_id=chat_id, model=result.model,
                input_tokens=result.input_tokens, output_tokens=result.output_tokens,
                cost_usd=result.cost_usd,
            )
        except Exception as exc:
            log.warning("Cost record failed (non-fatal): %s", exc)
    except Exception as exc:
        log.error("[%s] LLM failed: %s", chat_id, exc)
        await _send(client, chat_id, f"❌ Ошибка LLM: {exc}")
        return

    # Save assistant response
    await db.save_message(ops_pool, chat_id=chat_id, role="assistant", content=result.content)

    # Send reply to user
    await _send(client, chat_id, result.content)

    # Background: embed and store the exchange for future memory retrieval
    if vector_ready and know_pool is not None:
        task = asyncio.create_task(
            _store_memory_bg(know_pool, chat_id=chat_id, user_text=text, assistant_text=result.content)
        )
        _bg_tasks.add(task)
        task.add_done_callback(_bg_tasks.discard)  # auto-cleanup on completion


async def _store_memory_bg(
    know_pool, *, chat_id: int, user_text: str, assistant_text: str
) -> None:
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

    # Operational DB (required)
    try:
        ops_pool = await db.create_pool(_OPS_DSN)
    except Exception as exc:
        log.critical("Cannot connect to operational DB (%s): %s", _OPS_DSN.split("@")[-1], exc)
        return

    # Knowledge DB + pgvector (optional)
    know_pool = None
    vector_ready = False
    try:
        know_pool = await db.create_pool(_KNOW_DSN)
        vector_ready = await mem.setup_memory_db(know_pool)
    except Exception as exc:
        log.warning("Knowledge DB unavailable — no semantic memory: %s", exc)

    # Load today's cost from DB to survive restarts
    daily_cost = [await db.load_daily_cost(ops_pool)]
    log.info("Daily cost so far today: $%.4f", daily_cost[0])

    async with httpx.AsyncClient() as client:
        # Verify token
        me = await _tg(client, "getMe")
        if not me.get("ok"):
            log.critical("Telegram API failed — check BOT_TOKEN")
            return
        log.info(
            "Bot @%s online | memory=%s | cost_limit=$%.2f/day",
            me["result"]["username"],
            "pgvector" if vector_ready else "history-only",
            COST_HARD_LIMIT,
        )

        offset: int | None = None
        while True:
            data = await _get_updates(client, offset)
            if not data.get("ok"):
                await asyncio.sleep(3)
                continue

            for update in data.get("result", []):
                offset = update["update_id"] + 1
                if "message" not in update:
                    continue
                msg = update["message"]
                chat_id = msg["chat"]["id"]
                msg_id = msg.get("message_id", 0)
                user = msg.get("from", {})
                text = msg.get("text", "").strip()
                if not text:
                    continue
                log.info("[%s] @%s: %s", chat_id, user.get("username", "?"), text[:80])
                try:
                    await process_message(
                        client, ops_pool, know_pool, vector_ready,
                        daily_cost, chat_id, msg_id, user, text,
                    )
                except Exception as exc:
                    log.error("[%s] Unhandled error: %s", chat_id, exc, exc_info=True)
                    try:
                        await _send(client, chat_id, f"❌ Внутренняя ошибка: {exc}")
                    except Exception:
                        pass


if __name__ == "__main__":
    asyncio.run(main())
