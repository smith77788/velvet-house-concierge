import { describe, expect, it } from "vitest";
import { createPrivacyEraseReceipt } from "./privacy.server";

describe("privacy erase receipt", () => {
  it("describes completion, retention and a no-op retry without overclaiming deletion", () => {
    const receipt = createPrivacyEraseReceipt(
      {
        modelChatMessages: 0,
        conciergeMessages: 0,
        total: 0,
        invalidated: { activeChatPointers: 0, relayPointers: 0, closedChats: 0 },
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
      externalCopies: { telegramMessages: "not_controlled" },
    });
    expect(receipt.receiptId).toBe("00000000-0000-4000-8000-000000000001");
  });

  it("keeps stale-session invalidation and external Telegram copies explicit", () => {
    const receipt = createPrivacyEraseReceipt({
      modelChatMessages: 1,
      conciergeMessages: 0,
      total: 1,
      invalidated: { activeChatPointers: 1, relayPointers: 1, closedChats: 1 },
      wasNoop: false,
    });

    expect(receipt.deleted.invalidated.closedChats).toBe(1);
    expect(receipt.externalCopies).toEqual({ telegramMessages: "not_controlled" });
  });
});
