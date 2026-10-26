import { describe, expect, it } from "vitest";
import {
  automationDedupeKey,
  chooseLeastLoadedManager,
  formatSlaAlert,
  recoveryDelayMs,
  slaReplyMarkup,
} from "./crm-automation";

const callbackData = (button: object) =>
  "callback_data" in button && typeof button.callback_data === "string"
    ? button.callback_data
    : undefined;

describe("CRM automation", () => {
  it("uses deterministic dedupe keys and bounded exponential recovery", () => {
    expect(automationDedupeKey("sla", "42")).toBe("crm:sla:42");
    expect(recoveryDelayMs(1)).toBe(10_000);
    expect(recoveryDelayMs(2)).toBe(20_000);
    expect(recoveryDelayMs(99)).toBe(30 * 60_000);
  });

  it("assigns to the least-loaded manager with a stable tie-break", () => {
    expect(
      chooseLeastLoadedManager(
        [20, 10, 20],
        new Map([
          [10, 3],
          [20, 3],
        ]),
      ),
    ).toBe(10);
    expect(chooseLeastLoadedManager([], new Map())).toBeNull();
  });

  it("formats an escaped escalation without leaking unescaped CRM text", () => {
    const message = formatSlaAlert(
      {
        clientId: "client",
        messageId: "42",
        displayName: "A <VIP>",
        text: "Need <help> & privacy",
        managerId: 10,
        waitingSince: "2026-10-15T00:00:00.000Z",
        minutes: 90,
      },
      true,
    );
    expect(message).toContain("Эскалация SLA");
    expect(message).toContain("A &lt;VIP&gt;");
    expect(message).toContain("Need &lt;help&gt; &amp; privacy");
    expect(message).not.toContain("A <VIP>");
  });

  it("adds lead status controls to SLA alerts for an open lead", () => {
    const markup = slaReplyMarkup({
      clientId: "client",
      leadId: "123e4567-e89b-12d3-a456-426614174000",
      leadStatus: "new",
    });
    expect(markup.inline_keyboard.flat().map(callbackData)).toEqual([
      "lead:in_progress:123e4567-e89b-12d3-a456-426614174000",
      "lead:closed:123e4567-e89b-12d3-a456-426614174000",
      "lead:lost:123e4567-e89b-12d3-a456-426614174000",
    ]);
  });

  it("falls back to inbox actions when the conversation has no lead", () => {
    const markup = slaReplyMarkup({ clientId: "123e4567-e89b-12d3-a456-426614174000" });
    expect(markup).toEqual({
      inline_keyboard: [
        [
          {
            text: "📥 Открыть диалог",
            callback_data: "inbox:show:123e4567-e89b-12d3-a456-426614174000",
          },
        ],
        [
          {
            text: "✓ Прочитано",
            callback_data: "inbox:read:123e4567-e89b-12d3-a456-426614174000",
          },
        ],
      ],
    });
  });

  it("does not re-offer taking a lead already in progress", () => {
    const markup = slaReplyMarkup({
      clientId: "client",
      leadId: "123e4567-e89b-12d3-a456-426614174000",
      leadStatus: "in_progress",
    });
    expect(markup.inline_keyboard.flat().map(callbackData)).toEqual([
      "lead:closed:123e4567-e89b-12d3-a456-426614174000",
      "lead:lost:123e4567-e89b-12d3-a456-426614174000",
    ]);
  });
});
