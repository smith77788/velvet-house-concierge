import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  aiStaffAsk,
  providerDefs,
  providerOrder,
  rankModels,
  resetProviderState,
  retryAfterMs,
} from "./providers";
import { redactStrict } from "./privacy";
import { nextIn, parseAiStaffSettings, PROVIDER_CHOICES } from "./settings";
import {
  AUTOPILOT_RUBRICS,
  assembleCaption,
  nextRubric,
  signatureLine,
  buildPostPrompt,
  contentFacts,
  generateAiPost,
  rubricById,
} from "./content";

const settings = (raw: Record<string, string> = {}) => parseAiStaffSettings(raw);

// Routing mechanics are tested with Gemini too; for guests' conversations it
// is off by default (its free tier trains on prompts), see ai-privacy.ts.
const ALL = "gemini,groq,openrouter,claude";

describe("guest conversations and AI training", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    resetProviderState();
  });

  it("never sends a conversation to Gemini's free tier, but may write a post with it", async () => {
    const hosts: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        hosts.push(new URL(url).host);
        return Response.json({ choices: [{ message: { content: '{"a":1}' } }] });
      }),
    );
    const deps = { settings: settings(), usedToday: async () => 0, env: { GEMINI_API_KEY: "g" } };
    const guest = await aiStaffAsk({ task: "reception", system: "s", user: "u", json: true }, deps);
    expect(guest).toMatchObject({ ok: false, reason: "no_provider" });
    expect(hosts).toEqual([]);
    const post = await aiStaffAsk(
      { task: "post", system: "s", user: "u", json: true, personalData: false },
      deps,
    );
    expect(post).toMatchObject({ ok: true, provider: "gemini" });
  });

  it("uses Groq for a conversation and OpenRouter only with paid models and zero retention", async () => {
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: { body: string }) => {
        bodies.push(JSON.parse(init.body));
        return Response.json({ choices: [{ message: { content: '{"a":1}' } }] });
      }),
    );
    const a = await aiStaffAsk(
      { task: "reception", system: "s", user: "u", json: true },
      {
        settings: { ...settings(), provider: "openrouter" },
        usedToday: async () => 0,
        env: { AI_API_KEY: "k", AI_MODELS: "x/y:free" },
      },
    );
    expect(a).toMatchObject({ ok: true, provider: "openrouter" });
    expect(bodies[0]).toMatchObject({
      provider: { data_collection: "deny", zdr: true },
    });
    expect(String(bodies[0].model)).not.toMatch(/:free$/);
  });
});

describe("AI employee settings", () => {
  it("has safe defaults", () => {
    const s = settings();
    expect(s.enabled).toBe(true);
    expect(s.provider).toBe("auto");
    expect(s.modes.content).toBe("draft");
    expect(s.modes.reception).toBe("off");
    expect(s.dailyCalls).toBe(500);
    expect(s.name).toBe("Ева");
  });

  it("reads the owner's values and ignores junk", () => {
    const s = settings({
      ai_staff_enabled: "0",
      ai_staff_provider: "groq",
      ai_staff_daily_calls: "0",
      ai_staff_gemini_models: "gemini-x, bad model!,",
      ai_staff_mode_reception: "auto",
      ai_staff_mode_crm: "draft", // not available for CRM → off
      ai_staff_tone: "weird",
    });
    expect(s.enabled).toBe(false);
    expect(s.provider).toBe("groq");
    expect(s.dailyCalls).toBe(0);
    expect(s.geminiModels).toEqual(["gemini-x"]);
    expect(s.modes.reception).toBe("auto");
    expect(s.modes.crm).toBe("off");
    expect(s.tone).toBe("reserved");
  });

  it("cycles choices", () => {
    expect(nextIn(PROVIDER_CHOICES, "claude")).toBe("auto");
    expect(nextIn(PROVIDER_CHOICES, "auto")).toBe("gemini");
  });
});

describe("privacy mask", () => {
  it("hides cards, wallets, accounts and contacts", () => {
    const out = redactStrict(
      "карта 2200 7001 2345 6789, usdt TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE, " +
        "eth 0x52908400098527886E0F7030069857D2E4169EE7, счёт 40817810099910004312, @ivan_petrov",
    );
    expect(out).not.toMatch(/2200|TQn9|0x5290|40817|ivan/);
    expect(out).toContain("[карта]");
    expect(out).toContain("[кошелёк]");
  });
});

