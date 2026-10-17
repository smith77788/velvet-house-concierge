import assert from "node:assert/strict";
import { deriveAction, project, staticBaseline } from "./prototype.mjs";

const ready = deriveAction({
  caseId: "case-001",
  version: 2,
  state: "availability",
  permissions: ["leads"],
  blockers: [],
});
assert.equal(ready.status, "ready");
assert.deepEqual(
  ["client", "manager", "bot"].map((surface) => project(ready, surface).actionCode),
  ["verify-availability", "verify-availability", "verify-availability"],
);
assert.equal(
  deriveAction({
    caseId: "case-002",
    version: 1,
    state: "payment",
    permissions: ["leads"],
    blockers: [],
  }).reason,
  "permission_required",
);
assert.equal(
  deriveAction({
    caseId: "case-003",
    version: 1,
    state: "confirmed",
    permissions: [],
    blockers: ["payment_review"],
  }).reason,
  "payment_review",
);
assert.deepEqual(
  deriveAction({
    caseId: "case-004",
    version: 1,
    state: "payment",
    permissions: ["payments"],
    blockers: [],
  }).actions,
  deriveAction({
    caseId: "case-004",
    version: 1,
    state: "payment",
    permissions: ["payments"],
    blockers: [],
  }).actions,
);
assert.equal(staticBaseline("payment").actionCode, "confirm");
console.log("s4 prototype tests: 5 passed");
