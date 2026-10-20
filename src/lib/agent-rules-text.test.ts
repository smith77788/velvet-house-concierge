import { describe, expect, it } from "vitest";
import { rulesFromText } from "./agent-rules-text";
import { DEFAULT_RULES } from "./model-agent";

const today = "2026-10-20";
const read = (s: string, cur = DEFAULT_RULES) => rulesFromText(s, cur, today);

describe("rules in her own words", () => {
  it("reads days", () => {
    expect(read("работаю пт-вс").days).toEqual([4, 5, 6]);
    expect(read("с понедельника по четверг").days).toEqual([0, 1, 2, 3]);
    expect(read("только по выходным").days).toEqual([5, 6]);
    expect(read("каждый день кроме воскресенья").days).toEqual([0, 1, 2, 3, 4, 5]);
    expect(read("среда и суббота").days).toEqual([2, 5]);
  });

  it("reads formats", () => {
    expect(read("только вечер и ужин").durations).toEqual(["evening", "dinner"]);
    expect(read("без суток и без поездок").durations).toEqual([
      "2h",
      "3h",
      "evening",
      "dinner",
      "weekend",
    ]);
  });

  it("reads a pause and keeps what the text does not mention", () => {
    const r = read("в отпуске до 7 ноября");
    expect(r.pausedUntil).toBe("2026-11-07");
    expect(r.days).toEqual(DEFAULT_RULES.days);
    expect(read("неделю не работаю").pausedUntil).toBe("2026-10-26");
    expect(
      read("снова работаю", { ...DEFAULT_RULES, pausedUntil: "2026-11-07" }).pausedUntil,
    ).toBeNull();
  });

  it("reads a whole sentence", () => {
    expect(
      read("Работаю пт–вс, только вечер и ужин; с 1 по 7 ноября в отпуске, до 07.11"),
    ).toMatchObject({
      days: [4, 5, 6],
      durations: ["evening", "dinner"],
      pausedUntil: "2026-11-07",
    });
  });
});
