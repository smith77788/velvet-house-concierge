import assert from "node:assert/strict";
import { authorize, booleanBaseline, issueClaim } from "./prototype.mjs";

const claim = issueClaim({
  id: "claim-001",
  audience: "client-001",
  purpose: "request-room",
  code: "fresh-review",
  issuedAt: 100,
  expiresAt: 200,
});
assert.deepEqual(authorize(claim, { audience: "client-001", purpose: "request-room" }, 150), {
  ok: true,
  derivedCode: "fresh-review",
});
assert.equal(
  authorize(claim, { audience: "manager-001", purpose: "request-room" }, 150).reason,
  "wrong_audience",
);
assert.equal(
  authorize(claim, { audience: "client-001", purpose: "payment" }, 150).reason,
  "wrong_purpose",
);
assert.equal(
  authorize(claim, { audience: "client-001", purpose: "request-room" }, 200).reason,
  "expired",
);
assert.equal(
  authorize(claim, { audience: "client-001", purpose: "request-room" }, 150, new Set([claim.id]))
    .reason,
  "revoked",
);
assert.equal(booleanBaseline(true, { audience: "other", purpose: "payment" }), true);
console.log("s3 prototype tests: 6 passed");
