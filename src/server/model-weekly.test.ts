import { describe, expect, it } from "vitest";
import { modelWeeklyText, pickTips, trend, type ModelWeekProfile } from "./model-weekly";

const p = (over: Partial<ModelWeekProfile> = {}): ModelWeekProfile => ({
  id: "1",
  name: "Аня",
  city: "moscow",
  views: 120,
  viewsPrev: 100,
  favorites: 4,
  requests: 3,
  chats: 1,
  cityRank: 2,
  cityTotal: 30,
  tips: [],
  price: null,
  canBoost: false,
  ...over,
});

describe("model weekly report", () => {
  it("picks at most two tips, calendar first once guests ask", () => {
    expect(pickTips({ requests: 2, photos: 1, calendarFresh: false, hasAgent: false })).toEqual([
      "calendar",
      "photos",
    ]);
    expect(pickTips({ requests: 0, photos: 1, calendarFresh: false, hasAgent: false })).toEqual([
      "photos",
      "calendar",
    ]);
    expect(pickTips({ requests: 0, photos: 8, calendarFresh: true, hasAgent: false })).toEqual([
      "agent",
    ]);
    expect(pickTips({ requests: 5, photos: 8, calendarFresh: true, hasAgent: true })).toEqual([]);
  });

  it("suspects the price only with many views, no requests and a price well above the city's", () => {
    const price = { from: 50_000, median: 30_000, currency: "RUB" as const };
    const base = { photos: 8, calendarFresh: false, hasAgent: true, price };
    expect(pickTips({ ...base, requests: 0, views: 40 })).toEqual(["price", "calendar"]);
    expect(pickTips({ ...base, requests: 1, views: 40 })).toEqual(["calendar"]);
    expect(pickTips({ ...base, requests: 0, views: 5 })).toEqual(["calendar"]);
    expect(
      pickTips({ ...base, requests: 0, views: 40, price: { ...price, from: 33_000 } }),
    ).toEqual(["calendar"]);
    const text = modelWeeklyText({
      profiles: [p({ requests: 0, views: 40, price, tips: ["price"] })],
    });
    expect(text).toContain("Ваша цена от 50 000 ₽");
    expect(text).toContain("обычно от 30 000 ₽");
  });

  it("compares with the week before only when there is one", () => {
    expect(trend(120, 100)).toContain("+20%");
    expect(trend(70, 100)).toContain("−30%");
    expect(trend(5, 0)).toBe("");
  });

  it("writes one profile with its numbers, rank and tips", () => {
    const text = modelWeeklyText({ profiles: [p({ tips: ["calendar"] })] });
    expect(text).toContain("Аня · итоги недели");
    expect(text).toContain("Просмотры: <b>120</b> (+20% к прошлой неделе)");
    expect(text).toContain("Заявки: <b>3</b> · личные чаты: <b>1</b>");
    expect(text).toContain("🏆 2-е место");
    expect(text).toContain("календаре");
  });

  it("names each profile for an agency and stays kind on a quiet week", () => {
    const text = modelWeeklyText({
      profiles: [
        p({ name: "A<b>", views: 0, viewsPrev: 0, requests: 0, chats: 0, favorites: 0 }),
        p({ id: "2", name: "B", views: 0, viewsPrev: 0, requests: 0, chats: 0, favorites: 0 }),
      ],
    });
    expect(text).toContain("Ваши анкеты за неделю");
    expect(text).toContain("A&lt;b&gt;");
    expect(text).not.toContain("место");
    expect(text).toContain("Неделя была тихой");
  });
});
