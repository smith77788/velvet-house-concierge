import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  decryptPii,
  encryptPii,
  identityHash,
  normalizeIdentity,
  parseKeyRing,
  piiKeysReady,
  piiKeyVersion,
} from "./pii";
import { bannedReason, policyVerdict } from "./policy";
import { contactVerdict } from "./consent";
import { parseAmount } from "./attribution";
import { cacOf, hideSmall, marginOf } from "./reports";
import { sourceCodeForClient } from "./sources";

const KEY_A = "a".repeat(40);
const KEY_B = "b".repeat(40);

describe("marketing PII", () => {
  const env = { ...process.env };
  beforeEach(() => {
    process.env.MKT_PII_KEYS = `1:${KEY_A}`;
    process.env.MKT_PII_PEPPER = "p".repeat(40);
  });
  afterEach(() => {
    process.env = { ...env };
  });

  it("normalizes phones, e-mails and usernames to one form", () => {
    expect(normalizeIdentity("phone", "+7 (999) 123-45-67")).toBe("79991234567");
    expect(normalizeIdentity("phone", "8 999 123 45 67")).toBe("79991234567");
    expect(normalizeIdentity("phone", "123")).toBeNull();
    expect(normalizeIdentity("email", " Guest@Mail.RU ")).toBe("guest@mail.ru");
    expect(normalizeIdentity("username", "@Lux_Guest")).toBe("lux_guest");
    expect(normalizeIdentity("tg_user_id", "0")).toBeNull();
  });

  it("hashes equal identifiers equally and different kinds differently", () => {
    const a = identityHash("phone", "+7 999 123-45-67")!;
    const b = identityHash("phone", "89991234567")!;
    expect(a.equals(b)).toBe(true);
    expect(
      identityHash("email", "x@y.ru")!.equals(
        identityHash("username", "x@y.ru") ?? Buffer.alloc(0),
      ),
    ).toBe(false);
  });

  it("encrypts with the current key and reads old keys after rotation", () => {
    const old = encryptPii("+79991234567");
    expect(old.toString("utf8")).not.toContain("7999");
    process.env.MKT_PII_KEYS = `2:${KEY_B},1:${KEY_A}`;
    const fresh = encryptPii("guest@mail.ru");
    expect(piiKeyVersion(old)).toBe(1);
    expect(piiKeyVersion(fresh)).toBe(2);
    expect(decryptPii(old)).toBe("+79991234567");
    expect(decryptPii(fresh)).toBe("guest@mail.ru");
  });

  it("rejects a tampered value", () => {
    const v = encryptPii("secret");
    v[v.length - 1] ^= 1;
    expect(() => decryptPii(v)).toThrow();
  });

  it("refuses short or malformed keys", () => {
    expect(parseKeyRing("1:short")).toBeNull();
    expect(parseKeyRing(`x:${KEY_A}`)).toBeNull();
    expect(parseKeyRing(`1:${KEY_A},1:${KEY_B}`)).toBeNull();
    process.env.MKT_PII_PEPPER = "short";
    expect(piiKeysReady()).toBe(false);
    expect(() => identityHash("phone", "79991234567")).toThrow("MKT_PII_KEYS_MISSING");
  });
});

describe("marketing channel rules", () => {
  it("refuses the platforms that ban escort advertising whatever the database says", () => {
    for (const ch of [
      "whatsapp_business",
      "google_ads",
      "meta_ads",
      "telegram_ads",
      "yandex_direct",
    ]) {
      expect(bannedReason(ch)).toBeTruthy();
      const v = policyVerdict(ch, "RU", {
        channel: ch,
        country: "RU",
        status: "allowed",
        rule_ref: "x",
        reviewed_by: "owner",
        reviewed_at: null,
        review_due: null,
      });
      expect(v.ok).toBe(false);
    }
  });

  it("opens known channels everywhere unless the owner switched one off", () => {
    expect(policyVerdict("tg_partner_channel", "RU", null)).toEqual({ ok: true });
    expect(policyVerdict("seo", "AE", null)).toEqual({ ok: true });
    expect(
      policyVerdict("seo", "AE", {
        channel: "seo",
        country: "AE",
        status: "blocked",
        rule_ref: "",
        reviewed_by: null,
        reviewed_at: null,
        review_due: null,
      }).ok,
    ).toBe(false);
    expect(policyVerdict("billboard", "RU", null).ok).toBe(false);
    expect(policyVerdict("seo", "russia", null).ok).toBe(false);
  });
});

