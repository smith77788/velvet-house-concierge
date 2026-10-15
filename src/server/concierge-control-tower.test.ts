import { describe, expect, it } from "vitest";
import { buildConciergeControlTower } from "./concierge-control-tower";

const clock = new Date("2026-10-15T10:00:00.000Z");

describe("AI Concierge Control Tower", () => {
  it("returns an explainable deterministic decision for a multilingual search", () => {
    const result = buildConciergeControlTower(
      "Брюнетка, Дубай, 25 лет, английский, на этой неделе",
      { referenceDate: clock },
    );
    expect(result.engine).toBe("deterministic_fallback");
    expect(result.status).toBe("ready");
    expect(result.filters).toMatchObject({
      citySlugs: ["dubai"],
      age: { min: 25, max: 25 },
      languages: ["Английский"],
    });
    expect(result.explanations.map((item) => item.key)).toEqual(
      expect.arrayContaining(["city", "age", "language", "period"]),
    );
    expect(result.unresolved).toEqual([]);
    expect(result.explanations.every((item) => item.source === "deterministic_parser")).toBe(true);
  });

  it("routes pricing, booking and availability to a manager instead of inventing answers", () => {
    for (const query of [
      "сколько стоит Дубай",
      "book Dubai tomorrow",
      "кто свободен в Дубае сегодня",
    ]) {
      const result = buildConciergeControlTower(query, { referenceDate: clock });
      expect(result.status).toBe("manager_review");
      expect(result.handoffReason).toBe("scenario_needs_manager");
    }
  });

  it("asks for clarification when there are no safe constraints", () => {
    const result = buildConciergeControlTower("хочу что-нибудь особенное", {
      referenceDate: clock,
    });
    expect(result.status).toBe("clarify");
    expect(result.handoffReason).toBe("ambiguous_terms");
    expect(result.filters.citySlugs).toEqual([]);
  });

  it("keeps Arabic locale and never fabricates inventory", () => {
    const result = buildConciergeControlTower("أبحث عن فتاة في دبي عمر 25 سنة تتحدث الإنجليزية", {
      referenceDate: clock,
    });
    expect(result.locale).toBe("ar");
    expect(result.reply).toContain("دبي");
    expect(result).not.toHaveProperty("profiles");
  });
});
