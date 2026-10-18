import { describe, expect, it } from "vitest";
import { parseSmartSearch } from "./smart-search";

const clock = new Date("2026-10-15T10:00:00.000Z"); // Thursday

describe("smart search parser", () => {
  it("extracts Russian city, age, languages and this-week period", () => {
    const result = parseSmartSearch("Ищу девушку 25 лет в Дубае, английский, на этой неделе", {
      referenceDate: clock,
    });
    expect(result.locale).toBe("ru");
    expect(result.filters).toMatchObject({
      citySlugs: ["dubai"],
      age: { min: 25, max: 25 },
      languages: ["Английский"],
      period: { kind: "this_week", from: "2026-10-12", to: "2026-10-18" },
      availability: null,
      requestType: "profile_search",
    });
    expect(result.needsClarification).toBe(false);
    expect(result.handoff).toBeNull();
    expect(result.reply).toContain("Дубай");
  });

  it("understands conversational Russian language forms", () => {
    const result = parseSmartSearch("Дубай, говорит по-английски завтра", {
      locale: "ru",
      referenceDate: new Date("2026-10-18T10:00:00.000Z"),
    });
    expect(result.filters.languages).toEqual(["Английский"]);
    expect(result.unresolved).not.toContain("английски");
  });

  it("supports English age spellings and multiple cities", () => {
    const result = parseSmartSearch(
      "Dubai or Abu Dhabi, ages 25-30, English and Arabic, available this weekend",
      { referenceDate: clock },
    );
    expect(result.locale).toBe("en");
    expect(result.filters.citySlugs).toEqual(["abu-dhabi", "dubai"]);
    expect(result.filters.age).toEqual({ min: 25, max: 30 });
    expect(result.filters.languages).toEqual(["Английский", "Арабский"]);
    expect(result.filters.period).toEqual({
      kind: "weekend",
      from: "2026-10-17",
      to: "2026-10-18",
    });
    expect(result.filters.availability).toBe("available");
  });

  it.each(["25 y", "25 yo", "25 y/o", "25 years", "25 years old", "25 лет", "25 سنة"])(
    "recognises the age spelling %s",
    (ageText) => {
      const result = parseSmartSearch(`Dubai ${ageText}`);
      expect(result.filters.citySlugs).toEqual(["dubai"]);
      expect(result.filters.age).toEqual({ min: 25, max: 25 });
    },
  );

  it("extracts Arabic filters and keeps the response Arabic", () => {
    const result = parseSmartSearch("أبحث عن فتاة في دبي عمر 25 سنة تتحدث الإنجليزية هذا الأسبوع", {
      referenceDate: clock,
    });
    expect(result.locale).toBe("ar");
    expect(result.filters.citySlugs).toEqual(["dubai"]);
    expect(result.filters.age).toEqual({ min: 25, max: 25 });
    expect(result.filters.languages).toEqual(["Английский"]);
    expect(result.filters.period?.kind).toBe("this_week");
    expect(result.reply).toContain("فهمت");
  });

  it("classifies pricing, booking and availability without inventing prices or bookings", () => {
    expect(parseSmartSearch("сколько стоит Дубай").filters.requestType).toBe("pricing");
    expect(parseSmartSearch("book a profile in Dubai").filters.requestType).toBe("booking");
    expect(parseSmartSearch("кто свободен в Дубае сегодня").filters.requestType).toBe(
      "availability_check",
    );
    expect(parseSmartSearch("сколько стоит Дубай").reply).toContain("не буду придумывать");
    expect(parseSmartSearch("book a profile in Dubai").handoff).toMatchObject({
      required: true,
      reason: "manager_required",
      target: "concierge",
    });
    expect(parseSmartSearch("book a profile in Dubai").reply).not.toContain(
      "бронирование подтверждено",
    );
  });

  it("understands availability and next-week intent in English", () => {
    const result = parseSmartSearch(
      "show available models in Abu Dhabi next week, Arabic speaking",
      {
        referenceDate: clock,
      },
    );
    expect(result.filters).toMatchObject({
      citySlugs: ["abu-dhabi"],
      languages: ["Арабский"],
      availability: "available",
      period: { kind: "next_week", from: "2026-10-19", to: "2026-10-25" },
    });
    expect(result.unresolved).toEqual([]);
    expect(result.handoff).toBeNull();
  });

  it("understands Arabic availability and Arabic-Indic dates", () => {
    const result = parseSmartSearch("أريد عارضة متاحة في دبي غداً تتحدث العربية", {
      referenceDate: clock,
    });
    expect(result.locale).toBe("ar");
    expect(result.filters).toMatchObject({
      citySlugs: ["dubai"],
      languages: ["Арабский"],
      availability: "available",
      period: { kind: "tomorrow", from: "2026-10-16", to: "2026-10-16" },
    });
    expect(result.unresolved).toEqual([]);
  });

  it("returns explainable unresolved filters and a concierge clarification handoff", () => {
    const result = parseSmartSearch(
      "нужна девушка из неизвестного места, говорит по Portuguese на следующий месяц",
    );
    expect(result.needsClarification).toBe(true);
    expect(result.unresolvedFilters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: "city", reason: "unknown_city" }),
        expect.objectContaining({
          field: "language",
          reason: "unknown_language",
          value: "portuguese",
        }),
        expect.objectContaining({ field: "date", reason: "unsupported_date" }),
      ]),
    );
    expect(result.unresolvedFilters.every((item) => item.explanation.length > 0)).toBe(true);
    expect(result.handoff).toMatchObject({ reason: "clarification", target: "concierge" });
    expect(result.reply).toContain("Уточните");
  });

  it("asks for clarification on ambiguous input and never creates a city or result", () => {
    const result = parseSmartSearch("нужна хорошая девушка из неизвестного места");
    expect(result.needsClarification).toBe(true);
    expect(result.filters.citySlugs).toEqual([]);
    expect(result.filters.age).toBeNull();
    expect(result.filters.languages).toEqual([]);
    expect(result.filters.period).toBeNull();
    expect(result.reply).toContain("город");
    expect(result.reply).not.toMatch(/найден|подобрал|available|found/i);
  });

  it("ignores bare numbers, invalid ages and unknown cities", () => {
    const result = parseSmartSearch("London 12, 2030-10-01");
    expect(result.filters.citySlugs).toEqual([]);
    expect(result.filters.age).toBeNull();
    expect(result.filters.period).toEqual({ kind: "date", from: "2030-10-01", to: "2030-10-01" });
    expect(result.reply).not.toContain("London");
  });

  it("normalises explicit dates and weekdays deterministically", () => {
    expect(parseSmartSearch("Dubai 15.10.2026", { referenceDate: clock }).filters.period).toEqual({
      kind: "date",
      from: "2026-10-15",
      to: "2026-10-15",
    });
    expect(parseSmartSearch("Dubai on Friday", { referenceDate: clock }).filters.period).toEqual({
      kind: "weekday",
      from: "2026-10-16",
      to: "2026-10-16",
    });
    expect(parseSmartSearch("Dubai ١٥/١٠/٢٠٢٦", { referenceDate: clock }).filters.period).toEqual({
      kind: "date",
      from: "2026-10-15",
      to: "2026-10-15",
    });
  });

  it("truncates hostile or oversized input at the server parser boundary", () => {
    const result = parseSmartSearch("Dubai ".padEnd(1000, "x"));
    expect(result.query.length).toBe(500);
    expect(result.filters.citySlugs).toEqual(["dubai"]);
  });
});
