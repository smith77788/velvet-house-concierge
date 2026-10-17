import crypto from "node:crypto";

const ACTIONS_BY_KEY = {
  city: ["match", "availability"],
  availability: ["availability", "quote"],
  service: ["commitment", "quote"],
};

const ALLOWED_KEYS = new Set(Object.keys(ACTIONS_BY_KEY));

function stable(value) {
  return JSON.stringify(value, Object.keys(value).sort());
}
function normalizeClaim(claim) {
  if (!claim || typeof claim !== "object") throw new Error("INVALID_CLAIM");
  if (!/^claim-[a-z0-9-]+$/.test(claim.id)) throw new Error("INVALID_CLAIM");
  if (!ALLOWED_KEYS.has(claim.key)) throw new Error("INVALID_CLAIM");
  if (typeof claim.source !== "string" || !claim.source) throw new Error("INVALID_CLAIM");
  if (typeof claim.value !== "string" || !claim.value) throw new Error("INVALID_CLAIM");
  if (!Number.isFinite(Date.parse(claim.observedAt))) throw new Error("INVALID_CLAIM");
  return { ...claim, value: claim.value.trim() };
}
export function buildLedger({ caseId, claims }) {
  if (!/^case-[0-9]{3}$/.test(caseId)) throw new Error("INVALID_CASE");
  if (!Array.isArray(claims) || claims.length > 64) throw new Error("INVALID_CLAIMS");
  const normalized = claims.map(normalizeClaim);
  const contradictions = [];
  for (const key of ALLOWED_KEYS) {
    const group = normalized.filter((claim) => claim.key === key);
    const values = [...new Set(group.map((claim) => claim.value))];
    if (values.length > 1) {
      contradictions.push({
        id: `contradiction-${crypto.createHash("sha256").update(stable({ caseId, key, values })).digest("hex").slice(0, 12)}`,
        key,
        claimIds: group.map((claim) => claim.id),
        values,
        affectedActions: [...ACTIONS_BY_KEY[key]],
        state: "open",
      });
    }
  }
  return {
    caseId,
    version: 1,
    state: contradictions.length ? "open" : "clear",
    claims: normalized.map((claim) => ({ ...claim })),
    contradictions,
  };
}

export function resolveLedger(ledger, contradictionId, actor, reason) {
  if (!actor || !/^actor-[a-z0-9-]+$/.test(actor)) throw new Error("INVALID_ACTOR");
  if (typeof reason !== "string" || reason.trim().length < 8)
    throw new Error("RESOLUTION_REASON_REQUIRED");
  const target = ledger.contradictions.find((item) => item.id === contradictionId);
  if (!target || target.state !== "open") throw new Error("CONTRADICTION_NOT_OPEN");
  return {
    ...ledger,
    version: ledger.version + 1,
    state: ledger.contradictions.some(
      (item) => item.id !== contradictionId && item.state === "open",
    )
      ? "open"
      : "resolved",
    contradictions: ledger.contradictions.map((item) =>
      item.id === contradictionId
        ? { ...item, state: "resolved", resolution: { actor, reason: reason.trim() } }
        : { ...item },
    ),
  };
}

export function lastWriteWins(claims) {
  const out = new Map();
  for (const claim of claims.map(normalizeClaim)) {
    const current = out.get(claim.key);
    if (!current || Date.parse(claim.observedAt) >= Date.parse(current.observedAt))
      out.set(claim.key, claim);
  }
  return [...out.values()];
}
