import { describe, expect, it } from "vitest";
import {
  aiMayAnswer,
  receptionDraftKey,
  buildReceptionPrompt,
  decide,
  emptyBooking,
  mergeBooking,
  missingFields,
  estimatePrice,
  nudgeText,
  parseHours,
  parseReceptionAnswer,
  paymentMessage,
  quoteFor,
  receptionTurn,
  safeReply,
  type ReceptionState,
} from "./reception";
import { parseAiStaffSettings } from "./settings";
import { reportText } from "./report";

const settings = parseAiStaffSettings({ ai_staff_mode_reception: "auto" });
const state = (over: Partial<ReceptionState> = {}): ReceptionState => ({
  clientId: "c1",
  stage: "collect",
  booking: emptyBooking(),
  leadId: null,
  pendingReply: "",
  pausedUntil: null,
  ...over,
});
const full = { ...emptyBooking(), city: "Москва", date: "25 ноября", time: "20:00" };

describe("AI reception", () => {
  it("merges what the guest said and knows what is missing", () => {
    const b = mergeBooking(emptyBooking(), { city: " Москва ", date: "null", time: 20 });
    expect(b.city).toBe("Москва");
    expect(b.date).toBe("");
    expect(missingFields(b)).toEqual(["date", "time"]);
    expect(mergeBooking(b, { city: "" }).city).toBe("Москва");
  });

  it("never lets a reply carry links, numbers or explicit words", () => {
    expect(safeReply("Отлично, на какое время?")).toBeTruthy();
    expect(safeReply("Пишите @manager_name")).toBeNull();
    expect(safeReply("Карта 4276 1234 5678 9012")).toBeNull();
    expect(safeReply("Интим не обсуждаем")).toBeNull();
    expect(safeReply("https://example.com")).toBeNull();
  });

  it("files the request only when everything is known and confirmed", () => {
    const now = new Date("2026-11-24T12:00:00Z");
    const a = parseReceptionAnswer(
      { reply: "Записала!", booking: full, intent: "booking", confirmed: true },
      emptyBooking(),
    )!;
    const step = decide(state(), a, now);
    expect(step.fileLead).toBe(true);
    expect(step.state.stage).toBe("booked");
    const notYet = decide(state(), { ...a, confirmed: false }, now);
    expect(notYet.fileLead).toBe(false);
    const partial = decide(state(), { ...a, booking: { ...full, time: "" } }, now);
    expect(partial.fileLead).toBe(false);
    // Already filed: a second «да» files nothing.
    expect(decide(state({ stage: "booked" }), a, now).fileLead).toBe(false);
  });

  it("hands over to a person and stays quiet", () => {
    const now = new Date("2026-11-24T12:00:00Z");
    const step = decide(
      state(),
      { reply: "Передаю менеджеру", booking: full, intent: "human", confirmed: false },
      now,
    );
    expect(step.handoff).toBe(true);
    expect(aiMayAnswer(step.state, null, now)).toBe(false);
    expect(aiMayAnswer(step.state, null, new Date("2026-11-25T01:00:00Z"))).toBe(true);
    // A manager answered an hour ago: their conversation.
    expect(aiMayAnswer(state(), new Date("2026-11-24T11:00:00Z"), now)).toBe(false);
    expect(aiMayAnswer(state(), new Date("2026-11-24T08:00:00Z"), now)).toBe(true);
  });

  it("a newer manual answer invalidates an old AI proposal even after the quiet timer", () => {
    const now = new Date("2026-11-24T20:00:00Z");
    const updatedAt = new Date("2026-11-24T10:00:00Z");
    expect(aiMayAnswer(state({ updatedAt }), new Date("2026-11-24T11:00:00Z"), now)).toBe(false);
    expect(aiMayAnswer(state({ updatedAt }), new Date("2026-11-24T10:00:00Z"), now)).toBe(false);
    expect(aiMayAnswer(state({ updatedAt }), new Date("2026-11-24T08:00:00Z"), now)).toBe(true);
  });

  it("binds the approval card to the exact saved draft revision and text", () => {
    const key = receptionDraftKey(
      "11111111-1111-4111-8111-111111111111",
      "2026-11-24 10:00:00.123456+00",
      "Детали",
    );
    expect(key).toMatch(/^[0-9a-f]{16}$/);
    expect(
      Buffer.byteLength("rc:send:11111111-1111-4111-8111-111111111111:" + key),
    ).toBeLessThanOrEqual(64);
    expect(
      receptionDraftKey(
        "11111111-1111-4111-8111-111111111111",
        "2026-11-24 10:00:00.123457+00",
        "Детали",
      ),
    ).not.toBe(key);
    expect(
      receptionDraftKey(
        "11111111-1111-4111-8111-111111111111",
        "2026-11-24 10:00:00.123456+00",
        "Другая дата",
      ),
    ).not.toBe(key);
  });

  it("tells the model the rules, the catalogue and what to ask next", () => {
    const p = buildReceptionPrompt({
      settings,
      brand: "Trump Curves",
      catalogue: [{ name: "Алиса", city: "Москва" }],
      state: state(),
      transcript: "Гость: привет",
    });
    expect(p.system).toContain("Алиса (Москва)");
    expect(p.system).toContain("город, дата, время");
    expect(p.system).toMatch(/интимные/);
    expect(p.system).toMatch(/реквизиты гостю отправляет система/);
  });

  it("retries an unusable answer and reports a provider failure", async () => {
    let n = 0;
    const ask = async () => {
      n++;
      return n === 1
        ? {
            ok: true as const,
            text: "",
            json: { reply: "@spam" },
            provider: "gemini" as const,
            model: "m",
          }
        : {
            ok: true as const,
            text: "",
            json: { reply: "На какой город?", booking: {}, intent: "booking" },
            provider: "gemini" as const,
            model: "m",
          };
    };
    const r = await receptionTurn({
      clientId: "c1",
      settings,
      state: state(),
      brand: "B",
      catalogue: [],
      transcript: "",
      ask,
    });
    expect(r.ok && r.step.reply).toBe("На какой город?");
    const busy = await receptionTurn({
      clientId: "c1",
      settings,
      state: state(),
      brand: "B",
      catalogue: [],
      transcript: "",
      ask: async () => ({ ok: false as const, reason: "busy" as const }),
    });
    expect(busy).toEqual({ ok: false, why: "busy" });
  });
});

