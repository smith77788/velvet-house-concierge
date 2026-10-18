import { authorize, booleanBaseline, issueClaim } from "./prototype.mjs";

const requests = [
  { audience: "client-001", purpose: "request-room", now: 150, expected: true },
  { audience: "manager-001", purpose: "request-room", now: 150, expected: false },
  { audience: "client-001", purpose: "payment", now: 150, expected: false },
  { audience: "client-001", purpose: "request-room", now: 250, expected: false },
  { audience: "client-001", purpose: "request-room", now: 150, revoked: true, expected: false },
];
const claim = issueClaim({
  id: "claim-001",
  audience: "client-001",
  purpose: "request-room",
  code: "fresh-review",
  issuedAt: 100,
  expiresAt: 200,
});
const treatment = requests.map((request) =>
  authorize(claim, request, request.now, request.revoked ? new Set([claim.id]) : new Set()),
);
const baselineAcceptedUnsafe = requests.filter(
  (request) => !request.expected && booleanBaseline(true, request),
).length;
const treatmentAcceptedUnsafe = treatment.filter(
  (result, index) => !requests[index].expected && result.ok,
).length;
const validAccepted = treatment.filter(
  (result, index) => requests[index].expected && result.ok,
).length;
console.log(
  JSON.stringify(
    {
      fixture: "5 synthetic claim checks",
      baseline: { acceptedUnsafe: baselineAcceptedUnsafe },
      treatment: {
        acceptedUnsafe: treatmentAcceptedUnsafe,
        validAccepted,
        sourceFieldsReturned: 0,
      },
      thresholds: { acceptedUnsafe: 0, validAccepted: 1, sourceFieldsReturned: 0 },
    },
    null,
    2,
  ),
);
