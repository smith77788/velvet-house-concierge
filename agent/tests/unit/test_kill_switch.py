"""Unit tests for kill switch client — mocks Redis."""
import pytest
from unittest.mock import AsyncMock, MagicMock, patch

import sys, os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "../../packages/kill_switch"))
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "../../packages/core"))

from client import KillSwitchClient
from core.enums import KillSwitchState


@pytest.mark.asyncio
async def test_check_returns_kill_all_when_not_connected():
    ks = KillSwitchClient("redis://localhost:6379/0")
    # _client is None — should fail safe
    state = await ks.check()
    assert state == KillSwitchState.KILL_ALL


@pytest.mark.asyncio
async def test_check_returns_kill_all_on_redis_error():
    ks = KillSwitchClient("redis://localhost:6379/0")
    mock_redis = AsyncMock()
    mock_redis.get.side_effect = ConnectionError("Redis down")
    ks._client = mock_redis

    state = await ks.check()
    assert state == KillSwitchState.KILL_ALL


@pytest.mark.asyncio
async def test_check_returns_active_when_key_absent():
    ks = KillSwitchClient("redis://localhost:6379/0")
    mock_redis = AsyncMock()
    mock_redis.get.return_value = None  # key not set
    ks._client = mock_redis

    state = await ks.check()
    assert state == KillSwitchState.ACTIVE


@pytest.mark.asyncio
async def test_check_returns_stored_state():
    ks = KillSwitchClient("redis://localhost:6379/0")
    mock_redis = AsyncMock()
    mock_redis.get.return_value = "INACTIVE"
    ks._client = mock_redis

    state = await ks.check()
    assert state == KillSwitchState.INACTIVE


@pytest.mark.asyncio
async def test_is_operational_true_when_active():
    ks = KillSwitchClient("redis://localhost:6379/0")
    mock_redis = AsyncMock()
    mock_redis.get.return_value = None
    ks._client = mock_redis

    assert await ks.is_operational() is True


@pytest.mark.asyncio
async def test_is_operational_false_when_inactive():
    ks = KillSwitchClient("redis://localhost:6379/0")
    mock_redis = AsyncMock()
    mock_redis.get.return_value = "INACTIVE"
    ks._client = mock_redis

    assert await ks.is_operational() is False
