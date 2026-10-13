import { describe, expect, it } from "vitest";
import { EMPTY_ANALYTICS, type Analytics } from "./analytics";
import { digestHint, digestText, weekday } from "./digest";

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
});
