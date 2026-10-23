import { describe, expect, it } from "vitest";
import { foldFunnel, median, type FunnelLead } from "./funnel";

const lead = (source: string, p: Partial<FunnelLead> = {}): FunnelLead => ({
  source,
  answered: false,
  waiting: false,
  paid: false,
  lost: false,
  done: false,
  answerMinutes: null,
  ...p,
});

describe("source funnel", () => {
  it("takes the middle of the answer times", () => {
    expect(median([])).toBeNull();
    expect(median([30, 10, 20])).toBe(20);
    expect(median([10, 21])).toBe(16);
  });

  it("puts the source with waiting requests first and counts each stage", () => {
    const leads = [
      ...Array.from({ length: 6 }, () =>
        lead("site", { answered: true, paid: true, done: true, answerMinutes: 12 }),
      ),
      lead("lux", { waiting: true }),
      lead("lux", { answered: true, lost: true, answerMinutes: 90 }),
    ];
    const rows = foldFunnel(
      leads,
      new Map([
        ["site", 9],
        ["tg_organic", 3],
      ]),
      true,
      {
        lux: "Партнёрский канал",
      },
    );
    expect(rows.map((r) => r.source)).toEqual(["lux", "site", "tg_organic"]);
    expect(rows[0]).toMatchObject({
      note: "Партнёрский канал",
      requests: 2,
      answered: 1,
      waiting: 1,
      lost: 1,
      done: 0,
      doneRate: 0,
      medianAnswerMinutes: 90,
    });
    expect(rows[1]).toMatchObject({
      people: 9,
      requests: 6,
      done: 6,
      doneRate: 100,
      note: "Заявка с сайта",
    });
    expect(rows[2]).toMatchObject({ people: 3, requests: 0, doneRate: null });
  });

  it("hides small groups from managers but always shows waiting requests", () => {
    const rows = foldFunnel(
      [lead("lux", { waiting: true }), lead("lux", { done: true })],
      new Map(),
      false,
    );
    expect(rows[0]).toMatchObject({ requests: null, done: null, waiting: 1, doneRate: null });
  });
});
