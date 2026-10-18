import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  PRIVACY_COPY,
  PrivacyControlCenterError,
  PrivacyControlCenterLoading,
  PrivacyControlCenterReady,
} from "./PrivacyControlCenter";
import { CHAT_RETENTION_POLICIES } from "@/server/privacy";

const data = {
  summary: {
    requests: 2,
    conciergeMessages: 3,
    chats: 1,
    chatMessages: 4,
    favorites: 1,
    payments: 1,
    accessGrants: 1,
    chatTtlDays: 7 as const,
  },
  retentionPolicy: CHAT_RETENTION_POLICIES[7],
};

describe("PrivacyControlCenter states", () => {
  it("renders a busy state while /me privacy data is loading", () => {
    const html = renderToStaticMarkup(
      createElement(PrivacyControlCenterLoading, { label: "Processing…" }),
    );
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("Processing…");
  });

  it("renders a retryable error state without leaking backend details", () => {
    const html = renderToStaticMarkup(
      createElement(PrivacyControlCenterError, {
        message: "Privacy controls are temporarily unavailable.",
        retry: "Retry",
        onRetry: vi.fn(),
      }),
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain("Retry");
    expect(html).not.toContain("DATABASE_URL");
  });

  it("shows the canonical retention choices and active policy", () => {
    const html = renderToStaticMarkup(
      createElement(PrivacyControlCenterReady, {
        data,
        t: PRIVACY_COPY.en,
        ttlPending: false,
        ttlError: false,
        erasePending: false,
        eraseError: false,
        receipt: null,
        onSetTtl: vi.fn(),
        onErase: vi.fn(),
      }),
    );
    expect((html.match(/role="radio"/g) ?? []).length).toBe(4);
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain("7 дней");
  });

  it("makes erase processing and a completed receipt visible", () => {
    const processing = renderToStaticMarkup(
      createElement(PrivacyControlCenterReady, {
        data,
        t: PRIVACY_COPY.en,
        ttlPending: false,
        ttlError: false,
        erasePending: true,
        eraseError: false,
        receipt: null,
        onSetTtl: vi.fn(),
        onErase: vi.fn(),
      }),
    );
    expect(processing).toContain("Processing…");
    expect(processing).toContain("disabled");

    const html = renderToStaticMarkup(
      createElement(PrivacyControlCenterReady, {
        data,
        t: PRIVACY_COPY.en,
        ttlPending: false,
        ttlError: false,
        erasePending: false,
        eraseError: false,
        receipt: {
          operation: "chat_history_erase",
          status: "completed",
          receiptId: "privacy-test-receipt",
          requestedAt: "2026-10-15T00:00:00.000Z",
          completedAt: "2026-10-15T00:00:01.000Z",
          idempotent: true,
          noOp: false,
          deleted: {
            modelChatMessages: 1,
            conciergeMessages: 2,
            total: 3,
            invalidated: { activeChatPointers: 1, relayPointers: 2, closedChats: 1 },
            wasNoop: false,
          },
          retained: ["account", "requests", "payments", "access"],
          externalCopies: { telegramMessages: "not_controlled" },
        },
        onSetTtl: vi.fn(),
        onErase: vi.fn(),
      }),
    );
    expect(html).toContain("History erased. Messages removed: 3.");
    expect(html).toContain("privacy-test-receipt");
  });
});
