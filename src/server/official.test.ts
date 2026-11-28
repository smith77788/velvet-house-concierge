import { describe, expect, it } from "vitest";
import { checkOfficial, parseCheckInput, paymentTokens, siteHost } from "./official";
import { parseTrustedManagers } from "@/lib/trusted-managers";

const src = {
  telegram: "https://t.me/TrumpCurves_Concierge",
  whatsapp: "https://wa.me/971501234567",
  phone: "8 (999) 123-45-67",
  email: "Concierge@trumpcurves.com",
  channel: "@trumpcurves_news",
  bot: "TrumpCurvesBot",
  sites: ["https://www.trumpcurves.com/", undefined],
  payments: [
    "Карта Т-Банк 2200 7001 2345 6789, получатель Иван И.\nСБП: +7 912 000-11-22",
    "USDT TRC20: TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
  ],
};

describe("parseCheckInput", () => {
  it("recognises every kind of contact a guest may paste", () => {
    expect(parseCheckInput("@Alina_m")).toEqual({ kind: "telegram", value: "alina_m" });
    expect(parseCheckInput("https://t.me/alina_m/")).toEqual({
      kind: "telegram",
      value: "alina_m",
    });
    expect(parseCheckInput("t.me/+AbCdEf")?.kind).toBe("telegram");
    expect(parseCheckInput("+7 999 123 45 67")).toEqual({ kind: "phone", value: "+79991234567" });
    expect(parseCheckInput("2200 7001 2345 6789")).toEqual({
      kind: "payment",
      value: "2200700123456789",
    });
    expect(parseCheckInput("someone@mail.ru")?.kind).toBe("email");
    expect(parseCheckInput("https://trumpcurves-vip.ru/pay")).toEqual({
      kind: "site",
      value: "trumpcurves-vip.ru",
    });
    expect(parseCheckInput("alina_m")?.kind).toBe("telegram");
    expect(parseCheckInput("")).toBeNull();
    expect(parseCheckInput("привет как дела")).toBeNull();
  });
});

describe("checkOfficial", () => {
  it("confirms every approved manager and revokes removed contacts", () => {
    const list = "@manager_one\n@manager_two\n+971 50 222 3333\nTeam@Example.com";
    const sources = { ...src, trustedManagers: parseTrustedManagers(list) };
    for (const input of [
      "https://t.me/Manager_One",
      "@MANAGER_TWO",
      "+971 (50) 222-3333",
      "TEAM@example.com",
    ])
      expect(checkOfficial(input, sources)).toEqual({ status: "official", role: "manager" });
    expect(checkOfficial("@manager_tw0", sources).status).toBe("unknown");
    const removed = { ...src, trustedManagers: parseTrustedManagers("@manager_one") };
    expect(checkOfficial("@manager_two", removed).status).toBe("unknown");
    expect(checkOfficial("@trumpcurves_concierge", removed).status).toBe("official");
    expect(checkOfficial("@manager_two", src).status).toBe("unknown");
  });
  it("confirms the agency's own accounts, site and payment details", () => {
    expect(checkOfficial("@trumpcurves_concierge", src)).toEqual({
      status: "official",
      role: "manager",
    });
    expect(checkOfficial("t.me/trumpcurvesbot", src)).toEqual({ status: "official", role: "bot" });
    const withAliases = { ...src, botAliases: ["TrumpCurvesApp", "@trumpcurves_ai", "", null] };
    expect(checkOfficial("@trumpcurvesapp", withAliases)).toEqual({
      status: "official",
      role: "bot",
    });
    expect(checkOfficial("t.me/TrumpCurves_AI", withAliases).status).toBe("official");
    expect(checkOfficial("@trumpcurvesapp", src).status).toBe("unknown");
    expect(checkOfficial("https://t.me/trumpcurves_news", src).status).toBe("official");
    expect(checkOfficial("+7 999 123-45-67", src)).toEqual({ status: "official", role: "phone" });
    expect(checkOfficial("+971 50 123 4567", src)).toEqual({
      status: "official",
      role: "whatsapp",
    });
    expect(checkOfficial("concierge@trumpcurves.com", src).status).toBe("official");
    expect(checkOfficial("trumpcurves.com", src)).toEqual({ status: "official", role: "site" });
    expect(checkOfficial("2200-7001-2345-6789", src)).toEqual({
      status: "official",
      role: "payment",
    });
    expect(checkOfficial("89120001122", src)).toEqual({ status: "official", role: "payment" });
    expect(checkOfficial("TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE", src).status).toBe("official");
  });

  it("does not confirm look-alikes", () => {
    expect(checkOfficial("@trumpcurves_concierge1", src)).toEqual({
      status: "unknown",
      kind: "telegram",
    });
    expect(checkOfficial("trumpcurves.com.evil.ru", src).status).toBe("unknown");
    expect(checkOfficial("2200 7001 2345 6780", src).status).toBe("unknown");
    expect(checkOfficial("@anything", { bot: null }).status).toBe("unknown");
    expect(checkOfficial("???", src)).toEqual({ status: "invalid" });
  });

  it("never confirms anything when nothing is configured", () => {
    expect(checkOfficial("+7 999 123-45-67", {}).status).toBe("unknown");
    expect(checkOfficial("example.com", { sites: [undefined, ""] }).status).toBe("unknown");
  });
});

describe("helpers", () => {
  it("reads hosts and payment tokens", () => {
    expect(siteHost("https://WWW.Example.com/a?b")).toBe("example.com");
    expect(siteHost("not a host")).toBeNull();
    const t = paymentTokens(src.payments[0]);
    expect(t.digits).toContain("2200700123456789");
    expect(t.digits).toContain("79120001122");
  });
});
