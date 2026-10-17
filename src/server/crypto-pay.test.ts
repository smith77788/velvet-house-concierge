import { describe, expect, it } from "vitest";
import { isCryptoPaymentAmountValid } from "./crypto-pay";

describe("isCryptoPaymentAmountValid", () => {
  it("accepts the expected USD amount and the provider's tiny rounding tolerance", () => {
    expect(isCryptoPaymentAmountValid({ price_currency: "USD", price_amount: 120 }, 120)).toBe(
      true,
    );
    expect(
      isCryptoPaymentAmountValid({ price_currency: "usd", price_amount: "119.996" }, 120),
    ).toBe(true);
  });

  it("rejects underpayment, another currency, and non-finite values", () => {
    expect(isCryptoPaymentAmountValid({ price_currency: "usd", price_amount: 119 }, 120)).toBe(
      false,
    );
    expect(isCryptoPaymentAmountValid({ price_currency: "eur", price_amount: 120 }, 120)).toBe(
      false,
    );
    expect(
      isCryptoPaymentAmountValid({ price_currency: "usd", price_amount: "not-a-number" }, 120),
    ).toBe(false);
  });
});
