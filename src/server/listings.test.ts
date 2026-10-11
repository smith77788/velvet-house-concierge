import { describe, expect, it } from "vitest";
import {
  contentProblem,
  encodeListingPayload,
  extendUntil,
  getProduct,
  isListingPayload,
  LISTING_DESCRIPTION,
  parseListingPayload,
  productPrice,
} from "./listings";

const id = "0f8b6a3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b";
const top7 = getProduct("top7")!;

describe("listing branding", () => {
  it("uses the current catalogue name in the Bot API description", () => {
    expect(LISTING_DESCRIPTION).toContain("Trump Curves");
    expect(LISTING_DESCRIPTION).not.toContain("RASPUTIN");
  });
});

describe("listing payload", () => {
  it("round-trips product, profile, payer and price within Telegram's 128 bytes", () => {
    const raw = encodeListingPayload(top7, id, 123456789, 500);
    expect(raw.length).toBeLessThanOrEqual(128);
    expect(isListingPayload(raw)).toBe(true);
    expect(parseListingPayload(raw)).toEqual({
      product: top7,
      profileId: id,
      userId: 123456789,
      stars: 500,
    });
  });

  it("does not claim club invoices and rejects malformed ones", () => {
    expect(isListingPayload("club:month:1:1500")).toBe(false);
    expect(parseListingPayload("lst:forever:" + "a".repeat(32) + ":1:5")).toBeNull();
    expect(parseListingPayload("lst:top7:abc:1:5")).toBeNull();
    expect(parseListingPayload("lst:top7:" + "a".repeat(32) + ":1:0")).toBeNull();
    expect(parseListingPayload(undefined)).toBeNull();
  });
});

describe("listing prices", () => {
  it("uses a valid override and falls back otherwise", () => {
    expect(productPrice(top7)).toBe(500);
    expect(productPrice(top7, { listing_price_top7: "750" })).toBe(750);
    expect(productPrice(top7, { listing_price_top7: "-1" })).toBe(500);
    expect(productPrice(top7, { listing_price_top7: "abc" })).toBe(500);
  });
});

describe("extendUntil", () => {
  const now = new Date("2026-10-01T00:00:00Z");
  it("adds days to time still left", () => {
    const cur = new Date("2026-10-05T00:00:00Z");
    expect(extendUntil(cur, 7, now).toISOString()).toBe("2026-10-12T00:00:00.000Z");
  });
  it("starts from now when expired", () => {
    const cur = new Date("2026-09-01T00:00:00Z");
    expect(extendUntil(cur, 7, now).toISOString()).toBe("2026-10-08T00:00:00.000Z");
  });
});

describe("contentProblem", () => {
  it("accepts a neutral description", () => {
    expect(
      contentProblem("Люблю театр, джаз и долгие прогулки. Говорю на трёх языках."),
    ).toBeNull();
  });
  it("refuses prices, contacts and explicit words", () => {
    expect(contentProblem("Час 15000 руб")).toMatch(/цены/);
    expect(contentProblem("Цена: 300")).toMatch(/цены/);
    expect(contentProblem("от 15к за вечер")).toMatch(/цены/);
    expect(contentProblem("пишите @my_contact")).toMatch(/контакты/);
    expect(contentProblem("звоните +7 999 123-45-67")).toMatch(/контакты/);
    expect(contentProblem("t.me/somebody")).toMatch(/контакты/);
    expect(contentProblem("интим без ограничений")).toMatch(/откровенные/);
  });
  it("does not mistake height or age for a price", () => {
    expect(contentProblem("Рост 172 см, мне 24 года, люблю 3 языка")).toBeNull();
  });
});
