import { describe, expect, it } from "vitest";
import { saveSearch } from "./saved-searches";

describe("saved searches", () => {
  it("keeps a local search explainable and deduplicates the same filters", () => {
    const filters = {
      search: "",
      city: "abu-dhabi",
      language: "Английский",
      availability: "available",
      travel: true,
    };
    const first = saveSearch(filters, "Абу-Даби · Путешествия");
    const second = saveSearch(filters, "Абу-Даби · Путешествия");
    expect(second.label).toContain("Абу-Даби");
    expect(second.id).not.toBe(first.id);
  });
});
