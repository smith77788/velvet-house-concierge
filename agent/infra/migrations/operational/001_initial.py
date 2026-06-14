"""
Operational DB — initial schema.
Run: python infra/migrations/operational/001_initial.py
"""
from __future__ import annotations

import asyncio
import os

import asyncpg

DDL = """
-- Enable TimescaleDB if available
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Projects
CREATE TABLE IF NOT EXISTS projects (
    id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name        TEXT NOT NULL,
    description TEXT,
    owner_id    TEXT NOT NULL,
    autonomy_level TEXT NOT NULL DEFAULT 'SUPERVISED',
    budget_usd  NUMERIC(10,4),
    spent_usd   NUMERIC(10,4) NOT NULL DEFAULT 0,
    metadata    JSONB NOT NULL DEFAULT '{}',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Agents registry
CREATE TABLE IF NOT EXISTS agents (
    id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name            TEXT NOT NULL,
    worker_type     TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'IDLE',
    current_task_id UUID,
    autonomy_level  TEXT NOT NULL DEFAULT 'SUPERVISED',
    capabilities    TEXT[] NOT NULL DEFAULT '{}',
    metadata        JSONB NOT NULL DEFAULT '{}',
    registered_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_heartbeat  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Tasks
CREATE TABLE IF NOT EXISTS tasks (
    id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    project_id       UUID REFERENCES projects(id),
    parent_task_id   UUID REFERENCES tasks(id),
    title            TEXT NOT NULL,
    description      TEXT,
    status           TEXT NOT NULL DEFAULT 'PENDING',
    risk_level       TEXT NOT NULL DEFAULT 'LOW',
    worker_type      TEXT,
    assigned_agent   UUID REFERENCES agents(id),
    payload          JSONB NOT NULL DEFAULT '{}',
    result           JSONB NOT NULL DEFAULT '{}',
    error            TEXT,
    idempotency_key  TEXT UNIQUE,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    started_at       TIMESTAMPTZ,
    completed_at     TIMESTAMPTZ
);

-- Idempotency log (DB-level, Redis is primary)
CREATE TABLE IF NOT EXISTS idempotency_log (
    key         TEXT PRIMARY KEY,
    task_id     UUID REFERENCES tasks(id),
    state       TEXT NOT NULL DEFAULT 'PROCESSING',
    result      JSONB,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    resolved_at TIMESTAMPTZ
);

-- Sessions (Telegram user sessions)
CREATE TABLE IF NOT EXISTS sessions (
    id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    chat_id     BIGINT NOT NULL UNIQUE,
    user_id     BIGINT NOT NULL,
    username    TEXT,
    state       JSONB NOT NULL DEFAULT '{}',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Kill switch singleton
CREATE TABLE IF NOT EXISTS kill_switch (
    id          INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    state       TEXT NOT NULL DEFAULT 'ACTIVE',
    reason      TEXT,
    triggered_by TEXT,
    triggered_at TIMESTAMPTZ,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO kill_switch (id, state) VALUES (1, 'ACTIVE')
    ON CONFLICT (id) DO NOTHING;

-- System config
CREATE TABLE IF NOT EXISTS system_config (
    key         TEXT PRIMARY KEY,
    value       JSONB NOT NULL,
    description TEXT,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Cost ledger (TimescaleDB hypertable if available, else regular table)
CREATE TABLE IF NOT EXISTS cost_ledger (
    id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    task_id     UUID REFERENCES tasks(id),
    model       TEXT NOT NULL,
    input_tokens  INT NOT NULL DEFAULT 0,
    output_tokens INT NOT NULL DEFAULT 0,
    cost_usd    NUMERIC(10,6) NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Events log (TimescaleDB hypertable if available)
CREATE TABLE IF NOT EXISTS events_log (
    id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    event_type  TEXT NOT NULL,
    actor_id    TEXT,
    payload     JSONB NOT NULL DEFAULT '{}',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Audit log — append only (trigger enforces no UPDATE)
CREATE TABLE IF NOT EXISTS audit_log (
    id            BIGSERIAL PRIMARY KEY,
    actor_id      TEXT NOT NULL,
    action        TEXT NOT NULL,
    resource_type TEXT NOT NULL,
    resource_id   TEXT NOT NULL,
    payload       JSONB NOT NULL DEFAULT '{}',
    risk_level    TEXT NOT NULL DEFAULT 'LOW',
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Prevent UPDATE on audit_log at DB level
CREATE OR REPLACE FUNCTION audit_log_no_update()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'audit_log is append-only: UPDATE is not allowed';
END;
$$;

DROP TRIGGER IF EXISTS no_update_audit_log ON audit_log;
CREATE TRIGGER no_update_audit_log
    BEFORE UPDATE ON audit_log
    FOR EACH ROW EXECUTE FUNCTION audit_log_no_update();

-- Indexes
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id);
CREATE INDEX IF NOT EXISTS idx_tasks_created ON tasks(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_events_type ON events_log(event_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_log(actor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_cost_created ON cost_ledger(created_at DESC);
"""


async def main() -> None:
    dsn = (
        f"postgresql://{os.environ.get('OPERATIONAL_DB_USER', 'agent')}:"
        f"{os.environ.get('OPERATIONAL_DB_PASSWORD', '')}@"
        f"{os.environ.get('OPERATIONAL_DB_HOST', 'localhost')}:"
        f"{os.environ.get('OPERATIONAL_DB_PORT', '5432')}/"
        f"{os.environ.get('OPERATIONAL_DB_NAME', 'agent_ops')}"
    )
    conn = await asyncpg.connect(dsn)
    try:
        await conn.execute(DDL)
        print("Operational DB migration 001 applied successfully.")
    finally:
        await conn.close()


if __name__ == "__main__":
    asyncio.run(main())