describe("provider routing", () => {
  beforeEach(() => resetProviderState());
  afterEach(() => vi.unstubAllGlobals());

  it("finds keys in the right variables, reusing the Groq voice key", () => {
    const defs = providerDefs(settings(), { GEMINI_API_KEY: "g", AI_STT_API_KEY: "q" });
    const ready = Object.fromEntries(defs.map((d) => [d.id, !!d.key]));
    expect(ready).toEqual({ gemini: true, groq: true, openrouter: false, claude: false });
  });

  it("asks the chosen provider first, Claude only when chosen", () => {
    const env = { GEMINI_API_KEY: "g", GROQ_API_KEY: "q", ANTHROPIC_API_KEY: "a" };
    const auto = providerOrder("auto", providerDefs(settings(), env)).map((p) => p.id);
    expect(auto).toEqual(["gemini", "groq"]);
    const groq = providerOrder("groq", providerDefs(settings(), env)).map((p) => p.id);
    expect(groq).toEqual(["groq", "gemini"]);
    const claude = providerOrder("claude", providerDefs(settings(), env)).map((p) => p.id);
    expect(claude[0]).toBe("claude");
  });

  it("reads how long a 429 asks to wait", () => {
    expect(retryAfterMs("12", "")).toBe(12_000);
    expect(retryAfterMs(null, '{"retryDelay": "41s"}')).toBe(41_000);
    expect(retryAfterMs(null, "Quota exceeded: GenerateRequestsPerDayPerProject")).toBe(3_600_000);
    expect(retryAfterMs(null, "")).toBe(30_000);
  });

  it("is quiet when off, over the limit or without keys", async () => {
    expect(
      await aiStaffAsk(
        { task: "t", system: "s", user: "u" },
        { settings: settings({ ai_staff_enabled: "0" }) },
      ),
    ).toMatchObject({ ok: false, reason: "off" });
    expect(
      await aiStaffAsk(
        { task: "t", system: "s", user: "u" },
        {
          settings: settings({ ai_staff_daily_calls: "5" }),
          usedToday: async () => 5,
          env: { GEMINI_API_KEY: "g" },
        },
      ),
    ).toMatchObject({ ok: false, reason: "limit" });
    expect(
      await aiStaffAsk(
        { task: "t", system: "s", user: "u" },
        { settings: settings(), usedToday: async () => 0, env: {} },
      ),
    ).toMatchObject({ ok: false, reason: "no_provider" });
  });

  it("moves to Groq when Gemini answers 429, then remembers the pause", async () => {
    const hosts: string[] = [];
    const bodies: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        hosts.push(new URL(url).host);
        bodies.push(String(init.body));
        if (url.includes("googleapis"))
          return new Response('{"error":{"details":[{"retryDelay":"20s"}]}}', { status: 429 });
        return Response.json({ choices: [{ message: { content: 'ok {"a":1}' } }] });
      }),
    );
    const deps = {
      settings: settings(),
      usedToday: async () => 0,
      env: { GEMINI_API_KEY: "g", GROQ_API_KEY: "q", AI_PRIVATE_PROVIDERS: ALL },
    };
    const a = await aiStaffAsk(
      { task: "t", system: "s", user: "+7 999 123-45-67", json: true },
      deps,
    );
    expect(a).toMatchObject({ ok: true, provider: "groq", json: { a: 1 } });
    expect(hosts).toEqual(["generativelanguage.googleapis.com", "api.groq.com"]);
    // The phone never left.
    expect(bodies.join(" ")).not.toContain("999");
    hosts.length = 0;
    await aiStaffAsk({ task: "t", system: "s", user: "u" }, deps);
    expect(hosts).toEqual(["api.groq.com"]);
  });

  it("tries the next model when one is retired and fails JSON answers", async () => {
    const models: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const m = JSON.parse(String(init.body)).model as string;
        models.push(m);
        if (m === "old") return new Response("not found", { status: 404 });
        return Response.json({ choices: [{ message: { content: "prose only" } }] });
      }),
    );
    const a = await aiStaffAsk(
      { task: "t", system: "s", user: "u", json: true },
      {
        settings: settings({ ai_staff_gemini_models: "old,new" }),
        usedToday: async () => 0,
        env: { GEMINI_API_KEY: "g", AI_PRIVATE_PROVIDERS: ALL },
      },
    );
    expect(models).toEqual(["old", "new"]);
    expect(a).toMatchObject({ ok: false, reason: "busy" });
  });
});

