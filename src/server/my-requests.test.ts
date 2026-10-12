import { describe, expect, it } from "vitest";
import { firstSteps } from "./my-requests";

describe("request progress for the guest", () => {
  it("keeps the first time each status was reached, in time order", () => {
    expect(
      firstSteps([
        { status: "new", at: "2026-10-12T10:00:00Z" },
        { status: "in_progress", at: "2026-10-12T10:05:00Z" },
        { status: "new", at: "2026-10-12T10:07:00Z" },
        { status: "in_progress", at: "2026-10-12T10:09:00Z" },
        { status: "closed", at: "2026-10-13T09:00:00Z" },
      ]),
    ).toEqual([
      { status: "new", at: "2026-10-12T10:00:00.000Z" },
      { status: "in_progress", at: "2026-10-12T10:05:00.000Z" },
      { status: "closed", at: "2026-10-13T09:00:00.000Z" },
    ]);
  });
  it("ignores unknown statuses", () => {
    expect(firstSteps([{ status: "spam", at: "2026-10-12T10:00:00Z" }])).toEqual([]);
  });
});
