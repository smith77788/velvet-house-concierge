"""
Cost tracker with daily hard limit and hourly soft limit.
Uses Redis counters for real-time tracking; flushes to DB every minute.
"""
from __future__ import annotations

import logging
from datetime import datetime, timezone

import redis.asyncio as aioredis

log = logging.getLogger(__name__)

# Redis key patterns
_DAILY_KEY = "cost:daily:{date}"
_HOURLY_KEY = "cost:hourly:{date}:{hour}"


class CostLimitExceeded(Exception):
    """Raised when a hard cost limit would be breached."""


class CostTracker:
    def __init__(
        self,
        redis_url: str,
        daily_hard_limit: float = 20.0,
        hourly_soft_limit: float = 5.0,
    ) -> None:
        self._url = redis_url
        self.daily_hard_limit = daily_hard_limit
        self.hourly_soft_limit = hourly_soft_limit
        self._client: aioredis.Redis | None = None

    async def connect(self) -> None:
        self._client = aioredis.from_url(self._url, decode_responses=True)

    async def close(self) -> None:
        if self._client:
            await self._client.aclose()

    def _keys(self) -> tuple[str, str]:
        now = datetime.now(timezone.utc)
        date_str = now.strftime("%Y-%m-%d")
        hour_str = now.strftime("%H")
        return (
            _DAILY_KEY.format(date=date_str),
            _HOURLY_KEY.format(date=date_str, hour=hour_str),
        )

    async def record(
        self,
        *,
        model: str,
        input_tokens: int,
        output_tokens: int,
        cost_usd: float,
        task_id: str | None = None,
    ) -> None:
        """Record cost; raise CostLimitExceeded if daily hard limit is breached."""
        if self._client is None:
            log.error("CostTracker not connected — skipping cost record")
            return

        daily_key, hourly_key = self._keys()

        pipe = self._client.pipeline()
        pipe.incrbyfloat(daily_key, cost_usd)
        pipe.expire(daily_key, 86_400 * 2)  # keep 2 days
        pipe.incrbyfloat(hourly_key, cost_usd)
        pipe.expire(hourly_key, 7_200)  # keep 2 hours
        results = await pipe.execute()

        daily_total = float(results[0])
        hourly_total = float(results[2])

        log.info(
            "Cost recorded: model=%s tokens=%d+%d cost=$%.4f | daily=$%.2f hourly=$%.2f",
            model, input_tokens, output_tokens, cost_usd, daily_total, hourly_total,
        )

        if daily_total > self.daily_hard_limit:
            log.critical(
                "DAILY HARD LIMIT EXCEEDED: $%.2f > $%.2f", daily_total, self.daily_hard_limit
            )
            raise CostLimitExceeded(
                f"Daily cost limit ${self.daily_hard_limit:.2f} exceeded "
                f"(current: ${daily_total:.2f})"
            )

        if hourly_total > self.hourly_soft_limit:
            log.warning(
                "Hourly soft limit exceeded: $%.2f > $%.2f", hourly_total, self.hourly_soft_limit
            )

    async def get_daily_total(self) -> float:
        if self._client is None:
            return 0.0
        daily_key, _ = self._keys()
        raw = await self._client.get(daily_key)
        return float(raw) if raw else 0.0

    async def get_hourly_total(self) -> float:
        if self._client is None:
            return 0.0
        _, hourly_key = self._keys()
        raw = await self._client.get(hourly_key)
        return float(raw) if raw else 0.0
