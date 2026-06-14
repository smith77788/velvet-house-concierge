# Agent — Autonomous AI System

Monorepo for the Nevesty Agency autonomous AI agent. Python + uv workspace.

## Quick start

```bash
cp .env.example .env   # fill in BOT_TOKEN, API keys, etc.
make install           # install all workspace packages
make up                # start Docker services (Postgres x2, Redis, etc.)
make migrate           # apply DB migrations
make test              # run test suite
```

## Structure

```
apps/           — runnable services
  telegram-bot/    — user interface (long-polling bot)
  llm-gateway/     — all LLM calls go through here (kill-switch + cost guard)
  vault-proxy/     — secret resolver, internal only, no external ports
  strategic-executive/ — goal decomposition
  agent-orchestrator/  — task dispatch + approval gates
  memory-service/  — 4-tier memory (Hot/Warm/Cold/Glacier)

packages/       — shared libraries
  core/          — enums, models, config
  kill_switch/   — Redis-backed kill switch (fail-safe = KILL_ALL when Redis down)
  audit/         — append-only audit logger
  cost/          — daily hard limit + hourly soft limit tracker
  events/        — Redis Streams event bus
  idempotency/   — dedup store for task/API calls
  vault/         — CredentialRef client (no secrets in LLM context)

workers/        — execution engines
  browser-worker/  — Playwright stealth automation
  terminal-worker/ — sandboxed command execution
  api-worker/      — idempotent HTTP client

infra/
  compose/       — Docker Compose (dev + prod)
  migrations/    — DB schema migrations
  monitoring/    — Prometheus config
```

## Critical invariants

1. Kill switch checked BEFORE every action — fail-safe returns KILL_ALL when Redis is down
2. LLM context NEVER contains secret values — only CredentialRef IDs
3. Audit log is append-only — DB trigger blocks UPDATE
4. Cost hard limit $20/day — LLM Gateway enforces this before every call
5. CRITICAL risk actions ALWAYS require owner approval — no exception

## Running a single service

```bash
# Telegram bot (requires Redis + LLM Gateway)
cd apps/telegram-bot && python main.py

# LLM Gateway
cd apps/llm-gateway && uvicorn main:app --port 8000
```

## Tests

```bash
make test-unit        # 18 unit tests, no external deps
make test-integration # requires Docker services running
```
