FROM python:3.11-slim

WORKDIR /app

RUN pip install uv --no-cache-dir

# Copy workspace root for uv
COPY ../../pyproject.toml /workspace/pyproject.toml
COPY ../../packages /workspace/packages
COPY . /workspace/apps/telegram-bot

WORKDIR /workspace/apps/telegram-bot

RUN uv pip install --system -e . -e ../../packages/core -e ../../packages/kill_switch

CMD ["python", "main.py"]
