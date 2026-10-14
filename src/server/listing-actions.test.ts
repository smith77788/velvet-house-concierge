import { afterEach, describe, expect, it, vi } from "vitest";

const logged = vi.hoisted(() => [] as [number, string, boolean | undefined][]);
vi.mock("./dialogs", () => ({
  logBotMessage: async (id: number, text: string, delivered?: boolean) => {
    logged.push([id, text, delivered]);
  },
}));

const { botSend } = await import("./listing-actions");

afterEach(() => vi.unstubAllGlobals());

describe("botSend (model / agency notices)", () => {
  it("archives the notice in the CRM history, delivered or not", async () => {
    process.env.BOT_TOKEN = "1:x";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ ok: true, result: { message_id: 1 } })),
    );
    expect(await botSend(7, "✅ Анкета <b>Алиса &amp; Ко</b> одобрена.")).toBe(true);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ ok: false }, { status: 403 })),
    );
    expect(await botSend(8, "<b>x</b>")).toBe(false);
    expect(logged).toEqual([
      [7, "✅ Анкета Алиса & Ко одобрена.", true],
      [8, "x", false],
    ]);
  });
});
