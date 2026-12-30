import { afterEach, describe, expect, it } from "vitest";
import { getJobHealth, noteJob, resetJobHealthForTest } from "./job-health";

describe("background job health", () => {
  afterEach(() => resetJobHealthForTest());

  it("counts failures in a row and clears them on the next good pass", () => {
    noteJob("reminders", new Error("boom"), new Date("2026-10-15T10:00:00Z"));
    noteJob("reminders", Object.assign(new Error("boom again"), { code: "ECONNREFUSED" }), new Date("2026-10-15T10:05:00Z"));
    expect(getJobHealth()[0]).toMatchObject({
      name: "reminders",
      failuresInRow: 2,
      lastOkAt: null,
      lastError: "Проблема соединения",
    });
    noteJob("reminders", undefined, new Date("2026-10-15T10:10:00Z"));
    expect(getJobHealth()[0]).toMatchObject({
      failuresInRow: 0,
      lastOkAt: "2026-10-15T10:10:00.000Z",
      lastErrorAt: "2026-10-15T10:05:00.000Z",
    });
  });

  it("never stores raw text, identifiers or credentials", () => {
    noteJob("backup", new Error("PRIVATE_TEXT synthetic@example.invalid user 123456789 key=PRIVATE_KEY"));
    expect(getJobHealth()[0]?.lastError).toBe("Причина не классифицирована");
  });

  it("keeps only fixed categories and never evaluates arbitrary string conversion or accessors", () => {
    for (const [code, label] of [
      ["ENOTFOUND", "Ошибка DNS"],
      ["ETIMEDOUT", "Превышен таймаут"],
      ["53300", "Ошибка доступности базы данных"],
      ["57014", "Операция отменена или прервана"],
      ["PRIVATE_CODE", "Причина не классифицирована"],
    ]) {
      noteJob("backup", Object.assign(new Error("PRIVATE_TEXT"), { code }));
      expect(getJobHealth()[0]?.lastError).toBe(label);
    }
    const error = {
      get code() { throw new Error("must not evaluate"); },
      toString() { throw new Error("must not stringify"); },
    };
    noteJob("backup", error);
    expect(getJobHealth()[0]?.lastError).toBe("Причина не классифицирована");
  });
});
