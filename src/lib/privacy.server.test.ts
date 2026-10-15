import { describe, expect, it } from "vitest";
import { createPrivacyEraseReceipt } from "./privacy.server";

describe("privacy erase receipt", () => {
  it("describes completion, retention and a no-op retry without overclaiming deletion", () => {
    const receipt = createPrivacyEraseReceipt(
      {
        modelChatMessages: 0,
        conciergeMessages: 0,
        total: 0,
        invalidated: { activeChatPointers: 0, relayPointers: 0 },
        wasNoop: true,
      },
      "2026-10-15T00:00:00.000Z",
      "2026-10-15T00:00:00.100Z",
      "00000000-0000-4000-8000-000000000001",
    );

    expect(receipt).toMatchObject({
      operation: "chat_history_erase",
      status: "completed",
      requestedAt: "2026-10-15T00:00:00.000Z",
      completedAt: "2026-10-15T00:00:00.100Z",
      idempotent: true,
      noOp: true,
      deleted: { total: 0 },
      retained: ["account", "requests", "payments", "access"],
    });
    expect(receipt.receiptId).toBe("00000000-0000-4000-8000-000000000001");
  });
});
