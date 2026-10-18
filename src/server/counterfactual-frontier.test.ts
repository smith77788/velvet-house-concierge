import { describe, expect, it } from "vitest";
import {
  CounterfactualFrontierError,
  simulateCounterfactualFrontier,
} from "./counterfactual-frontier";

const base = {
  snapshotVersion: "availability-v17",
  snapshotAgeSeconds: 12,
  busy: [
    { resourceKey: "profile:busy", startAt: "2026-10-17T14:00:00Z", endAt: "2026-10-17T15:00:00Z" },
  ],
};

const option = (
  id: string,
  durationMinutes: number,
  riskScore: number,
  start = "12:00",
  end = "13:00",
) => ({
  id,
  requiredTransferBufferMinutes: 30,
  durationMinutes,
  riskScore,
  legs: [
    {
      resourceKey: `profile:${id}`,
      startAt: `2026-10-17T${start}:00Z`,
      endAt: `2026-10-17T${end}:00Z`,
    },
  ],
});

describe("counterfactual frontier", () => {
  it("returns non-dominated options with a proof that no writes occurred", () => {
    const result = simulateCounterfactualFrontier({
      ...base,
      proposals: [option("fast", 60, 2), option("safe", 90, 1), option("dominated", 100, 3)],
    });
    expect(result.options.map((item) => item.id)).toEqual(["fast", "safe"]);
    expect(result.rejected).toEqual([]);
    expect(result.options.every((item) => item.proof.writesPerformed === false)).toBe(true);
    expect(result.simulationOnly).toBe(true);
  });

  it("rejects resource conflicts and insufficient transfer buffers with reasons", () => {
    const result = simulateCounterfactualFrontier({
      ...base,
      proposals: [
        {
          ...option("busy", 60, 1),
          legs: [
            {
              resourceKey: "profile:busy",
              startAt: "2026-10-17T14:30:00Z",
              endAt: "2026-10-17T15:30:00Z",
            },
          ],
        },
        {
          ...option("buffer", 60, 1),
          legs: [
            {
              resourceKey: "profile:a",
              startAt: "2026-10-17T12:00:00Z",
              endAt: "2026-10-17T13:00:00Z",
            },
            {
              resourceKey: "profile:b",
              startAt: "2026-10-17T13:10:00Z",
              endAt: "2026-10-17T14:00:00Z",
            },
          ],
        },
      ],
    });
    expect(result.options).toEqual([]);
    expect(result.rejected).toEqual([
      { id: "busy", reasons: ["resource_conflict"] },
      { id: "buffer", reasons: ["transfer_buffer_conflict"] },
    ]);
  });

  it("fails closed on stale snapshots without treating stale data as feasible", () => {
    const result = simulateCounterfactualFrontier({
      ...base,
      snapshotAgeSeconds: 121,
      proposals: [option("stale-option", 60, 1)],
    });
    expect(result.freshness).toBe("stale");
    expect(result.options).toEqual([]);
    expect(result.rejected[0]?.reasons).toEqual(["stale_snapshot"]);
    expect(result.writesPerformed).toBe(false);
  });

  it("fails closed when an individual proposal has unknown or stale freshness", () => {
    const result = simulateCounterfactualFrontier({
      ...base,
      proposals: [
        { ...option("unknown-option", 60, 1), uncertainty: "unknown" },
        { ...option("stale-option", 60, 1), uncertainty: "stale" },
      ],
    });
    expect(result.options).toEqual([]);
    expect(result.rejected).toEqual([
      { id: "unknown-option", reasons: ["unknown_snapshot"] },
      { id: "stale-option", reasons: ["stale_snapshot"] },
    ]);
    expect(result.simulationOnly).toBe(true);
  });

  it("rejects malformed ranges, unordered legs and unbounded input", () => {
    expect(() =>
      simulateCounterfactualFrontier({
        ...base,
        proposals: [{ ...option("bad", 60, 1), legs: [] }],
      }),
    ).toThrowError(new CounterfactualFrontierError("INVALID_PROPOSAL"));
    const unordered = simulateCounterfactualFrontier({
      ...base,
      proposals: [
        {
          ...option("unordered", 60, 1),
          legs: [
            { resourceKey: "a", startAt: "2026-10-17T14:00:00Z", endAt: "2026-10-17T15:00:00Z" },
            { resourceKey: "b", startAt: "2026-10-17T14:30:00Z", endAt: "2026-10-17T16:00:00Z" },
          ],
        },
      ],
    });
    expect(unordered.rejected).toEqual([{ id: "unordered", reasons: ["invalid_order"] }]);
    expect(() => simulateCounterfactualFrontier({ ...base, proposals: [] })).toThrow(
      "INVALID_PROPOSAL",
    );
  });

  it("keeps the result bounded and deterministic", () => {
    const input = { ...base, maxOptions: 1, proposals: [option("b", 60, 1), option("a", 60, 1)] };
    const first = simulateCounterfactualFrontier(input);
    const second = simulateCounterfactualFrontier(input);
    expect(first).toEqual(second);
    expect(first.options.map((item) => item.id)).toEqual(["a"]);
  });
});
