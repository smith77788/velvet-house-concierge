import assert from "node:assert/strict";
import { buildLedger, lastWriteWins, resolveLedger } from "./prototype.mjs";

const claims = [
  {
    id: "claim-city-a",
    key: "city",
    value: "dubai",
    source: "planner",
    observedAt: "2026-10-17T10:00:00Z",
  },
  {
    id: "claim-city-b",
    key: "city",
    value: "abu-dhabi",
    source: "manager",
    observedAt: "2026-10-17T11:00:00Z",
  },
  {
    id: "claim-service-a",
    key: "service",
    value: "included",
    source: "catalog",
    observedAt: "2026-10-17T10:00:00Z",
  },
  {
    id: "claim-service-b",
    key: "service",
    value: "separate",
    source: "manager",
    observedAt: "2026-10-17T11:00:00Z",
  },
];

const ledger = buildLedger({ caseId: "case-001", claims });
assert.equal(ledger.contradictions.length, 2);
assert.deepEqual(
  lastWriteWins(claims).map((item) => item.value),
  ["abu-dhabi", "separate"],
);
assert.deepEqual(ledger.contradictions[0].claimIds, ["claim-city-a", "claim-city-b"]);
assert.throws(
  () => resolveLedger(ledger, ledger.contradictions[0].id, "actor-001", "short"),
  /RESOLUTION_REASON_REQUIRED/,
);
const resolved = resolveLedger(
  ledger,
  ledger.contradictions[0].id,
  "actor-001",
  "confirmed with manager",
);
assert.equal(resolved.version, 2);
assert.equal(resolved.claims.length, claims.length);
assert.equal(resolved.contradictions[0].state, "resolved");
assert.throws(
  () => buildLedger({ caseId: "case-001", claims: [{ ...claims[0], key: "unknown" }] }),
  /INVALID_CLAIM/,
);
console.log("s1 prototype tests: 5 passed");
