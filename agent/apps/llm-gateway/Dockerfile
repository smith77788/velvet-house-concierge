FROM python:3.11-slim

WORKDIR /workspace

RUN pip install uv --no-cache-dir

COPY ../../pyproject.toml pyproject.toml
COPY ../../packages packages
COPY . apps/llm-gateway

WORKDIR /workspace/apps/llm-gateway

RUN uv pip install --system -e . \
    -e ../../packages/core \
    -e ../../packages/cost \
    -e ../../packages/kill_switch \
    -e ../../packages/audit

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
