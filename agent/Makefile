.PHONY: help install sync lint typecheck test test-unit test-integration \
        up down logs ps migrate build clean fmt

PYTHON := python3
UV := uv
DC := docker compose -f infra/compose/docker-compose.dev.yml
DC_CORE := docker compose -f infra/compose/docker-compose.core.yml

help:  ## Show this help
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) \
		| awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-22s\033[0m %s\n", $$1, $$2}'

install:  ## Install uv and sync all workspace packages
	pip install uv --quiet
	$(UV) sync --all-packages

sync:  ## Re-sync workspace dependencies
	$(UV) sync --all-packages

fmt:  ## Format code with ruff
	$(UV) run ruff format .
	$(UV) run ruff check --fix .

lint:  ## Lint with ruff
	$(UV) run ruff check .

typecheck:  ## Type-check with mypy
	$(UV) run mypy packages/ apps/ workers/

test:  ## Run all tests
	$(UV) run pytest tests/ -v --cov=packages --cov-report=term-missing

test-unit:  ## Run unit tests only
	$(UV) run pytest tests/unit/ -v

test-integration:  ## Run integration tests (requires Docker services)
	$(UV) run pytest tests/integration/ -v

up:  ## Start all dev services (Docker)
	$(DC) up -d

down:  ## Stop all dev services
	$(DC) down

logs:  ## Tail logs for all services
	$(DC) logs -f

ps:  ## Show running containers
	$(DC) ps

migrate:  ## Run all DB migrations
	$(UV) run python infra/migrations/operational/001_initial.py
	$(UV) run python infra/migrations/knowledge/001_extensions.py

up-core:  ## Start minimal conversational stack (bot + 2x Postgres)
	$(DC_CORE) up -d

down-core:  ## Stop minimal conversational stack
	$(DC_CORE) down

logs-core:  ## Tail bot logs (conversational stack)
	$(DC_CORE) logs -f telegram-bot

build:  ## Build all Docker images
	$(DC) build

build-core:  ## Build telegram-bot image only
	$(DC_CORE) build telegram-bot

clean:  ## Remove __pycache__ and .pytest_cache
	find . -type d -name __pycache__ -exec rm -rf {} + 2>/dev/null || true
	find . -type d -name .pytest_cache -exec rm -rf {} + 2>/dev/null || true
	find . -type d -name .mypy_cache -exec rm -rf {} + 2>/dev/null || true
	find . -name "*.pyc" -delete 2>/dev/null || true
