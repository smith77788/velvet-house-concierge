import { afterEach, describe, expect, it, vi } from "vitest";
import { firstJsonObject, llmAvailable, llmJson, redactForAi } from "./llm";

describe("free AI models", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("keeps contacts away from the provider", () => {
    expect(
      redactForAi("пиши @ivan_petrov или +7 (999) 123-45-67, ivan@mail.ru, https://x.y/z"),
    ).toBe("пиши [ник] или [номер], [почта], [ссылка]");
  });

  it("finds the JSON in a chatty answer", () => {
    expect(firstJsonObject('Sure! ```json\n{"day":"2026-10-21","x":{"y":"}"}}\n```')).toEqual({
      day: "2026-10-21",
      x: { y: "}" },
    });
    expect(firstJsonObject("no json here")).toBeNull();
  });

  it("is off without settings and moves to the next model when one is busy", async () => {
    expect(llmAvailable()).toBe(false);
    expect(await llmJson("s", "u")).toBeNull();
    vi.stubEnv("AI_API_KEY", "k");
    vi.stubEnv("AI_MODELS", "busy:free, ok:free");
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: { body: string }) => {
        const { model } = JSON.parse(init.body) as { model: string };
        calls.push(model);
        if (model === "busy:free") return new Response("rate limited", { status: 429 });
        return new Response(
          JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }),
          { status: 200 },
        );
      }),
    );
    expect(await llmJson("s", "u")).toEqual({ ok: true });
    expect(calls).toEqual(["busy:free", "ok:free"]);
  });
});
