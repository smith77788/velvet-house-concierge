import { buildLedger } from "./prototype.mjs";

const cases = Array.from({ length: 12 }, (_, index) => {
  const id = `case-${String(index + 1).padStart(3, "0")}`;
  const contradiction = index < 4;
  return {
    caseId: id,
    claims: [
      {
        id: `claim-${index}-a`,
        key: "city",
        value: "dubai",
        source: "source-a",
        observedAt: "2026-10-17T10:00:00Z",
      },
      {
        id: `claim-${index}-b`,
        key: "city",
        value: contradiction ? "abu-dhabi" : "dubai",
        source: "source-b",
        observedAt: "2026-10-17T11:00:00Z",
      },
    ],
  };
});

const ledgers = cases.map(buildLedger);
const detected = ledgers.filter((item) => item.contradictions.length > 0).length;
const cleanFalsePositives = ledgers
  .slice(4)
  .filter((item) => item.contradictions.length > 0).length;
const preservedClaims = ledgers.filter((item) => item.claims.length === 2).length;
const blockedActions = ledgers.filter(
  (item) =>
    item.contradictions.length > 0 &&
    item.contradictions.every((c) => c.affectedActions.includes("availability")),
).length;
console.log(
  JSON.stringify(
    {
      fixture: "12 synthetic cases; 4 contradictions; 8 clean",
      baseline: { silentConflicts: 4, preservedConflictingClaims: 0 },
      treatment: { detected, cleanFalsePositives, preservedClaims, blockedActions },
      thresholds: { detected: 4, cleanFalsePositives: 0, preservedClaims: 12, blockedActions: 4 },
    },
    null,
    2,
  ),
);