describe("retired model names", () => {
  beforeEach(() => resetProviderState());
  afterEach(() => vi.unstubAllGlobals());
  const deps = (raw: Record<string, string> = {}) => ({
    settings: settings(raw),
    usedToday: async () => 0,
    env: { GEMINI_API_KEY: "g", AI_PRIVATE_PROVIDERS: ALL },
  });

  it("ranks the provider's own list: stable newest full Flash first", () => {
    expect(
      rankModels("gemini", [
        "models/gemini-2.5-flash",
        "models/gemini-3.8-flash",
        "models/gemini-3.5-flash-lite",
        "models/gemini-3.9-flash-preview",
        "models/gemini-flash-latest",
        "models/gemini-3.8-flash-image",
        "models/text-embedding-004",
        "models/gemini-4-argon",
      ]),
    ).toEqual([
      "gemini-3.8-flash",
      "gemini-3.5-flash-lite",
      "gemini-2.5-flash",
      "gemini-flash-latest",
    ]);
    expect(
      rankModels("groq", [
        "whisper-large-v3",
        "llama-3.1-8b-instant",
        "llama-3.3-70b-versatile",
      ])[0],
    ).toBe("llama-3.3-70b-versatile");
  });

  it("finds a working model in the key's list when every configured name is gone", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.endsWith("/models")) {
          calls.push("list");
          return Response.json({
            data: [{ id: "models/gemini-3.9-flash" }, { id: "models/gemini-2.0-flash" }],
          });
        }
        const m = JSON.parse(String(init?.body)).model as string;
        calls.push(m);
        if (m !== "gemini-3.9-flash") return new Response("not found", { status: 404 });
        return Response.json({ choices: [{ message: { content: "Привет" } }] });
      }),
    );
    const a = await aiStaffAsk(
      { task: "t", system: "s", user: "u" },
      deps({ ai_staff_gemini_models: "gemini-2.0-flash" }),
    );
    expect(a).toMatchObject({ ok: true, model: "gemini-3.9-flash" });
    expect(calls).toEqual(["gemini-2.0-flash", "list", "gemini-3.9-flash"]);
    // Next time the retired name is skipped without a request.
    calls.length = 0;
    await aiStaffAsk(
      { task: "t", system: "s", user: "u" },
      deps({ ai_staff_gemini_models: "gemini-2.0-flash" }),
    );
    expect(calls).toEqual(["gemini-3.9-flash"]);
  });

  it("says «model unavailable», not «busy», for a 404 with nothing to fall back to", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.endsWith("/models") ? Response.json({ data: [] }) : new Response("nf", { status: 404 }),
      ),
    );
    const a = await aiStaffAsk(
      { task: "t", system: "s", user: "u" },
      deps({ ai_staff_gemini_models: "nope" }),
    );
    expect(a).toMatchObject({ ok: false, reason: "model" });
  });

  it("says «key refused» for 401/403 and «busy» only for quota", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("denied", { status: 403 })),
    );
    expect(await aiStaffAsk({ task: "t", system: "s", user: "u" }, deps())).toMatchObject({
      ok: false,
      reason: "auth",
    });
    // A second request during cooldown must not relabel a bad key as temporary load.
    expect(await aiStaffAsk({ task: "t", system: "s", user: "u" }, deps())).toMatchObject({
      ok: false,
      reason: "auth",
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    resetProviderState();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("slow down", { status: 429 })),
    );
    expect(await aiStaffAsk({ task: "t", system: "s", user: "u" }, deps())).toMatchObject({
      ok: false,
      reason: "busy",
    });
  });
});

