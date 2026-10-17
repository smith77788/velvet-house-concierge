import assert from "node:assert/strict";
import { greedyBaseline, simulateFrontier } from "./prototype.mjs";

const busy = [
  { resource: "profile:a:dubai", startAt: "2026-10-17T14:00:00Z", endAt: "2026-10-17T15:00:00Z" },
];
const proposals = [
  {
    id: "option-unsafe-buffer",
    requiredTransferBufferMinutes: 45,
    durationMinutes: 90,
    riskScore: 1,
    legs: [
      {
        resource: "profile:a:dubai",
        startAt: "2026-10-17T12:00:00Z",
        endAt: "2026-10-17T13:00:00Z",
      },
      {
        resource: "profile:a:abudhabi",
        startAt: "2026-10-17T13:20:00Z",
        endAt: "2026-10-17T14:30:00Z",
      },
    ],
  },
  {
    id: "option-fast",
    requiredTransferBufferMinutes: 30,
    durationMinutes: 120,
    riskScore: 2,
    legs: [
      {
        resource: "profile:b:dubai",
        startAt: "2026-10-17T12:00:00Z",
        endAt: "2026-10-17T13:00:00Z",
      },
      {
        resource: "profile:b:abudhabi",
        startAt: "2026-10-17T13:40:00Z",
        endAt: "2026-10-17T14:00:00Z",
      },
    ],
  },
  {
    id: "option-low-risk",
    requiredTransferBufferMinutes: 30,
    durationMinutes: 140,
    riskScore: 1,
    legs: [
      {
        resource: "profile:c:dubai",
        startAt: "2026-10-17T12:00:00Z",
        endAt: "2026-10-17T13:00:00Z",
      },
      {
        resource: "profile:c:abudhabi",
        startAt: "2026-10-17T13:40:00Z",
        endAt: "2026-10-17T14:20:00Z",
      },
    ],
  },
];
assert.equal(greedyBaseline(proposals, busy)?.id, "option-unsafe-buffer");
const frontier = simulateFrontier(proposals, busy);
assert.deepEqual(
  frontier.map((item) => item.id),
  ["option-fast", "option-low-risk"],
);
assert.ok(frontier.every((item) => item.proof.transferBufferChecked));
assert.throws(
  () => simulateFrontier([{ id: "bad", requiredTransferBufferMinutes: 0, legs: [] }], []),
  /INVALID_PROPOSAL/,
);
console.log("s2 prototype tests: 4 passed");
