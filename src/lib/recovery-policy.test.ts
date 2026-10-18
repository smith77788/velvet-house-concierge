import { describe, expect, it } from "vitest";
import { evaluateRecovery } from "./recovery-policy";

describe("recovery policy", () => {
  it("never auto-refunds and routes a paid availability failure to review", () => {
    expect(
      evaluateRecovery({
        outcome: "lost",
        paymentStatus: "paid",
        quoteExpired: false,
        serviceConfirmed: false,
        cancellationReason: "availability",
      }),
    ).toEqual({
      status: "manager_review",
      reason: "availability_failure",
      requiresHumanApproval: true,
    });
  });

  it("does not recover completed or already refunded requests", () => {
    expect(
      evaluateRecovery({
        outcome: "done",
        paymentStatus: "paid",
        quoteExpired: false,
        serviceConfirmed: true,
      }),
    ).toMatchObject({ status: "not_eligible", reason: "completed" });
    expect(
      evaluateRecovery({
        outcome: "lost",
        paymentStatus: "refunded",
        quoteExpired: false,
        serviceConfirmed: false,
      }),
    ).toMatchObject({ status: "already_refunded" });
  });
});
