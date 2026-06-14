from enum import Enum, auto


class TaskStatus(str, Enum):
    PENDING = "PENDING"
    QUEUED = "QUEUED"
    RUNNING = "RUNNING"
    PAUSED = "PAUSED"
    AWAITING_APPROVAL = "AWAITING_APPROVAL"
    COMPLETED = "COMPLETED"
    FAILED = "FAILED"
    CANCELLED = "CANCELLED"


class RiskLevel(str, Enum):
    LOW = "LOW"          # auto-execute
    MEDIUM = "MEDIUM"    # log + auto-execute
    HIGH = "HIGH"        # require approval
    CRITICAL = "CRITICAL"  # always require approval, irreversible


class AutonomyLevel(str, Enum):
    MANUAL = "MANUAL"          # nothing runs without explicit approval
    SUPERVISED = "SUPERVISED"  # LOW/MEDIUM auto, HIGH/CRITICAL ask
    AUTONOMOUS = "AUTONOMOUS"  # LOW/MEDIUM/HIGH auto, CRITICAL ask


class AgentStatus(str, Enum):
    IDLE = "IDLE"
    BUSY = "BUSY"
    PAUSED = "PAUSED"
    OFFLINE = "OFFLINE"


class WorkerType(str, Enum):
    BROWSER = "BROWSER"
    TERMINAL = "TERMINAL"
    API = "API"


class KillSwitchState(str, Enum):
    ACTIVE = "ACTIVE"    # all operations allowed per autonomy level
    INACTIVE = "INACTIVE"  # graceful pause: finish current, queue new
    KILL_ALL = "KILL_ALL"  # hard stop all operations immediately


class EventType(str, Enum):
    TASK_CREATED = "TASK_CREATED"
    TASK_STARTED = "TASK_STARTED"
    TASK_COMPLETED = "TASK_COMPLETED"
    TASK_FAILED = "TASK_FAILED"
    TASK_APPROVAL_REQUESTED = "TASK_APPROVAL_REQUESTED"
    TASK_APPROVED = "TASK_APPROVED"
    TASK_REJECTED = "TASK_REJECTED"
    KILL_SWITCH_TRIGGERED = "KILL_SWITCH_TRIGGERED"
    COST_LIMIT_APPROACHED = "COST_LIMIT_APPROACHED"
    COST_LIMIT_EXCEEDED = "COST_LIMIT_EXCEEDED"
    LLM_CALL_COMPLETED = "LLM_CALL_COMPLETED"
    MEMORY_STORED = "MEMORY_STORED"
    AGENT_REGISTERED = "AGENT_REGISTERED"
    AGENT_HEARTBEAT = "AGENT_HEARTBEAT"
