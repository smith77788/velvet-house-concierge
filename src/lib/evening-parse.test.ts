import { describe, expect, it } from "vitest";
import { EMPTY_ASK, mergeAsk, parseEvening } from "./evening-parse";

const today = "2026-10-20"; // Tuesday

describe("evening in one sentence", () => {
  it("reads a typical Russian request", () => {
    expect(
      parseEvening("Завтра около девяти, часа на три, как в прошлый раз, в Москве", today),
    ).toEqual({
      day: "2026-10-21",
      time: "21:00",
      duration: "3h",
      citySlug: "moscow",
      names: [],
      likeBefore: true,
    });
  });

  it("reads dates, weekdays and times", () => {
    expect(parseEvening("в пятницу в 22:30", today)).toMatchObject({
      day: "2026-10-23",
      time: "22:30",
    });
    expect(parseEvening("25 октября на ужин в Дубае", today)).toMatchObject({
      day: "2026-10-25",
      duration: "dinner",
      citySlug: "dubai",
    });
    expect(parseEvening("15.01 на сутки", today)).toMatchObject({
      day: "2027-01-15",
      duration: "24h",
    });
    expect(parseEvening("сегодня в 8 вечера на 2 часа, спб", today)).toMatchObject({
      day: today,
      time: "20:00",
      duration: "2h",
      citySlug: "saint-petersburg",
    });
    expect(parseEvening("tomorrow at 10 for the weekend", today)).toMatchObject({
      day: "2026-10-21",
      time: "22:00",
      duration: "weekend",
    });
  });

  it("finds catalogue names in any case", () => {
    expect(
      parseEvening("хочу с Дианой или кого-то как Алиса", today, ["Диана", "Алиса", "Ника"]).names,
    ).toEqual(["Диана", "Алиса"]);
  });

  it("keeps only well-formed AI values", () => {
    const base = { ...EMPTY_ASK, day: "2026-10-21", names: ["Диана"] };
    expect(
      mergeAsk(base, {
        day: "завтра" as never,
        time: "21:00",
        duration: "3h",
        citySlug: "atlantis",
        names: ["Ника"],
      }),
    ).toEqual({
      ...base,
      time: "21:00",
      duration: "3h",
      names: ["Диана", "Ника"],
    });
  });
});
