from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

from .enums import (
    AgentStatus,
    AutonomyLevel,
    KillSwitchState,
    RiskLevel,
    TaskStatus,
    WorkerType,
)


def _now() -> datetime:
    return datetime.utcnow()


def _uuid() -> str:
    return str(uuid.uuid4())


@dataclass
class Task:
    id: str = field(default_factory=_uuid)
    project_id: str | None = None
    parent_task_id: str | None = None
    title: str = ""
    description: str = ""
    status: TaskStatus = TaskStatus.PENDING
    risk_level: RiskLevel = RiskLevel.LOW
    worker_type: WorkerType | None = None
    payload: dict[str, Any] = field(default_factory=dict)
    result: dict[str, Any] = field(default_factory=dict)
    error: str | None = None
    idempotency_key: str | None = None
    created_at: datetime = field(default_factory=_now)
    updated_at: datetime = field(default_factory=_now)
    started_at: datetime | None = None
    completed_at: datetime | None = None


@dataclass
class Agent:
    id: str = field(default_factory=_uuid)
    name: str = ""
    worker_type: WorkerType = WorkerType.API
    status: AgentStatus = AgentStatus.IDLE
    current_task_id: str | None = None
    autonomy_level: AutonomyLevel = AutonomyLevel.SUPERVISED
    capabilities: list[str] = field(default_factory=list)
    metadata: dict[str, Any] = field(default_factory=dict)
    registered_at: datetime = field(default_factory=_now)
    last_heartbeat: datetime = field(default_factory=_now)


@dataclass
class Project:
    id: str = field(default_factory=_uuid)
    name: str = ""
    description: str = ""
    owner_id: str = ""
    autonomy_level: AutonomyLevel = AutonomyLevel.SUPERVISED
    budget_usd: float | None = None
    spent_usd: float = 0.0
    metadata: dict[str, Any] = field(default_factory=dict)
    created_at: datetime = field(default_factory=_now)
    updated_at: datetime = field(default_factory=_now)


@dataclass
class KillSwitch:
    """Singleton — only one row exists in DB (id=1)."""
    id: int = 1
    state: KillSwitchState = KillSwitchState.ACTIVE
    reason: str | None = None
    triggered_by: str | None = None
    triggered_at: datetime | None = None
    updated_at: datetime = field(default_factory=_now)


@dataclass
class CredentialRef:
    """Opaque reference passed to LLM context — never the actual secret."""
    ref_id: str
    service: str
    key_name: str
    # actual value is NEVER stored here; vault-proxy resolves it at call time