describe("content manager", () => {
  it("counts only aggregate facts", () => {
    const now = new Date("2026-11-24T12:00:00Z");
    const f = contentFacts(
      [
        { city_slug: "moscow", created_at: "2026-11-22T00:00:00Z" },
        { city_slug: "moscow", created_at: "2026-10-01T00:00:00Z" },
        { city_slug: "dubai", created_at: null },
      ],
      now,
    );
    expect(f.published).toBe(3);
    expect(f.newThisWeek).toBe(1);
    expect(f.cities[0].count).toBe(2);
  });

  it("builds a prompt with the owner's rules and the facts", () => {
    const p = buildPostPrompt({
      rubric: rubricById("today")!,
      facts: { published: 12, newThisWeek: 0, cities: [] },
      settings: settings({ ai_staff_rules: "без слова «эксклюзив»", ai_staff_name: "Ника" }),
      brand: "Brand",
    });
    expect(p.system).toContain("Ника");
    expect(p.system).toContain("без слова «эксклюзив»");
    expect(p.user).toContain("Опубликованных анкет: 12");
  });

  it("lays out a story: bold headline, italic hook, accents, signature", () => {
    const cap = assembleCaption(
      {
        headline: "Вечер <для> двоих",
        hook: "Планы на вечер?",
        paragraphs: ["Всё & сразу, **без лишних вопросов**.", "Тихо и __только для своих__."],
        closing: "Смотри сам 👇",
      },
      "Brand · 18+",
      "story",
    )!;
    expect(cap).toBe(
      "<b>Вечер &lt;для&gt; двоих</b>\n\n<i>Планы на вечер?</i>\n\n" +
        "Всё &amp; сразу, <b>без лишних вопросов</b>.\n\nТихо и <u>только для своих</u>.\n\n" +
        "<b>Смотри сам</b>\n\n<i>Brand · 18+</i>",
    );
  });

  it("lays out cards as quote blocks and a quote post as a blockquote hook", () => {
    const cards = assembleCaption(
      {
        headline: "Закрытый каталог",
        hook: "Не для всех.",
        points: [
          { title: "Настоящие фото", text: "проверяем вручную" },
          { title: "Консьерж", text: "на связи" },
        ],
        closing: "Только для своих.",
      },
      "B · 18+",
      "cards",
    )!;
    expect(cards).toContain(
      "<blockquote><b>Настоящие фото</b>\nпроверяем вручную</blockquote>\n<blockquote>",
    );
    const quote = assembleCaption(
      { headline: "Х", hook: "Ты занят.", paragraphs: ["Опиши вечер."] },
      "B · 18+",
      "quote",
    )!;
    expect(quote).toContain("<blockquote><i>Ты занят.</i></blockquote>");
    // cards need at least two points
    expect(
      assembleCaption({ headline: "Х", hook: "у", points: [{ title: "один" }] }, "B", "cards"),
    ).toBeNull();
  });

  it("rejects explicit or linked text but not ordinary words like «канал»", () => {
    const ok = { headline: "Наш канал", hook: "Анализ вечера", paragraphs: ["текст"] };
    expect(assembleCaption(ok, "B")).not.toBeNull();
    expect(assembleCaption({ ...ok, hook: "Интим досуг" }, "B")).toBeNull();
    expect(assembleCaption({ ...ok, paragraphs: ["невинные на одну ночь"] }, "B")).toBeNull();
    expect(assembleCaption({ ...ok, paragraphs: ["пиши t.me/someone"] }, "B")).toBeNull();
    expect(assembleCaption({ ...ok, headline: "" }, "B")).toBeNull();
  });

  it("fits the 1024-character caption by shedding the least important parts", () => {
    const long = "очень длинный абзац ".repeat(15);
    const cap = assembleCaption(
      { headline: "Х", hook: "у", paragraphs: [long, long, long], closing: "к" },
      "B · 18+",
    )!;
    expect(cap.length).toBeLessThanOrEqual(1024);
    expect(cap).toContain("<b>Х</b>");
  });

  it("rotates autopilot rubrics without repeats", () => {
    expect(nextRubric([])).toBe("catalog");
    expect(nextRubric(["catalog", "how"])).toBe("today");
    expect(nextRubric(AUTOPILOT_RUBRICS.slice().reverse())).toBe(AUTOPILOT_RUBRICS[0]);
  });

  it("keeps the signature and 18+ mark", () => {
    expect(signatureLine({ signature: "" }, "Brand")).toBe("Brand · 18+");
    expect(signatureLine({ signature: "Тихо. Красиво." }, "B")).toBe("Тихо. Красиво. · 18+");
  });

  it("writes a post with our buttons, retrying a bad answer once", async () => {
    const ask = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        text: "",
        json: { headline: "секс" },
        provider: "gemini",
        model: "m",
      })
      .mockResolvedValueOnce({
        ok: true,
        text: "",
        json: {
          headline: "Планы на вечер?",
          hook: "Вечер решается сегодня.",
          paragraphs: ["Кто свободен сегодня — видно сразу."],
          closing: "Смотреть",
        },
        provider: "groq",
        model: "llama",
      });
    const r = await generateAiPost({
      rubricId: "today",
      deps: {
        settings: settings(),
        facts: { published: 3, newThisWeek: 0, cities: [] },
        brand: "B",
        ask,
      },
    });
    expect(ask).toHaveBeenCalledTimes(2);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.post.key).toBe("aipost");
      expect(r.post.buttons.length).toBeGreaterThan(0);
      expect(r.provider).toBe("groq");
    }
  });

  it("explains why it cannot write", async () => {
    const r = await generateAiPost({
      rubricId: "today",
      deps: {
        settings: settings(),
        facts: { published: 0, newThisWeek: 0, cities: [] },
        brand: "B",
        ask: async () => ({ ok: false, reason: "no_provider" }),
      },
    });
    expect(r).toMatchObject({ ok: false });
    if (!r.ok) expect(r.message).toContain("GEMINI_API_KEY");
    const off = await generateAiPost({
      rubricId: "today",
      deps: {
        settings: settings({ ai_staff_mode_content: "off" }),
        facts: { published: 0, newThisWeek: 0, cities: [] },
        brand: "B",
      },
    });
    // A post asked for by hand is written even with the autopilot role off.
    if (!off.ok) expect(off.message).not.toContain("выключена");
  });
});

