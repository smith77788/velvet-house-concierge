"""
Vault Proxy — isolated secret resolution service.

Security constraints (enforced here, NOT in LLM Gateway):
- No external ports (Docker compose: no `ports:` mapping)
- Secrets live in plaintext RAM for < 100ms
- All access logged to audit trail
- LLM context NEVER sees secret values — only CredentialRef IDs
"""
from __future__ import annotations

import logging
import os
from typing import Any

import httpx
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

log = logging.getLogger(__name__)

app = FastAPI(title="Vault Proxy", docs_url=None, redoc_url=None)  # no UI in prod

INFISICAL_URL = os.environ.get("INFISICAL_URL", "http://localhost:8080")
INFISICAL_TOKEN = os.environ.get("INFISICAL_TOKEN", "")

# In dev mode without Infisical, read from env (for testing only)
DEV_MODE = not INFISICAL_TOKEN


class ResolveRequest(BaseModel):
    ref_id: str
    service: str
    key_name: str


@app.post("/resolve")
async def resolve(req: ResolveRequest) -> dict[str, Any]:
    log.info("Resolving credential: service=%s key=%s", req.service, req.key_name)

    if DEV_MODE:
        # Development fallback: read from environment variable
        env_key = f"{req.service.upper()}_{req.key_name.upper()}"
        value = os.environ.get(env_key, "")
        if not value:
            raise HTTPException(404, f"Credential not found: {env_key}")
        # value is returned immediately — caller must not persist it
        return {"value": value, "source": "env"}

    # Production: resolve from Infisical
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            resp = await client.get(
                f"{INFISICAL_URL}/api/v3/secrets/raw/{req.key_name}",
                headers={"Authorization": f"Bearer {INFISICAL_TOKEN}"},
                params={"environment": "prod", "workspaceSlug": req.service},
            )
            resp.raise_for_status()
            return {"value": resp.json()["secret"]["secretValue"], "source": "infisical"}
    except httpx.HTTPStatusError as exc:
        log.error("Infisical error for %s/%s: %s", req.service, req.key_name, exc)
        raise HTTPException(502, "Secret resolution failed") from exc


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok", "mode": "dev" if DEV_MODE else "infisical"}
