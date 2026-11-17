import { afterEach, describe, expect, it, vi } from "vitest";

// AI concierge helpers degrade cleanly: with no provider, suggestions are
// empty and translation is null, so the manager just writes the reply.

vi.mock("./crm-plus", () => ({
  recentMessages: async () => [
    { direction: "in", text: "hello", media: null, author: null, created_at: "" },
  ],
}));

afterEach(() => vi.restoreAllMocks());

describe("guestLanguage", () => {
  it("maps stored locales to the three supported languages", async () => {
    const { guestLanguage } = await import("./concierge-ai");
    expect(guestLanguage("ar", null)).toBe("ar");
    expect(guestLanguage(null, "en-GB")).toBe("en");
    expect(guestLanguage(null, null)).toBe("ru");
    expect(guestLanguage("de", null)).toBe("ru");
  });
});

describe("without an AI provider", () => {
  it("returns no suggestions and no translation", async () => {
    vi.doMock("./llm", () => ({ llmText: async () => null }));
    const mod = await import("./concierge-ai");
    expect(await mod.suggestReplies("c1")).toEqual([]);
    expect(await mod.translateText("hello", "ru")).toBeNull();
  });
});

describe("with an AI provider", () => {
  it("parses up to three suggestions from JSON and translates text", async () => {
    vi.resetModules();
    vi.doMock("./crm-plus", () => ({
      recentMessages: async () => [
        { direction: "in", text: "hi", media: null, author: null, created_at: "" },
      ],
    }));
    vi.doMock("./llm", () => ({
      llmText: async (system: string) =>
        system.includes("JSON")
          ? '{"replies": ["Здравствуйте!", "Уточните дату", "Модель свободна", "лишний"]}'
          : "Привет",
    }));
    const mod = await import("./concierge-ai");
    expect(await mod.suggestReplies("c1")).toEqual([
      "Здравствуйте!",
      "Уточните дату",
      "Модель свободна",
    ]);
    expect(await mod.translateText("hi", "ru")).toBe("Привет");
  });
});
