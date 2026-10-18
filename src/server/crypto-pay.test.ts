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

describe("crypto IPN body limit", () => {
  it("refuses an oversized chunked body without a length header", async () => {
    const { cryptoIpnResponse } = await import("./crypto-pay");
    const chunk = new TextEncoder().encode("x".repeat(16_000));
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent++ < 10) controller.enqueue(chunk);
        else controller.close();
      },
    });
    const request = new Request("http://x/api/pay/nowpayments", {
      method: "POST",
      body,
      duplex: "half",
    } as RequestInit);
    expect(request.headers.get("content-length")).toBeNull();
    expect((await cryptoIpnResponse(request)).status).toBe(413);
    expect(sent).toBeLessThan(10);
  });
});
