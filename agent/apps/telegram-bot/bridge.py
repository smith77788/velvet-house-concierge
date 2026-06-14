"""
Bridge mode — Claude Code session acts as the LLM backend.

Instead of calling an external API, the bot writes requests to a file queue.
The Claude Code session reads pending requests, generates responses, and writes
them back. The bot polls for the response and sends it to Telegram.

Files:
  /tmp/bridge_inbox.jsonl  — bot writes requests here (one JSON per line)
  /tmp/bridge_outbox.jsonl — Claude writes responses here (one JSON per line)
"""
from __future__ import annotations

import asyncio
import json
import os
import time
import uuid
from pathlib import Path

INBOX = Path("/tmp/bridge_inbox.jsonl")
OUTBOX = Path("/tmp/bridge_outbox.jsonl")
POLL_INTERVAL = 0.5   # seconds between outbox checks
TIMEOUT = 120         # seconds to wait for Claude's response


async def ask_claude(
    messages: list[dict[str, str]],
    memory_snippets: list[str] | None = None,
    chat_id: int = 0,
) -> str:
    """Write request to inbox, poll outbox for response."""
    req_id = str(uuid.uuid4())
    request = {
        "id": req_id,
        "chat_id": chat_id,
        "messages": messages[-10:],  # last 10 turns for context
        "memory": memory_snippets or [],
        "ts": time.time(),
    }

    # Write request
    with INBOX.open("a") as f:
        f.write(json.dumps(request, ensure_ascii=False) + "\n")

    # Poll outbox for matching response
    deadline = time.monotonic() + TIMEOUT
    seen_lines: set[int] = set()

    while time.monotonic() < deadline:
        await asyncio.sleep(POLL_INTERVAL)
        if not OUTBOX.exists():
            continue
        lines = OUTBOX.read_text().splitlines()
        for i, line in enumerate(lines):
            if i in seen_lines or not line.strip():
                continue
            seen_lines.add(i)
            try:
                resp = json.loads(line)
                if resp.get("id") == req_id:
                    return resp["content"]
            except json.JSONDecodeError:
                continue

    return "⏳ Ответ не получен. Попробуй написать ещё раз."
