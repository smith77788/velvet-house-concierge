import { describe, expect, it } from "vitest";
import { CHAT_RETENTION_POLICIES, chatRetentionPolicy, isChatTtl } from "./privacy";

describe("chat retention policy", () => {
  it("supports only the documented retention choices", () => {
    expect([0, 1, 7, 30].every(isChatTtl)).toBe(true);
    expect(isChatTtl(2)).toBe(false);
    expect(isChatTtl(-1)).toBe(false);
  });

  it("describes the no-auto-delete default without scheduling deletion", () => {
    expect(chatRetentionPolicy(0)).toEqual(CHAT_RETENTION_POLICIES[0]);
    expect(chatRetentionPolicy(0).deletes).toEqual([]);
    expect(chatRetentionPolicy(0).description).toContain("не удаляются автоматически");
  });

  it("falls back safely for an unknown value", () => {
    expect(chatRetentionPolicy(14)).toEqual(CHAT_RETENTION_POLICIES[0]);
  });

  it("makes automatic message deletion explicit in enabled policies", () => {
    expect(chatRetentionPolicy(1).deletes).toEqual(["messages"]);
    expect(chatRetentionPolicy(7).description).toContain("7 дней");
    expect(chatRetentionPolicy(30).description).toContain("30 дней");
  });
});
