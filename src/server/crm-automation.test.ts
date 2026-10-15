import { describe, expect, it } from "vitest";
import {
  automationDedupeKey,
  chooseLeastLoadedManager,
  formatSlaAlert,
  recoveryDelayMs,
} from "./crm-automation";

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
});
