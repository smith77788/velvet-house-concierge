import { describe, expect, it } from "vitest";
import { normalizeContact } from "./contact";

describe("normalizeContact", () => {
  it("turns any Telegram handle form into @username", () => {
    for (const v of ["@ivan_test", "ivan_test", "t.me/ivan_test", "https://t.me/ivan_test/"])
      expect(normalizeContact("telegram", v)).toBe("@ivan_test");
  });

  it("accepts a phone number for Telegram", () => {
    expect(normalizeContact("telegram", "+7 (999) 123-45-67")).toBe("+79991234567");
  });

  it("rejects values that cannot reach the guest", () => {
    expect(normalizeContact("telegram", "@ab")).toBeNull();
    expect(normalizeContact("telegram", "напишите мне")).toBeNull();
    expect(normalizeContact("phone", "123")).toBeNull();
    expect(normalizeContact("whatsapp", "@ivan_test")).toBeNull();
    expect(normalizeContact("email", "ivan@mail")).toBeNull();
    expect(normalizeContact("email", "   ")).toBeNull();
  });

  it("keeps phone digits and the leading plus", () => {
    expect(normalizeContact("whatsapp", "+971 50 123 4567")).toBe("+971501234567");
    expect(normalizeContact("phone", "8 999 123 45 67")).toBe("89991234567");
  });

  it("keeps a valid e-mail as typed", () => {
    expect(normalizeContact("email", " guest@example.com ")).toBe("guest@example.com");
  });
});
