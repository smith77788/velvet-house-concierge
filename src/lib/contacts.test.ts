import { describe, expect, it } from "vitest";
import {
  checkContacts,
  contactLinks,
  hasContacts,
  normalizePhone,
  normalizeTelegram,
  parseContactsText,
} from "./contacts";

describe("normalizeTelegram", () => {
  it("accepts @name, t.me links and bare names", () => {
    expect(normalizeTelegram("@Alina_m")).toBe("Alina_m");
    expect(normalizeTelegram("https://t.me/alina_m")).toBe("alina_m");
    expect(normalizeTelegram("t.me/alina_m/")).toBe("alina_m");
    expect(normalizeTelegram("alina_m")).toBe("alina_m");
  });
  it("rejects what Telegram would not allow", () => {
    expect(normalizeTelegram("@abc")).toBeNull();
    expect(normalizeTelegram("@1alina")).toBeNull();
    expect(normalizeTelegram("алина")).toBeNull();
    expect(normalizeTelegram("+79991234567")).toBeNull();
  });
});

describe("normalizePhone", () => {
  it("normalises common notations", () => {
    expect(normalizePhone("+7 (999) 123-45-67")).toBe("+79991234567");
    expect(normalizePhone("8 999 123 45 67")).toBe("+79991234567");
    expect(normalizePhone("+971 50 123 4567")).toBe("+971501234567");
    expect(normalizePhone("wa.me/971501234567")).toBe("+971501234567");
  });
  it("rejects too short, too long and non-numeric input", () => {
    expect(normalizePhone("12345")).toBeNull();
    expect(normalizePhone("+1234567890123456")).toBeNull();
    expect(normalizePhone("call me")).toBeNull();
  });
});

describe("parseContactsText", () => {
  it("sorts a free message into fields", () => {
    const r = parseContactsText("@alina_m, +7 999 123-45-67\nWhatsApp +971 50 123 4567");
    expect(r.errors).toEqual([]);
    expect(r.contacts).toEqual({
      telegram: "alina_m",
      phone: "+79991234567",
      whatsapp: "+971501234567",
      other: "",
    });
  });
  it("keeps unrecognised parts as other", () => {
    const r = parseContactsText("Signal: alina.42");
    expect(r.contacts.other).toBe("Signal: alina.42");
    expect(hasContacts(r.contacts)).toBe(true);
  });
  it("rejects mistyped handles and numbers instead of saving them as other", () => {
    expect(parseContactsText("@ab, 12345").errors).toHaveLength(2);
    expect(parseContactsText("WhatsApp 123").errors).toHaveLength(1);
  });
  it("a second phone goes to WhatsApp", () => {
    const r = parseContactsText("+79991234567; +79990000000");
    expect(r.contacts.phone).toBe("+79991234567");
    expect(r.contacts.whatsapp).toBe("+79990000000");
  });
});

describe("checkContacts", () => {
  it("reports each invalid field", () => {
    const r = checkContacts({ telegram: "@ab", phone: "123", whatsapp: "", other: "" });
    expect(r.errors).toHaveLength(2);
    expect(hasContacts(r.contacts)).toBe(false);
  });
  it("builds direct links", () => {
    const { contacts } = checkContacts({ telegram: "@alina_m", whatsapp: "+971501234567" });
    expect(contactLinks(contacts).map((l) => l.href)).toEqual([
      "https://t.me/alina_m",
      "https://wa.me/971501234567",
    ]);
  });
});
