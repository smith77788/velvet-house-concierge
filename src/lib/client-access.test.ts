import { describe, expect, it } from "vitest";
import { ACCESS_LABEL, clientAccess } from "./client-access";
import { isUnreachableDescription } from "./bot-reachability";

describe("clientAccess", () => {
  it("gives every person exactly one status, a ban first", () => {
    const at = "2026-12-01T10:00:00Z";
    expect(clientAccess({ status: "blocked", bot_started_at: at, bot_blocked_at: at })).toBe(
      "banned",
    );
    expect(clientAccess({ status: "new", bot_started_at: at, bot_blocked_at: at })).toBe(
      "bot_blocked",
    );
    expect(clientAccess({ status: "vip", bot_started_at: at, bot_blocked_at: null })).toBe(
      "active",
    );
    expect(clientAccess({ status: "new", bot_started_at: null, bot_blocked_at: null })).toBe(
      "never",
    );
    expect(ACCESS_LABEL.bot_blocked).toBe("Заблокировал бота");
  });
});

describe("isUnreachableDescription", () => {
  it("recognises a blocked bot, a deleted account and a missing chat", () => {
    expect(isUnreachableDescription(403, "Forbidden: bot was blocked by the user")).toBe(true);
    expect(isUnreachableDescription(403, "Forbidden: user is deactivated")).toBe(true);
    expect(isUnreachableDescription(400, "Bad Request: chat not found")).toBe(true);
  });
  it("leaves other errors alone", () => {
    expect(isUnreachableDescription(400, "Bad Request: can't parse entities")).toBe(false);
    expect(isUnreachableDescription(403, "Forbidden: bot is not a member of the group")).toBe(
      false,
    );
    expect(isUnreachableDescription(429, "Too Many Requests")).toBe(false);
  });
});
