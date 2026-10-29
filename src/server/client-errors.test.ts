import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clientErrorResponse, clientErrorText, resetClientErrorsForTest } from "./client-errors";
import { alertChatIds } from "./alerts";

const post = (body: unknown) =>
  clientErrorResponse(
    new Request("http://x/api/client-error", { method: "POST", body: JSON.stringify(body) }),
  );

describe("client error reports", () => {
  const fetchMock = vi.fn(async () => new Response("{}"));
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "error").mockImplementation(() => {});
    process.env.BOT_TOKEN = "1:abc";
    process.env.ADMIN_IDS = "10";
    resetClientErrorsForTest();
    fetchMock.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    delete process.env.BOT_TOKEN;
    delete process.env.ADMIN_IDS;
  });

  it("sends one hourly summary with a count, however many reports arrive", async () => {
    for (let i = 0; i < 50; i++) {
      expect(
        (await post({ message: "TypeError: x is undefined", path: "/profiles/1" })).status,
      ).toBe(204);
    }
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(
      (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string,
    );
    expect(body.text).toContain("50 раз");
    expect(body.text).toContain("/profiles/1");

    await post({ message: "again", path: "/" });
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(31 * 60_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("ignores malformed, oversized and odd-path reports", async () => {
    await clientErrorResponse(new Request("http://x", { method: "POST", body: "not json" }));
    await post({ message: "x".repeat(5000), path: "/" });
    await post({ message: "boom", path: "https://evil.example/" });
    await post({ message: "", path: "/" });
    await vi.advanceTimersByTimeAsync(2 * 60 * 60_000);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("client error alert text", () => {
  it("says it is technical and where it broke", () => {
    const admin = clientErrorText(1, { message: "TypeError", path: "/admin" });
    expect(admin).toContain("Техническое");
    expect(admin).toContain("в админке");
    expect(clientErrorText(2, { message: "x", path: "/profiles" })).toContain("у посетителя");
  });

  it("goes to a separate alerts chat when one is set", () => {
    expect(alertChatIds([10, 11])).toEqual([10, 11]);
    process.env.ALERTS_CHAT_ID = "-100123";
    try {
      expect(alertChatIds([10, 11])).toEqual([-100123]);
    } finally {
      delete process.env.ALERTS_CHAT_ID;
    }
  });
});