describe("slow models and optional parameters", () => {
  beforeEach(() => resetProviderState());
  afterEach(() => vi.unstubAllGlobals());
  const deps = {
    settings: settings({ ai_staff_gemini_models: "slow,fast" }),
    usedToday: async () => 0,
    env: { GEMINI_API_KEY: "g", AI_PRIVATE_PROVIDERS: ALL },
  };

  it("moves to the next model after a timeout and skips the slow one for a while", async () => {
    const models: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const m = JSON.parse(String(init.body)).model as string;
        models.push(m);
        if (m === "slow") throw Object.assign(new Error("t"), { name: "TimeoutError" });
        return Response.json({ choices: [{ message: { content: '{"a":1}' } }] });
      }),
    );
    const a = await aiStaffAsk({ task: "t", system: "s", user: "u", json: true }, deps);
    expect(a).toMatchObject({ ok: true, model: "fast" });
    await aiStaffAsk({ task: "t", system: "s", user: "u", json: true }, deps);
    expect(models).toEqual(["slow", "fast", "fast"]);
  });

  it("asks Gemini to think little and answer JSON, dropping both if refused", async () => {
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const b = JSON.parse(String(init.body)) as Record<string, unknown>;
        bodies.push(b);
        if (b.reasoning_effort)
          return new Response("Unknown name reasoning_effort", { status: 400 });
        return Response.json({ choices: [{ message: { content: '{"a":1}' } }] });
      }),
    );
    const a = await aiStaffAsk({ task: "t", system: "s", user: "u", json: true }, deps);
    expect(a).toMatchObject({ ok: true, model: "slow" });
    expect(bodies[0]).toMatchObject({
      reasoning_effort: "low",
      response_format: { type: "json_object" },
    });
    expect(bodies[1].reasoning_effort).toBeUndefined();
  });

  it("names a slow model honestly", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw Object.assign(new Error("t"), { name: "TimeoutError" });
      }),
    );
    const r = await generateAiPost({
      rubricId: "today",
      deps: {
        settings: deps.settings,
        facts: { published: 0, newThisWeek: 0, cities: [] },
        brand: "B",
        ask: (req, d) => aiStaffAsk(req, { ...d, ...deps }),
      },
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain("слишком долго");
  });
});
