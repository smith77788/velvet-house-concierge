"""
Vault client — communicates with the vault-proxy sidecar (internal only, no external ports).

LLM context only ever receives CredentialRef objects.
Actual secret values live in RAM for < 100ms during the call and are never logged.
"""
from __future__ import annotations

import logging

import httpx

from core.models import CredentialRef

log = logging.getLogger(__name__)


class VaultClient:
    """
    Thin client for the vault-proxy internal service.
    All secret resolution happens inside vault-proxy; this client
    passes only CredentialRef and gets back the resolved value
    for immediate use — it is never stored or logged.
    """

    def __init__(self, proxy_url: str = "http://vault-proxy:8100") -> None:
        self._proxy_url = proxy_url.rstrip("/")

    async def resolve(self, ref: CredentialRef) -> str:
        """
        Resolve a CredentialRef to its plaintext value.
        The returned string must be used immediately and discarded.
        Do NOT store, log, or pass this value to any LLM.
        """
        async with httpx.AsyncClient(timeout=5.0) as client:
            resp = await client.post(
                f"{self._proxy_url}/resolve",
                json={"ref_id": ref.ref_id, "service": ref.service, "key_name": ref.key_name},
            )
            resp.raise_for_status()
            # value is used inline — caller must not persist it
            return resp.json()["value"]

    async def health(self) -> bool:
        try:
            async with httpx.AsyncClient(timeout=2.0) as client:
                resp = await client.get(f"{self._proxy_url}/health")
                return resp.status_code == 200
        except Exception:
            return False
