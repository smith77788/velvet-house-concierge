import { describe, expect, it } from "vitest";
import { draftHasContent, notesWithBudget, parseDraft, DRAFT_TTL_MS } from "./inquiry-draft";

describe("inquiry draft", () => {
  const now = 1_800_000_000_000;
  const raw = (v: object) => JSON.stringify(v);

  it("restores a fresh draft and drops stale or past ones", () => {
    expect(
      parseDraft(raw({ at: now - 1000, notes: "ужин", date: "2026-10-20" }), now, "2026-10-12"),
    ).toMatchObject({ notes: "ужин", date: "2026-10-20" });
    expect(parseDraft(raw({ at: now - DRAFT_TTL_MS - 1, notes: "x" }), now)).toBeNull();
    expect(parseDraft(raw({ at: now, date: "2026-10-01" }), now, "2026-10-12")).toBeNull();
    expect(
      parseDraft(raw({ at: now, date: "2026-10-01", budget: "50k" }), now, "2026-10-12"),
    ).toMatchObject({ date: "", budget: "50k" });
    expect(parseDraft("{broken", now)).toBeNull();
    expect(parseDraft(null, now)).toBeNull();
  });

  it("knows when there is something to keep", () => {
    expect(draftHasContent({ notes: "  " })).toBe(false);
    expect(draftHasContent({ budget: "100" })).toBe(true);
  });

  it("puts the budget first in the notes", () => {
    expect(notesWithBudget("ужин", "до 50 000 ₽")).toBe("Бюджет: до 50 000 ₽\nужин");
    expect(notesWithBudget("", "500$", "en")).toBe("Budget: 500$");
    expect(notesWithBudget(" x ", "")).toBe("x");
  });
});
