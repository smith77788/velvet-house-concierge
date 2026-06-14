FROM python:3.11-slim

WORKDIR /workspace

RUN pip install uv --no-cache-dir

COPY ../../pyproject.toml pyproject.toml
COPY ../../packages packages
COPY . apps/vault-proxy

WORKDIR /workspace/apps/vault-proxy

RUN uv pip install --system -e . -e ../../packages/core

# No EXPOSE — internal service only
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8100"]