describe("contact gate", () => {
  const base = {
    consent: { action: "granted" as const, at: new Date("2026-10-01") },
    suppression: [],
    policy: null,
    channel: "tg_bot" as const,
    country: "RU",
    sourceStatus: "approved" as const,
  };

  it("allows only with consent, approved source and no stop-list entry", () => {
    expect(contactVerdict(base)).toEqual({ ok: true });
    expect(contactVerdict({ ...base, consent: { action: null, at: null } }).ok).toBe(false);
    expect(contactVerdict({ ...base, consent: { action: "withdrawn", at: new Date() } }).ok).toBe(
      false,
    );
    expect(
      contactVerdict({ ...base, consent: { action: "reconfirm_needed", at: new Date() } }).ok,
    ).toBe(false);
    expect(contactVerdict({ ...base, sourceStatus: "quarantined" }).ok).toBe(false);
    expect(contactVerdict({ ...base, sourceStatus: null }).ok).toBe(false);
  });

  it("lets a later consent lift a blocked bot, never an erasure or a complaint", () => {
    const earlier = new Date("2026-09-01");
    const later = new Date("2026-10-05");
    expect(
      contactVerdict({ ...base, suppression: [{ reason: "bot_blocked", at: earlier }] }).ok,
    ).toBe(true);
    expect(
      contactVerdict({ ...base, suppression: [{ reason: "opt_out_button", at: later }] }).ok,
    ).toBe(false);
    expect(contactVerdict({ ...base, suppression: [{ reason: "erased", at: earlier }] }).ok).toBe(
      false,
    );
    expect(
      contactVerdict({ ...base, suppression: [{ reason: "complaint", at: earlier }] }).ok,
    ).toBe(false);
  });
});

describe("attribution and report maths", () => {
  it("reads manual payment amounts", () => {
    expect(parseAmount("1 500 ₽")).toEqual({ minor: 150000, currency: "RUB" });
    expect(parseAmount("25 USDT")).toEqual({ minor: 2500, currency: "USD" });
    expect(parseAmount("$40.5")).toEqual({ minor: 4050, currency: "USD" });
    expect(parseAmount("1000 ⭐")).toEqual({ minor: 1000, currency: "XTR" });
    expect(parseAmount("много")).toBeNull();
    expect(parseAmount("500")).toBeNull();
  });

  it("computes CAC and margin per currency", () => {
    expect(cacOf({ RUB: 1_000_000 }, 4)).toEqual({ RUB: 250_000 });
    expect(cacOf({ RUB: 1_000_000 }, 0)).toEqual({});
    expect(marginOf({ RUB: 1_000_000 }, { RUB: 3_000_000 }, { XTR: 500 })).toEqual({
      RUB: 2_000_000,
      XTR: 500,
    });
  });

  it("hides small groups from managers only", () => {
    expect(hideSmall(3, false)).toBeNull();
    expect(hideSmall(3, true)).toBe(3);
    expect(hideSmall(0, false)).toBe(0);
    expect(hideSmall(5, false)).toBe(5);
  });

  it("maps the existing start parameters to registry sources", () => {
    expect(sourceCodeForClient("src_Lux_Moscow", null)).toBe("lux_moscow");
    expect(sourceCodeForClient("ref_123", null)).toBe("referral");
    expect(sourceCodeForClient("p_abc", null)).toBe("shared_profile");
    expect(sourceCodeForClient("weird", null)).toBe("unknown");
    expect(sourceCodeForClient(null, "сайт")).toBe("site");
    expect(sourceCodeForClient(null, "импорт")).toBe("legacy_import");
    expect(sourceCodeForClient(null, "бот")).toBe("tg_organic");
    expect(sourceCodeForClient(null, "instagram")).toBe("unknown");
  });
});