describe("AI reception prices and duty", () => {
  const guide = { from: 30_000, currency: "RUB" as const, unit: "2h" as const };
  const cat = [
    { name: "Алиса", city: "Москва", price: guide },
    { name: "Вера", city: "Москва" },
  ];

  it("reads durations", () => {
    expect(parseHours("2 часа")).toBe(2);
    expect(parseHours("3h")).toBe(3);
    expect(parseHours("полтора часа")).toBe(1.5);
    expect(parseHours("4")).toBe(4);
    expect(parseHours("на вечер")).toBeNull();
  });

  it("estimates by the profile's price guide", () => {
    expect(estimatePrice(guide, "2 часа")).toBe(30_000);
    expect(estimatePrice(guide, "5 часов")).toBe(90_000);
    expect(estimatePrice({ ...guide, unit: "hour", from: 500 }, "3 часа")).toBe(1500);
    expect(estimatePrice({ ...guide, unit: "hour" }, "вечер")).toBeNull();
    expect(estimatePrice(null, "2 часа")).toBeNull();
  });

  it("quotes the total and the prepayment, and fills the owner's text", () => {
    const b = { ...full, profile: "Алиса", duration: "4 часа" };
    const q = quoteFor(cat, b, 30)!;
    expect(q.total).toBe(60_000);
    expect(q.deposit).toBe(18_000);
    expect(quoteFor(cat, { ...b, profile: "Вера" }, 30)).toBeNull();
    const msg = paymentMessage(b, q, "Карта Т-Банк, к оплате {предоплата}", "ru");
    expect(msg).toMatch(/Стоимость: <b>60\s000\s₽/);
    expect(msg).toMatch(/к оплате 18\s000\s₽/);
    expect(msg).toContain("пришлите сюда чек");
    expect(paymentMessage(b, null, "Карта", "ru")).toContain("Точную сумму подтвердит менеджер");
  });

  it("puts prices from the catalogue into the prompt", () => {
    const p = buildReceptionPrompt({
      settings,
      brand: "B",
      catalogue: cat,
      state: state(),
      transcript: "",
    });
    expect(p.system).toMatch(/Алиса \(Москва, от 30\s000\s₽ за 2 часа\)/);
    expect(p.system).not.toMatch(/Не называй цены/);
  });

  it("follows up once with what is still missing", () => {
    const st = {
      clientId: "c",
      stage: "collect" as const,
      booking: { ...emptyBooking(), city: "Москва" },
      leadId: null,
    };
    expect(nudgeText(st, "ru", "ty")).toContain("Подскажи дату, время");
    expect(nudgeText({ ...st, stage: "await_payment" }, "ru", "vy")).toContain("пришлите чек");
    expect(nudgeText({ ...st, stage: "booked" }, "ru", "vy")).toBeNull();
  });

  it("reports the day and warns about failing models", () => {
    const t = reportText(
      {
        requests: 10,
        failed: 5,
        dialogs: 3,
        leads: 2,
        awaitingPayment: 1,
        paid: 1,
        handoffs: 0,
        posts: 2,
        draftsWaiting: 0,
      },
      "Ева",
    );
    expect(t).toContain("Заявок оформлено: <b>2</b>");
    expect(t).toContain("ждут оплаты: 1");
    expect(t).toContain("Последние действия");
    expect(t).not.toContain("Проверьте ключи");
  });
});

