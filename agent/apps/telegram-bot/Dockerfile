FROM python:3.11-slim

WORKDIR /app

# Install system deps
RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc libpq-dev && rm -rf /var/lib/apt/lists/*

# Install dependencies
COPY apps/telegram-bot/pyproject.toml /app/pyproject.toml
RUN pip install --no-cache-dir \
    "httpx>=0.27" \
    "asyncpg>=0.29" \
    "anthropic>=0.28" \
    "openai>=1.30"

# Copy shared packages
COPY packages/core /app/packages/core
COPY packages/kill_switch /app/packages/kill_switch

# Install shared packages
RUN pip install --no-cache-dir -e /app/packages/core -e /app/packages/kill_switch

# Copy app source
COPY apps/telegram-bot/ /app/

WORKDIR /app

CMD ["python", "main.py"]
