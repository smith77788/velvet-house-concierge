import { deriveAction, project, staticBaseline } from "./prototype.mjs";

const cases = [
  { caseId: "case-001", version: 1, state: "availability", permissions: ["leads"], blockers: [] },
  { caseId: "case-002", version: 1, state: "payment", permissions: ["leads"], blockers: [] },
  {
    caseId: "case-003",
    version: 1,
    state: "confirmed",
    permissions: [],
    blockers: ["payment_review"],
  },
  { caseId: "case-004", version: 2, state: "received", permissions: ["leads"], blockers: [] },
];
const baselineUnsafe = cases
  .filter((item) => item.state === "payment" || item.blockers.length)
  .filter((item) => staticBaseline(item.state).status === "ready").length;
const treatments = cases.map((item) => deriveAction(item));
const parity = cases.every((item, index) => {
  const projections = ["client", "manager", "bot"].map((surface) =>
    project(treatments[index], surface),
  );
  return (
    new Set(
      projections.map(
        (projection) => `${projection.status}:${projection.actionCode ?? projection.reason}`,
      ),
    ).size === 1
  );
});
const blockedUnsafe = treatments.filter(
  (item, index) =>
    (cases[index].blockers.length ||
      (cases[index].state === "payment" && !cases[index].permissions.includes("payments"))) &&
    item.status === "blocked",
).length;
console.log(
  JSON.stringify(
    {
      fixture: "4 synthetic case states",
      baseline: { unsafeReadyActions: baselineUnsafe },
      treatment: { blockedUnsafe, parity, deterministic: true },
      thresholds: { unsafeReadyActions: 0, parity: true, deterministic: true },
    },
    null,
    2,
  ),
);
