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

describe("the rest of the guest's bot in Arabic", () => {
  it("answers /help, /forget and stray commands in Arabic", async () => {
    const { publicHelp, FORGET_TEXT } = await import("./index");
    const help = publicHelp("ar", true);
    expect(help).toMatch(ARABIC);
    expect(help).not.toContain("/forget");
    for (const cmd of ["/premium", "/terms", "/news", "/chats", "/stop", "/check"])
      expect(help).toContain(cmd);
    for (const t of Object.values(FORGET_TEXT.ar)) expect(t).toMatch(ARABIC);
    expect(unknownCommandText("ar", "/stop")).toMatch(ARABIC);
    expect(unknownCommandText("ar", "/cancel")).toMatch(ARABIC);
  });

  it("shows /bonus in Arabic", async () => {
    const { bonusText, privilegesKeyboard } = await import("./loyalty");
    const state = {
      level: "silver",
      levelName: "Silver",
      visits: 1,
      referrals: 0,
      next: { level: "gold", name: "Gold", need: 2 },
      perks: "—",
      refCode: "abcdefgh",
    } as never;
    expect(bonusText(state, "b", "ar")).toMatch(ARABIC);
    const labels = privilegesKeyboard("https://t.me/share", "ar", "https://x.app")
      .inline_keyboard.flat()
      .map((b) => b.text);
    expect(labels.every((t) => ARABIC.test(t))).toBe(true);
  });

  it("sends new-profile alerts and the unfinished-request reminder in Arabic", async () => {
    const { alertMessage } = await import("./profile-alerts");
    const { followupMessage } = await import("./form-followup");
    const alert = alertMessage(
      {
        userId: 1,
        city: "",
        locale: "ar",
        profiles: [{ id: "x", name: "Anna", age: 25, city_slug: "dubai" }],
      } as never,
      "https://x.app",
    );
    expect(alert?.text).toMatch(ARABIC);
    const followup = followupMessage(
      { userId: 1, locale: "ar", profileId: null, profileName: null } as never,
      "https://x.app",
    );
    expect(followup?.text).toMatch(ARABIC);
  });

  it("speaks to the guest in a model chat in their language", async () => {
    const { chatText } = await import("./model-chat");
    for (const lang of ["en", "ar"] as const) {
      const t = chatText(lang);
      expect(t.title("Anna")).toContain("Anna");
      expect(t.leave).toContain("/stop");
      expect(Object.keys(t.refusal)).toEqual(Object.keys(chatText("ru").refusal));
    }
    expect(chatText("ar").intro).toMatch(ARABIC);
    expect(chatText("en").intro).not.toMatch(/[а-я]/i);
  });
});
