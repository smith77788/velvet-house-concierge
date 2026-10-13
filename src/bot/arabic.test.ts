import { describe, expect, it } from "vitest";
import { guestAppKeyboard, nonAdminHint, unavailableDeepLink, unknownCommandText } from "./index";
import { langOf, welcomeMessage } from "./welcome";
import { reviewText } from "@/server/reviews";

// Guests whose Telegram is in Arabic hear the bot in Arabic, not English.

const ARABIC = /[؀-ۿ]/;

describe("bot in Arabic", () => {
  it("detects Arabic from the Telegram language code", () => {
    expect(langOf("ar")).toBe("ar");
    expect(langOf("ar-AE")).toBe("ar");
    expect(langOf("ru")).toBe("ru");
    expect(langOf(null)).toBe("ru");
    expect(langOf("de")).toBe("en");
  });

  it("greets, guides and labels buttons in Arabic", () => {
    expect(nonAdminHint("ar")).toMatch(ARABIC);
    expect(unavailableDeepLink("ar", "profile")).toMatch(ARABIC);
    expect(unknownCommandText("ar", "/foo")).toMatch(ARABIC);
    const kb = guestAppKeyboard("ar", "https://example.com");
    const labels = kb!.inline_keyboard.flat().map((b) => b.text);
    expect(labels.every((t) => ARABIC.test(t))).toBe(true);
  });

  it("sends the welcome series and review messages in Arabic", async () => {
    const msg = await welcomeMessage(
      { userId: 1, step: 2, city: "", locale: "ar" },
      "https://example.com",
    );
    expect(msg?.text).toMatch(ARABIC);
    expect(msg?.text).toContain("18+");
    for (const k of ["invite", "later", "skipped", "askText", "thanks"] as const) {
      expect(reviewText(k, "ar")).toMatch(ARABIC);
    }
    expect(reviewText("thanks", "en")).not.toMatch(ARABIC);
  });
});

describe("payment terms in the guest's language", () => {
  it("answers /terms and /paysupport in Russian, English and Arabic", async () => {
    const { termsText, paysupportText } = await import("./club");
    expect(termsText("ru")).toContain("18+");
    expect(termsText("en")).toContain("Adults only (18+)");
    expect(termsText("ar")).toMatch(ARABIC);
    expect(paysupportText("en")).toContain("Payment support");
    expect(paysupportText("ar-AE")).toMatch(ARABIC);
    expect(paysupportText(undefined)).toContain("Поддержка");
  });
});

describe("private catalogue offer in the guest's language", () => {
  it("shows the /premium offer in English and Arabic", async () => {
    const { sendClubOffer } = await import("./club");
    const sent: Array<{ text: string; markup: unknown }> = [];
    const ctx = (code: string) =>
      ({
        from: { id: 0, language_code: code },
        reply: async (text: string, o: { reply_markup: unknown }) => {
          sent.push({ text, markup: o.reply_markup });
        },
      }) as never;
    await sendClubOffer(ctx("en"), "https://example.com");
    await sendClubOffer(ctx("ar"), "https://example.com");
    await sendClubOffer(ctx("ru"), "https://example.com");
    expect(sent[0].text).toContain("private catalogue");
    expect(sent[0].text).toContain("30 days");
    expect(sent[1].text).toMatch(ARABIC);
    expect(JSON.stringify(sent[1].markup)).toContain("premium?lang=ar");
    expect(sent[2].text).toContain("Закрытый каталог");
  });
});
