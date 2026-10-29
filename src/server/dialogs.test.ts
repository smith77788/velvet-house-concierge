import { describe, expect, it, vi } from "vitest";

const query = vi.fn(async (strings: TemplateStringsArray) => {
  const sqlText = strings.join(" ");
  if (sqlText.includes("COUNT(*)")) return [{ count: 0 }];
  return [{ id: "message-1" }];
});

vi.mock("./db", () => ({
  dbAvailable: () => false,
  sql: () => query,
}));
vi.mock("./crm", () => ({
  addEvent: vi.fn(),
  ensureCrmSchema: vi.fn(async () => {}),
  upsertTelegramClient: vi.fn(),
}));

const { storeClientMessage, isManagerAnswer } = await import("./dialogs");

describe("storeClientMessage", () => {
  it("accepts a retry key once and suppresses the duplicate", async () => {
    const first = await storeClientMessage("client-1", "Hello", "retry-1");
    const callsAfterFirst = query.mock.calls.length;
    const second = await storeClientMessage("client-1", "Hello", "retry-1");

    expect(first).toEqual({ ok: true });
    expect(second).toEqual({ ok: true, duplicate: true });
    expect(callsAfterFirst).toBeGreaterThan(0);
    expect(query).toHaveBeenCalledTimes(callsAfterFirst);
  });
});

describe("manager answers take new requests into work", () => {
  it("counts only delivered messages a person on the team wrote", () => {
    expect(isManagerAnswer({ direction: "out", author: "@anna", delivered: true })).toBe(true);
    expect(isManagerAnswer({ direction: "out", author: "@anna", delivered: false })).toBe(false);
    expect(isManagerAnswer({ direction: "out", author: "бот" })).toBe(false);
    expect(isManagerAnswer({ direction: "out", author: null })).toBe(false);
    expect(isManagerAnswer({ direction: "in", author: "@anna" })).toBe(false);
  });
});
