import { describe, expect, it } from "vitest";
import { EMPTY_ANALYTICS, type Analytics } from "./analytics";
import { digestHint, digestText, staleCalendarsText, tightDays, weekday } from "./digest";

const week = (over: Partial<Analytics> = {}): Analytics => ({ ...EMPTY_ANALYTICS(7), ...over });

describe("weekly digest", () => {
  it("knows the weekday of an agency day", () => {
    expect(weekday("2026-10-12")).toBe(1);
    expect(weekday("2026-10-18")).toBe(7);
  });

  it("summarises the week against the previous one", () => {
    const a = week({
      totals: { visits: 120, profileVisits: 80, priceVisits: 30, leads: 9, leadsFromTelegram: 4 },
      response: { taken: 9, medianMinutes: 12, within1h: 8 },
      profiles: [{ profileId: "x", name: "Алиса <b>", views: 40, priceClicks: 10, leads: 3 }],
      cities: [{ city: "Москва", leads: 6 }],
    });
    const t = digestText({
      from: "2026-10-05",
      to: "2026-10-11",
      cur: a,
      prev: { visits: 100, leads: 9 },
    });
    expect(t).toContain("Итоги недели: 5 октября – 11 октября");
    expect(t).toContain("Посетители: <b>120</b> (▲ 20% к прошлой неделе)");
    expect(t).toContain("Заявки: <b>9</b> (как на прошлой неделе)");
    expect(t).toContain("Конверсия в заявку: <b>7,5%</b>");
    expect(t).toContain("медиана <b>12 мин</b>");
    expect(t).toContain("1. Алиса &lt;b&gt;: 3 заяв., 40 просм.");
    expect(t).toContain("Больше всего заявок: Москва");
    expect(t).not.toContain("Пик заявок");
  });

  it("names the busiest two-hour window of the week", () => {
    const demandHours = EMPTY_ANALYTICS(7).demandHours.map((r) => [...r]);
    demandHours[4][21] = 3;
    demandHours[4][22] = 2;
    const t = digestText({
      from: "2026-10-05",
      to: "2026-10-11",
      cur: week({ demandHours }),
      prev: { visits: 0, leads: 0 },
    });
    expect(t).toContain("Пик заявок: Пт 21:00–23:00 (5)");
  });

  it("shows where new people came from and flags ads that bring no requests", () => {
    const t = digestText({
      from: "2026-10-05",
      to: "2026-10-11",
      cur: week(),
      prev: { visits: 0, leads: 0 },
      sources: [
        { label: "lux", own: true, people: 14, requested: 0, paid: 0 },
        { label: "наш канал", own: false, people: 6, requested: 2, paid: 1 },
      ],
    });
    expect(t).toContain("Откуда пришли новые люди в бот");
    expect(t).toContain("наш канал: 6 чел. · заявки 2 · оплатили 1");
    expect(t).toContain("Ссылка «lux» привела 14 чел., но ни одной заявки");
  });

  it("warns about coming days with requests and almost no free profiles", () => {
    const demand = {
      profiles: 3,
      rows: [
        { day: "2026-10-13", requests: 1, busy: 2 },
        { day: "2026-10-14", requests: 0, busy: 3 },
        { day: "2026-10-15", requests: 2, busy: 0 },
        { day: "2026-10-16", requests: 2, busy: 1 },
      ],
    };
    expect(tightDays(demand)).toEqual(["2026-10-13", "2026-10-16"]);
    expect(tightDays({ profiles: 0, rows: demand.rows })).toEqual([]);
    const t = digestText({
      from: "2026-10-05",
      to: "2026-10-11",
      cur: week({}),
      prev: { visits: 0, leads: 0 },
      demand,
    });
    expect(t).toContain("почти не осталось свободных анкет на вт, 13 октября, пт, 16 октября");
  });

  it("points at the biggest leak", () => {
    expect(
      digestHint(
        week({
          totals: {
            visits: 50,
            profileVisits: 30,
            priceVisits: 10,
            leads: 5,
            leadsFromTelegram: 0,
          },
          response: { taken: 5, medianMinutes: 90, within1h: 2 },
        }),
      ),
    ).toContain("дольше часа");
    expect(
      digestHint(
        week({ profiles: [{ profileId: "x", name: "Ника", views: 25, priceClicks: 0, leads: 0 }] }),
      ),
    ).toContain("«Ника»");
    expect(digestHint(week())).toBeNull();
  });

  it("names in-demand profiles whose calendars went stale", () => {
    const t = staleCalendarsText([
      { id: "a", name: "Алиса <b>", leads: 3, checkedAt: "2026-10-01T10:00:00Z" },
      { id: "b", name: "Вера", leads: 1, checkedAt: null },
    ]);
    expect(t).toContain("Проверьте календари анкет");
    expect(t).toContain("• Алиса &lt;b&gt;: 3 заяв. за 2 недели");
    expect(t).toContain("• Вера: 1 заяв. за 2 недели, календарь ещё ни разу не заполняли");
    expect(t).toContain("«Календарь актуален»");
  });
});
