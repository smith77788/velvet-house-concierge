import { afterEach, describe, expect, it, vi } from "vitest";

// Deny the database so addMirror short-circuits without SQL; validateBotToken
// only needs a mocked Telegram getMe.
vi.mock("./db", () => ({ dbAvailable: () => false, sql: () => null }));

const { addMirror, validateBotToken } = await import("./mirror");

afterEach(() => vi.restoreAllMocks());

describe("mirror token validation", () => {
  it("rejects anything that is not a bot token before calling Telegram", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    expect(await validateBotToken("hello")).toBeNull();
    expect(await validateBotToken("12:short")).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("returns the bot id and username for a valid token", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({ ok: true, result: { id: 777, username: "mir_bot", is_bot: true } }),
      ),
    );
    expect(await validateBotToken("777654:AAbbccddeeffgghhiijjkkllmmnnooppqq")).toEqual({
      id: 777,
      username: "mir_bot",
    });
  });

  it("returns null when Telegram rejects the token", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ok: false, description: "Unauthorized" }), { status: 401 }),
    );
    expect(await validateBotToken("777654:AAbbccddeeffgghhiijjkkllmmnnooppqq")).toBeNull();
  });

  it("addMirror refuses anyone who is not an owner, before any check", async () => {
    process.env.ADMIN_IDS = "5";
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    for (const by of [9, null]) {
      expect(await addMirror("777654:AAbbccddeeffgghhiijjkkllmmnnooppqq", by)).toEqual({
        ok: false,
        reason: "forbidden",
      });
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("addMirror reports no_db without a database", async () => {
    process.env.ADMIN_IDS = "5";
    expect(await addMirror("777654:AAbbccddeeffgghhiijjkkllmmnnooppqq", 5)).toEqual({
      ok: false,
      reason: "no_db",
    });
  });
});
