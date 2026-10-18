import { describe, expect, it } from "vitest";
import { isCryptoPaymentAmountValid, isReconciliationPayloadBound } from "./crypto-pay";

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

describe("crypto reconciliation binding", () => {
  it("requires the saved payment id and accepts a matching optional order id", () => {
    expect(isReconciliationPayloadBound({ payment_id: "p1", order_id: "o1" }, "p1", "o1")).toBe(
      true,
    );
    expect(isReconciliationPayloadBound({ payment_id: "p2" }, "p1", "o1")).toBe(false);
    expect(isReconciliationPayloadBound({ payment_id: "p1", order_id: "o2" }, "p1", "o1")).toBe(
      false,
    );
  });
});
