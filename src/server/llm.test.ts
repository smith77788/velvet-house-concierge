import { afterEach, describe, expect, it, vi } from "vitest";
import { firstJsonObject, llmAvailable, llmJson, privateLlmConfig, redactForAi } from "./llm";
import { redactWithNames } from "./ai-redact";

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
    vi.stubEnv("AI_MODELS", "busy, ok, cheap:free");
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: { body: string }) => {
        const { model, provider } = JSON.parse(init.body) as {
          model: string;
          provider?: unknown;
        };
        calls.push(model);
        // Every request asks OpenRouter for no-training, zero-retention endpoints.
        expect(provider).toEqual({ data_collection: "deny", zdr: true });
        if (model === "busy") return new Response("rate limited", { status: 429 });
        return new Response(
          JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }),
          { status: 200 },
        );
      }),
    );
    expect(await llmJson("s", "u")).toEqual({ ok: true });
    // «:free» models may train on prompts: never used for people's messages.
    expect(calls).toEqual(["busy", "ok"]);
  });

  it("uses paid default models when only free ones are configured", () => {
    const c = privateLlmConfig({ AI_API_KEY: "k" });
    expect(c.models.length).toBeGreaterThan(0);
    expect(c.models.some((m) => m.endsWith(":free"))).toBe(false);
  });

  it("keeps conversations away from Gemini's free tier and unknown services", () => {
    const gemini = {
      AI_API_KEY: "k",
      AI_BASE_URL: "https://generativelanguage.googleapis.com/v1beta/openai",
    };
    expect(privateLlmConfig(gemini).key).toBe("");
    expect(privateLlmConfig({ ...gemini, AI_PRIVATE_PROVIDERS: "gemini" }).key).toBe("k");
    expect(privateLlmConfig({ AI_API_KEY: "k", AI_BASE_URL: "https://my.ai/v1" }).key).toBe("");
    expect(
      privateLlmConfig({ AI_API_KEY: "k", AI_BASE_URL: "https://api.groq.com/openai/v1" }).key,
    ).toBe("k");
    expect(privateLlmConfig({ AI_API_KEY: "k", AI_PRIVATE_PROVIDERS: "none" }).key).toBe("");
  });

  it("masks addresses, hotels, rooms, documents and full names, keeps time and city", () => {
    expect(redactForAi("Завтра в 21:00 в Москве, отель Ритц, номер 512, на 3 часа")).toBe(
      "Завтра в 21:00 в Москве, [отель], [номер комнаты], на 3 часа",
    );
    expect(redactForAi("Жду на ул. Тверская, д. 3, кв. 15 в 22:00")).toBe(
      "Жду на [адрес], [номер комнаты] в 22:00",
    );
    expect(redactForAi("Адрес: Кутузовский проспект 12к2")).toBe("Адрес: [адрес]");
    expect(redactForAi("Паспорт 45 10 123456, машина А123ВС 777")).toBe(
      "[документ], машина [госномер]",
    );
    expect(redactForAi("Я Иванов Сергей Петрович, д.р. 12.03.1985")).toBe(
      "Я [имя], [дата рождения]",
    );
    expect(redactForAi("hotel W Dubai, room 1204, 25.11.2026 at 21:00")).toBe(
      "[отель], [номер комнаты], 25.11.2026 at 21:00",
    );
    // A meeting date, a first name and wishes are what the model needs.
    expect(redactForAi("Хочу Анну на 25.11.2026 в 21:00, европейская внешность")).toBe(
      "Хочу Анну на 25.11.2026 в 21:00, европейская внешность",
    );
  });

  it("masks the guest's own name when it is known or given in an introduction", () => {
    expect(redactWithNames("Привет, меня зовут Олег. Олег из Москвы", ["Олег"])).toBe(
      "Привет, меня зовут [имя]. [имя] из Москвы",
    );
    expect(redactWithNames("Hi, my name is John Smith")).toBe("Hi, my name is [имя]");
  });
});
