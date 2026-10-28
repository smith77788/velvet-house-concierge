import { describe, expect, it } from "vitest";
import { contactKey, NO_RISK, riskBlock, riskLines, sameContact } from "./lead-risk";

describe("lead risk: contact keys", () => {
  it("compares phones by their last ten digits, whatever the formatting", () => {
    const a = contactKey("phone", "+7 (999) 123-45-67");
    const b = contactKey("whatsapp", "89991234567");
    expect(a).toEqual({ kind: "phone", value: "9991234567" });
    expect(sameContact(a, b)).toBe(true);
    expect(contactKey("phone", "12-34")).toBeNull();
  });

  it("reads a Telegram username from @name or a t.me link, case-insensitive", () => {
    expect(contactKey("telegram", "@Ivan_Guest")).toEqual({ kind: "tg", value: "ivan_guest" });
    expect(contactKey("telegram", "https://t.me/ivan_guest")).toEqual({
      kind: "tg",
      value: "ivan_guest",
    });
    expect(contactKey("phone", "t.me/ivan_guest")).toEqual({ kind: "tg", value: "ivan_guest" });
  });

  it("lowercases e-mails and ignores text that is no contact at all", () => {
    expect(contactKey("email", " Guest@Mail.RU ")).toEqual({
      kind: "email",
      value: "guest@mail.ru",
    });
    expect(contactKey("phone", "позвоните вечером")).toBeNull();
    expect(contactKey("telegram", "")).toBeNull();
    expect(sameContact(null, null)).toBe(false);
  });
});

describe("lead risk: card lines", () => {
  it("stays silent for an ordinary guest", () => {
    expect(riskLines(NO_RISK)).toEqual([]);
    expect(riskBlock({ ...NO_RISK, recentRequests: 1, vanished: 1 })).toBeNull();
  });

  it("puts a stop-list match first and escapes its reason", () => {
    const lines = riskLines({
      stoplisted: "не пришёл <b>",
      otherAccounts: 2,
      recentRequests: 2,
      vanished: 3,
    });
    expect(lines[0]).toContain("Контакт совпадает с клиентом из стоп-листа");
    expect(lines[0]).toContain("не пришёл &lt;b&gt;");
    expect(lines[1]).toContain("с 2 других аккаунтов");
    expect(lines[2]).toContain("3-я заявка от этого гостя за сутки");
    expect(lines[3]).toContain("пропадал 3 раза");
    expect(riskBlock({ ...NO_RISK, otherAccounts: 1 })).toMatch(
      /^🛡 <b>Сигналы риска<\/b>\n.*1 другого аккаунта/,
    );
  });
});
