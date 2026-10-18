import { describe, expect, it, vi } from "vitest";
import {
  encodeQuoteStarsPayload,
  parseQuoteStarsPayload,
  quoteStarsPreCheckoutError,
  retryTelegram,
} from "./quote-lock-stars";

const SECRET = "123:test";
const QUOTE_ID = "11111111-1111-4111-8111-111111111111";

describe("Quote Lock Telegram Stars adapter", () => {
  it("signs a bounded payload and rejects tampering", () => {
    const value = encodeQuoteStarsPayload(
      { quoteId: QUOTE_ID, userId: 42, stars: 150, expiresAt: 1_800_000_000 },
      SECRET,
    );
    expect(parseQuoteStarsPayload(value, SECRET)).toEqual({
      quoteId: QUOTE_ID,
      userId: 42,
      stars: 150,
      expiresAt: 1_800_000_000,
    });
    expect(parseQuoteStarsPayload(value.replace(":150:", ":151:"), SECRET)).toBeNull();
    expect(value.length).toBeLessThanOrEqual(128);
  });

  it("validates payer, amount, currency and expiry before Telegram charges", () => {
    const expiresAt = Math.floor(Date.now() / 1000) + 60;
    const payload = encodeQuoteStarsPayload(
      { quoteId: QUOTE_ID, userId: 42, stars: 150, expiresAt },
      SECRET,
    );
    expect(quoteStarsPreCheckoutError(payload, 42, "XTR", 150, Date.now(), SECRET)).toBeNull();
    expect(quoteStarsPreCheckoutError(payload, 43, "XTR", 150, Date.now(), SECRET)).toContain(
      "другой аккаунт",
    );
    expect(quoteStarsPreCheckoutError(payload, 42, "XTR", 151, Date.now(), SECRET)).toContain(
      "Сумма",
    );
    expect(
      quoteStarsPreCheckoutError(payload, 42, "XTR", 150, (expiresAt + 1) * 1000, SECRET),
    ).toContain("истёк");
  });

  it("retries transient Telegram failures a bounded number of times", async () => {
    const operation = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("timeout"))
      .mockRejectedValueOnce(new Error("502"))
      .mockResolvedValue("invoice-link");
    await expect(retryTelegram(operation)).resolves.toBe("invoice-link");
    expect(operation).toHaveBeenCalledTimes(3);
  });

  it("does not retry forever when Telegram remains unavailable", async () => {
    const operation = vi.fn<() => Promise<string>>().mockRejectedValue(new Error("offline"));
    await expect(retryTelegram(operation)).rejects.toThrow("offline");
    expect(operation).toHaveBeenCalledTimes(3);
  });
});
