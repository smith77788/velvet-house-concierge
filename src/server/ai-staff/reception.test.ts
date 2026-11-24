import { describe, expect, it } from "vitest";
import {
  aiMayAnswer,
  buildReceptionPrompt,
  decide,
  emptyBooking,
  mergeBooking,
  missingFields,
  parseReceptionAnswer,
  receptionTurn,
  safeReply,
  type ReceptionState,
} from "./reception";
import { parseAiStaffSettings } from "./settings";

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
    const a = parseReceptionAnswer(
      { reply: "Записала!", booking: full, intent: "booking", confirmed: true },
      emptyBooking(),
    )!;
    const step = decide(state(), a);
    expect(step.fileLead).toBe(true);
    expect(step.state.stage).toBe("booked");
    const notYet = decide(state(), { ...a, confirmed: false });
    expect(notYet.fileLead).toBe(false);
    const partial = decide(state(), { ...a, booking: { ...full, time: "" } });
    expect(partial.fileLead).toBe(false);
    // Already filed: a second «да» files nothing.
    expect(decide(state({ stage: "booked" }), a).fileLead).toBe(false);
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
