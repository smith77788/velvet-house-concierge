import { afterEach, describe, expect, it } from "vitest";
import { getJobHealth, noteJob, resetJobHealthForTest } from "./job-health";

describe("background job health", () => {
  afterEach(() => resetJobHealthForTest());

  it("counts failures in a row and clears them on the next good pass", () => {
    noteJob("reminders", new Error("boom"), new Date("2026-10-15T10:00:00Z"));
    noteJob("reminders", new Error("boom again"), new Date("2026-10-15T10:05:00Z"));
    expect(getJobHealth()[0]).toMatchObject({
      name: "reminders",
      failuresInRow: 2,
      lastOkAt: null,
      lastError: "boom again",
    });
    noteJob("reminders", undefined, new Date("2026-10-15T10:10:00Z"));
    expect(getJobHealth()[0]).toMatchObject({
      failuresInRow: 0,
      lastOkAt: "2026-10-15T10:10:00.000Z",
      lastErrorAt: "2026-10-15T10:05:00.000Z",
    });
  });

  it("keeps ids and phone numbers out of the stored error", () => {
    noteJob("backup", new Error("user 123456789 phone +79991234567 failed"));
    expect(getJobHealth()[0]?.lastError).not.toMatch(/\d{5,}/);
  });
});
