import { describe, expect, it, vi } from "vitest";
import { keepTyping, renderEvening } from "./evening";
import type { EveningView } from "@/server/evening";
import { EMPTY_ASK } from "@/lib/evening-parse";

const view = (rows: EveningView["rows"], extra: Partial<EveningView> = {}): EveningView => ({
  id: "11111111-1111-1111-1111-111111111111",
  leadId: "l",
  tgUserId: 1,
  messageId: 1,
  topicId: null,
  ask: { ...EMPTY_ASK, day: "2026-10-23", time: "21:00", duration: "3h", citySlug: "moscow" },
  state: "open",
  locale: "ru",
  pickedProfileId: null,
  rows,
  ...extra,
});
const row = (id: string, name: string, state: EveningView["rows"][number]["state"]) => ({
  id,
  name,
  agent: true,
  state,
});

describe("the guest's live evening message", () => {
  it("shows answers as they come and offers only those who said yes", () => {
    const waiting = renderEvening(
      view([row("a", "Диана", "waiting"), row("b", "Ника", "manager")]),
      "ru",
    );
    expect(waiting.text).toContain("⏳ Диана: спрашиваю");
    expect(waiting.text).toContain("💬 Ника: уточнит менеджер");
    expect(waiting.kb).toBeUndefined();

    const answered = renderEvening(view([row("a", "Диана", "yes"), row("b", "Алиса", "no")]), "ru");
    expect(answered.text).toContain("Выберите");
    const cbs = answered
      .kb!.inline_keyboard.flat()
      .map((b) => ("callback_data" in b ? b.callback_data : ""));
    expect(cbs).toEqual(["ev:pick:11111111-1111-1111-1111-111111111111:a"]);
  });

  it("says when nobody confirmed, and when the guest has picked", () => {
    expect(renderEvening(view([row("a", "Алиса", "no")]), "ru").text).toContain("Пока никто");
    expect(
      renderEvening(
        view([row("a", "Диана", "yes")], { state: "picked", pickedProfileId: "a" }),
        "en",
      ).text,
    ).toContain("You chose <b>Диана</b>");
  });

  it("shows the price guide next to those who said yes", () => {
    const price = { from: 30000, currency: "RUB" as const, unit: "2h" as const };
    const text = renderEvening(
      view([
        { ...row("a", "Диана", "yes"), price },
        { ...row("b", "Ника", "no"), price },
      ]),
      "ru",
    ).text;
    expect(text).toContain("✅ Диана: свободна и согласна · от 30 000 ₽");
    expect(text).toContain("❌ Ника: не сможет\n");
  });
});

describe("keepTyping", () => {
  it("keeps «typing…» on while a slow step runs and stops after", () => {
    vi.useFakeTimers();
    try {
      let pings = 0;
      const stop = keepTyping({ replyWithChatAction: async () => void pings++ });
      expect(pings).toBe(1);
      vi.advanceTimersByTime(10_000);
      expect(pings).toBe(3);
      stop();
      vi.advanceTimersByTime(10_000);
      expect(pings).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });
});