describe("AI reception guards", async () => {
  const { amountsIn, bookingDay, bookingProblem, moscowNowText, pricesAreKnown } =
    await import("./reception");
  const now = new Date("2026-11-25T00:30:00Z"); // 03:30 МСК, Wednesday

  it("knows today's date in Moscow", () => {
    expect(moscowNowText(now)).toBe("среда, 25 ноября 2026, 03:30 МСК");
  });

  it("reads booking dates and refuses past ones", () => {
    expect(bookingDay("завтра", now)?.toISOString().slice(0, 10)).toBe("2026-11-26");
    expect(bookingDay("27.11.2026", now)?.toISOString().slice(0, 10)).toBe("2026-11-27");
    expect(bookingDay("5 января", now)?.toISOString().slice(0, 10)).toBe("2027-01-05");
    expect(bookingDay("на выходных", now)).toBeNull();
    const b = { ...emptyBooking(), city: "Москва", time: "21:00" };
    expect(bookingProblem({ ...b, date: "20.11.2026" }, now)).toBe("дата уже прошла");
    expect(bookingProblem({ ...b, date: "сегодня" }, now)).toBeNull();
  });

  it("does not file a confirmed booking for a past date", () => {
    const a = {
      reply: "Записала",
      booking: { ...full, date: "20.11.2026" },
      intent: "booking" as const,
      confirmed: true,
    };
    expect(decide(state(), a, now).fileLead).toBe(false);
  });

  it("lets a reply name only known prices", () => {
    const cat = [
      {
        name: "Алиса",
        city: "Москва",
        price: { from: 30_000, currency: "RUB" as const, unit: "2h" as const },
      },
    ];
    expect(amountsIn("от 30 000 ₽ за 2 часа, итого 60000 руб")).toEqual([30_000, 60_000]);
    expect(amountsIn("в 21:00, 25.11")).toEqual([]);
    expect(pricesAreKnown("Алиса — от 30 000 ₽, за 4 часа 60 000 ₽", cat)).toBe(true);
    expect(pricesAreKnown("Для вас скидка: 25 000 ₽", cat)).toBe(false);
  });

  it("tells the model the date and an unknown profile", () => {
    const p = buildReceptionPrompt({
      settings,
      brand: "B",
      catalogue: [{ name: "Алиса", city: "Москва" }],
      state: state({ booking: { ...emptyBooking(), profile: "Кристина", date: "20.11.2026" } }),
      transcript: "",
      now,
    });
    expect(p.system).toContain("Сейчас: среда, 25 ноября 2026");
    expect(p.user).toContain("анкеты «Кристина» нет в каталоге");
    expect(p.user).toContain("дата уже прошла");
  });
});
