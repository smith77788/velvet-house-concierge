"""Unit tests for Telegram command handlers."""
import pytest
import sys
sys.path.insert(0, "apps/telegram-bot")


@pytest.mark.asyncio
async def test_start_command():
    from handlers.commands import handle_command
    reply = await handle_command("/start", "Иван", 123, daily_cost=0.0, is_owner=False)
    assert reply is not None
    assert "Иван" in reply
    assert "Nevesty Agency" in reply


@pytest.mark.asyncio
async def test_help_command():
    from handlers.commands import handle_command
    reply = await handle_command("/help", "Иван", 123)
    assert reply is not None
    assert "/forget" in reply


@pytest.mark.asyncio
async def test_status_command_shows_cost():
    from handlers.commands import handle_command
    reply = await handle_command("/status", "Иван", 123, daily_cost=1.234)
    assert reply is not None
    assert "$1.2340" in reply


@pytest.mark.asyncio
async def test_forget_returns_sentinel():
    from handlers.commands import handle_command
    reply = await handle_command("/forget", "Иван", 123)
    assert reply == "__FORGET__"


@pytest.mark.asyncio
async def test_stop_owner_returns_sentinel():
    from handlers.commands import handle_command
    reply = await handle_command("/stop", "Иван", 123, is_owner=True)
    assert reply == "__STOP__"


@pytest.mark.asyncio
async def test_stop_non_owner_returns_none():
    from handlers.commands import handle_command
    # Non-owner /stop should not trigger kill switch
    reply = await handle_command("/stop", "Иван", 123, is_owner=False)
    assert reply is None


@pytest.mark.asyncio
async def test_unknown_command_returns_none():
    from handlers.commands import handle_command
    reply = await handle_command("/unknown", "Иван", 123)
    assert reply is None


@pytest.mark.asyncio
async def test_plain_text_returns_none():
    from handlers.commands import handle_command
    reply = await handle_command("привет", "Иван", 123)
    assert reply is None
