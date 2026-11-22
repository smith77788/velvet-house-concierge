import { afterEach, describe, expect, it, vi } from "vitest";
import { sendQuery, sendToChat } from "./share";

// The share catalogue's «Отправить в чат»: it only puts the chosen post into
// the chat's inline field; the guest's own tap sends it.

describe("sendToChat", () => {
  afterEach(() => vi.unstubAllGlobals());
  const stub = (version = true) => {
    const switchInlineQuery = vi.fn();
    vi.stubGlobal("window", {
      Telegram: { WebApp: { switchInlineQuery, isVersionAtLeast: () => version } },
    });
    return switchInlineQuery;
  };

  it("opened from inline mode: back to the same chat (no chat picker)", () => {
    const s = stub();
    expect(sendToChat("poster:club", true)).toBe(true);
    expect(s).toHaveBeenCalledWith("send poster:club");
    expect(s.mock.calls[0]).toHaveLength(1);
  });

  it("opened elsewhere: Telegram asks which chat", () => {
    const s = stub();
    expect(sendToChat("p:1", false)).toBe(true);
    expect(s).toHaveBeenCalledWith("send p:1", ["users", "groups", "channels"]);
  });

  it("an old client can't: nothing happens", () => {
    const s = stub(false);
    expect(sendToChat("p:1", true)).toBe(false);
    expect(s).not.toHaveBeenCalled();
  });

  it("matches the bot's send query", async () => {
    const { SEND_RE } = await import("@/bot/inline");
    expect(SEND_RE.exec(sendQuery("poster:club"))?.[1]).toBe("poster:club");
  });
});
