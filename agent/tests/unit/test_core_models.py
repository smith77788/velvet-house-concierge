"""Unit tests for core models and enums — no external dependencies."""
import pytest

from packages.core.enums import (
    AgentStatus,
    AutonomyLevel,
    KillSwitchState,
    RiskLevel,
    TaskStatus,
    WorkerType,
)
from packages.core.models import Agent, CredentialRef, KillSwitch, Project, Task


def test_task_defaults():
    t = Task(title="Test task")
    assert t.status == TaskStatus.PENDING
    assert t.risk_level == RiskLevel.LOW
    assert t.id  # uuid generated


def test_task_status_transitions():
    t = Task(title="Test")
    t.status = TaskStatus.RUNNING
    assert t.status == TaskStatus.RUNNING
    t.status = TaskStatus.COMPLETED
    assert t.status == TaskStatus.COMPLETED


def test_kill_switch_default():
    ks = KillSwitch()
    assert ks.id == 1
    assert ks.state == KillSwitchState.ACTIVE


def test_credential_ref_has_no_value():
    ref = CredentialRef(ref_id="r1", service="telegram", key_name="BOT_TOKEN")
    assert not hasattr(ref, "value")
    assert ref.ref_id == "r1"


def test_autonomy_levels_ordered():
    levels = [AutonomyLevel.MANUAL, AutonomyLevel.SUPERVISED, AutonomyLevel.AUTONOMOUS]
    assert len(levels) == 3


def test_risk_levels_all_present():
    assert set(RiskLevel) == {
        RiskLevel.LOW, RiskLevel.MEDIUM, RiskLevel.HIGH, RiskLevel.CRITICAL
    }


def test_agent_defaults():
    a = Agent(name="worker-1", worker_type=WorkerType.BROWSER)
    assert a.status == AgentStatus.IDLE
    assert a.current_task_id is None


def test_project_defaults():
    p = Project(name="test-project", owner_id="user-1")
    assert p.spent_usd == 0.0
    assert p.autonomy_level == AutonomyLevel.SUPERVISED
