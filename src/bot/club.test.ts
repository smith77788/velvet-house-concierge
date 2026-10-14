import { describe, expect, it, vi } from "vitest";

const logged: { userId: number; text: string; delivered: boolean }[] = [];
vi.mock("@/server/dialogs", () => ({
  logBotMessage: async (userId: number, text: string, delivered = true) => {
    logged.push({ userId, text, delivered });
  },
}));

const { htmlToPlain, isAlreadyRefunded, sendToGuest } = await import("./club");

describe("club bot helpers", () => {
  it("recognises Telegram's CHARGE_ALREADY_REFUNDED answer only", () => {
    expect(isAlreadyRefunded({ description: "Bad Request: CHARGE_ALREADY_REFUNDED" })).toBe(true);
    expect(
      isAlreadyRefunded(
        new Error(
          "Call to 'refundStarPayment' failed! (400: Bad Request: CHARGE_ALREADY_REFUNDED)",
        ),
      ),
    ).toBe(true);
    expect(isAlreadyRefunded({ description: "Bad Request: CHARGE_NOT_FOUND" })).toBe(false);
    expect(isAlreadyRefunded(null)).toBe(false);
  });

  it("turns an HTML bot message into plain text for the CRM history", () => {
    expect(htmlToPlain("✦ <b>Открыт</b> (Москва &amp; Сочи) до <b>1 мая</b> &lt;3")).toBe(
      "✦ Открыт (Москва & Сочи) до 1 мая <3",
    );
  });

  it("archives bot-initiated guest messages, delivered or not", async () => {
    logged.length = 0;
    const ok = { sendMessage: vi.fn(async () => ({ message_id: 1 })) };
    await sendToGuest(ok as never, 42, "<b>Привет</b>", { parse_mode: "HTML" });
    expect(ok.sendMessage).toHaveBeenCalledWith(42, "<b>Привет</b>", { parse_mode: "HTML" });

    const blocked = {
      sendMessage: vi.fn(async () => {
        throw new Error("Forbidden: bot was blocked by the user");
      }),
    };
    await expect(sendToGuest(blocked as never, 43, "a <b> plain")).rejects.toThrow(/blocked/);
    expect(logged).toEqual([
      { userId: 42, text: "Привет", delivered: true },
      { userId: 43, text: "a <b> plain", delivered: false },
    ]);
  });
});
