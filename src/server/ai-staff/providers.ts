import { firstJsonObject, freeLlmConfig } from "../llm";
import { recordAiAction } from "./journal";
import { redactStrict } from "./privacy";
import { readAiStaffSettings, type AiStaffSettings, type ProviderChoice } from "./settings";

// One door to every language model the AI employee may use. The provider is a
// setting, not code: free ones (Google Gemini, Groq, OpenRouter) by default,
// Claude when the owner chooses it and puts a key in. Keys live in Railway
// variables; the choice and model names live in the settings table.
//
//   GEMINI_API_KEY     https://aistudio.google.com/apikey (free tier)
//   GROQ_API_KEY       https://console.groq.com/keys (free tier); the Groq key
//                      already set for voice messages (AI_STT_API_KEY) is reused
//   AI_BASE_URL / AI_API_KEY / AI_MODELS   any OpenAI-compatible service (llm.ts)
//   ANTHROPIC_API_KEY  paid; used only when «Мозг» is set to Claude
//
// Free tiers answer 429 when their per-minute or per-day quota runs out. A
// provider that does is put on cooldown for as long as it asks (or longer for a
// spent daily quota) and the next one takes over; a request made in the
// background waits for a free slot, one made while a guest waits does not.

export type ProviderId = "gemini" | "groq" | "openrouter" | "claude";

export type ProviderDef = {
  id: ProviderId;
  label: string;
  paid: boolean;
  /** Requests per minute we allow ourselves (below the free tier's limit). */
  rpm: number;
  base: string;
  key: string;
  models: string[];
};

const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/openai";
const GROQ_BASE = "https://api.groq.com/openai/v1";

type Env = Record<string, string | undefined>;
const val = (env: Env, k: string) => env[k]?.trim() || "";

/** Every provider and whether it has a key, for the settings screen and routing. */
export function providerDefs(s: AiStaffSettings, env: Env = process.env): ProviderDef[] {
  const free = freeLlmConfig(env);
  const freeIs = (host: string) => free.base.includes(host);
  const sttBase = val(env, "AI_STT_BASE_URL") || GROQ_BASE;
  return [
    {
      id: "gemini",
      label: "Google Gemini",
      paid: false,
      rpm: 10,
      base: GEMINI_BASE,
      key:
        val(env, "GEMINI_API_KEY") ||
        val(env, "GOOGLE_API_KEY") ||
        (freeIs("generativelanguage.googleapis.com") ? free.key : ""),
      models: s.geminiModels,
    },
    {
      id: "groq",
      label: "Groq · Llama",
      paid: false,
      rpm: 25,
      base: GROQ_BASE,
      key:
        val(env, "GROQ_API_KEY") ||
        (freeIs("api.groq.com") ? free.key : "") ||
        (sttBase.includes("api.groq.com") ? val(env, "AI_STT_API_KEY") : ""),
      models: s.groqModels,
    },
    {
      id: "openrouter",
      label: freeIs("openrouter.ai") ? "OpenRouter" : "Свой сервис (AI_BASE_URL)",
      paid: false,
      rpm: 15,
      base: free.base,
      // Gemini or Groq set through AI_BASE_URL are already listed above.
      key: freeIs("generativelanguage.googleapis.com") || freeIs("api.groq.com") ? "" : free.key,
      models: free.models,
    },
    {
      id: "claude",
      label: "Claude",
      paid: true,
      rpm: 40,
      base: "",
      key: val(env, "ANTHROPIC_API_KEY"),
      models: [s.claudeModel],
    },
  ];
}

export const providerReady = (p: ProviderDef) => !!p.key && p.models.length > 0;

/** Who is asked, in order: the owner's choice first, then the other free ones. */
export function providerOrder(choice: ProviderChoice, defs: ProviderDef[]): ProviderDef[] {
  const byId = new Map(defs.map((d) => [d.id, d]));
  const free: ProviderId[] = ["gemini", "groq", "openrouter"];
  const ids: ProviderId[] =
    choice === "auto" ? free : [choice, ...free.filter((f) => f !== choice)];
  return ids.map((id) => byId.get(id)!).filter((d) => d && providerReady(d));
}

// ---------- quotas and cooldowns (per process; enough for one Railway service) ----------

const cooldownUntil = new Map<string, number>();
const recent = new Map<ProviderId, number[]>();

export function resetProviderState(): void {
  cooldownUntil.clear();
  recent.clear();
}

export function coolingDown(key: string, now = Date.now()): number {
  const until = cooldownUntil.get(key) ?? 0;
  return until > now ? until - now : 0;
}

function coolDown(key: string, ms: number, now = Date.now()): void {
  cooldownUntil.set(key, Math.max(cooldownUntil.get(key) ?? 0, now + ms));
}

/** Milliseconds until this provider has a free slot in its per-minute budget. */
function slotWait(p: ProviderDef, now = Date.now()): number {
  const list = (recent.get(p.id) ?? []).filter((t) => t > now - 60_000);
  recent.set(p.id, list);
  return list.length < p.rpm ? 0 : list[0] + 60_000 - now;
}

function takeSlot(p: ProviderDef, now = Date.now()): void {
  const list = recent.get(p.id) ?? [];
  list.push(now);
  recent.set(p.id, list);
}

/** How long a 429 asks us to wait: Retry-After, Gemini's retryDelay, or a default. */
export function retryAfterMs(header: string | null, body: string): number {
  if (/PerDay|per day|daily/i.test(body)) return 60 * 60_000;
  const h = Number(header);
  if (Number.isFinite(h) && h > 0) return Math.min(h * 1000, 10 * 60_000);
  const m = body.match(/"retryDelay"\s*:\s*"(\d+)(?:\.\d+)?s"/);
  if (m) return Math.min(Number(m[1]) * 1000, 10 * 60_000);
  return 30_000;
}

// ---------- calls ----------

type CallOk = { ok: true; text: string };
type CallFail = {
  ok: false;
  /** what to put on cooldown and for how long */
  cool?: { scope: "provider" | "model"; ms: number };
  refused?: boolean;
  error: string;
};

type CallInput = { system: string; user: string; json: boolean; timeoutMs: number };

type ClaudeErrorShape = {
  headers?: { get?: (name: string) => string | null };
  message?: unknown;
  status?: unknown;
};

function claudeErrorShape(value: unknown): ClaudeErrorShape {
  return typeof value === "object" && value !== null ? (value as ClaudeErrorShape) : {};
}

async function callOpenAiCompatible(
  p: ProviderDef,
  model: string,
  input: CallInput,
): Promise<CallOk | CallFail> {
  let res: Response;
  try {
    res = await fetch(`${p.base.replace(/\/+$/, "")}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${p.key}` },
      body: JSON.stringify({
        model,
        temperature: 0.7,
        messages: [
          { role: "system", content: input.system },
          { role: "user", content: input.user },
        ],
      }),
      signal: AbortSignal.timeout(input.timeoutMs),
    });
  } catch (e) {
    return {
      ok: false,
      cool: { scope: "provider", ms: 15_000 },
      error: e instanceof Error ? e.name : "network",
    };
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    if (res.status === 429)
      return {
        ok: false,
        cool: { scope: "provider", ms: retryAfterMs(res.headers.get("retry-after"), body) },
        error: "HTTP 429",
      };
    if (res.status === 401 || res.status === 403)
      return {
        ok: false,
        cool: { scope: "provider", ms: 10 * 60_000 },
        error: `HTTP ${res.status} (ключ)`,
      };
    if (res.status === 404 || res.status === 400)
      return {
        ok: false,
        cool: { scope: "model", ms: 60 * 60_000 },
        error: `HTTP ${res.status} (модель)`,
      };
    return { ok: false, cool: { scope: "provider", ms: 15_000 }, error: `HTTP ${res.status}` };
  }
  const body = (await res.json().catch(() => null)) as {
    choices?: { message?: { content?: string } }[];
  } | null;
  const text = body?.choices?.[0]?.message?.content?.trim();
  return text ? { ok: true, text } : { ok: false, error: "пустой ответ" };
}

async function callClaude(
  p: ProviderDef,
  model: string,
  input: CallInput,
): Promise<CallOk | CallFail> {
  // Keep the free providers usable in lightweight installs that omit the paid
  // Claude SDK. Production installs declare the package in package.json.
  const anthropicModule = "@anthropic-ai/sdk" as string;
  const { default: Anthropic } = await import(/* @vite-ignore */ anthropicModule);
  const client = new Anthropic({ apiKey: p.key, timeout: input.timeoutMs, maxRetries: 1 });
  try {
    const msg = await client.messages.create({
      model,
      max_tokens: 4000,
      output_config: { effort: "low" },
      system: input.system,
      messages: [{ role: "user", content: input.user }],
    });
    if (msg.stop_reason === "refusal") return { ok: false, refused: true, error: "отказ модели" };
    const text = msg.content
      .flatMap((b: { type: string; text?: string }) => (b.type === "text" ? [b.text] : []))
      .join("")
      .trim();
    return text ? { ok: true, text } : { ok: false, error: "пустой ответ" };
  } catch (e) {
    const error = claudeErrorShape(e);
    if (e instanceof Anthropic.RateLimitError) {
      const ra = error.headers?.get?.("retry-after") ?? null;
      return {
        ok: false,
        cool: { scope: "provider", ms: retryAfterMs(ra, "") },
        error: "HTTP 429",
      };
    }
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError)
      return {
        ok: false,
        cool: { scope: "provider", ms: 10 * 60_000 },
        error: "ключ Claude не принят",
      };
    if (e instanceof Anthropic.NotFoundError || e instanceof Anthropic.BadRequestError)
      return {
        ok: false,
        cool: { scope: "model", ms: 60 * 60_000 },
        error: `модель: ${String(error.message ?? "ошибка").slice(0, 120)}`,
      };
    if (e instanceof Anthropic.APIError)
      return {
        ok: false,
        cool: { scope: "provider", ms: 15_000 },
        error: `HTTP ${String(error.status ?? "?")}`,
      };
    return { ok: false, cool: { scope: "provider", ms: 15_000 }, error: "сеть" };
  }
}

// ---------- the door ----------

export type AiRequest = {
  /** Short name for the journal: "post", "plan", "reply"… */
  task: string;
  system: string;
  /** Redacted (contacts, cards, wallets) before it leaves. */
  user: string;
  /** Expect a JSON object; an answer without one counts as a failure. */
  json?: boolean;
  /** Not waited on by a guest: may wait for a free slot (up to 60 s). */
  background?: boolean;
};

export type AiAnswer =
  | {
      ok: true;
      text: string;
      json: Record<string, unknown> | null;
      provider: ProviderId;
      model: string;
    }
  | {
      ok: false;
      reason: "off" | "limit" | "no_provider" | "busy" | "refused";
      detail?: string;
    };

type Deps = {
  settings?: AiStaffSettings;
  env?: Env;
  /** Today's request count, for the daily limit. */
  usedToday?: () => Promise<number>;
  sleep?: (ms: number) => Promise<void>;
};

const BG_WAIT_MS = 60_000;

export async function aiStaffAsk(req: AiRequest, deps: Deps = {}): Promise<AiAnswer> {
  const s = deps.settings ?? (await readAiStaffSettings());
  if (!s.enabled) return { ok: false, reason: "off" };
  if (s.dailyCalls > 0) {
    const used = deps.usedToday
      ? await deps.usedToday()
      : (await import("./journal").then((j) => j.aiDayStats())).total;
    if (used >= s.dailyCalls)
      return { ok: false, reason: "limit", detail: `${used}/${s.dailyCalls}` };
  }
  const order = providerOrder(s.provider, providerDefs(s, deps.env));
  if (!order.length) return { ok: false, reason: "no_provider" };

  const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const input: CallInput = {
    system: req.system,
    user: redactStrict(req.user),
    json: !!req.json,
    timeoutMs: req.background ? 60_000 : 25_000,
  };
  let lastError = "";
  let refused = false;
  const deadline = Date.now() + (req.background ? BG_WAIT_MS : 0);

  for (const p of order) {
    if (coolingDown(p.id)) continue;
    let wait = slotWait(p);
    if (wait > 0) {
      if (!req.background || Date.now() + wait > deadline) continue;
      await sleep(wait);
      wait = slotWait(p);
      if (wait > 0) continue;
    }
    for (const model of p.models) {
      const modelKey = `${p.id}:${model}`;
      if (coolingDown(modelKey) || coolingDown(p.id)) continue;
      takeSlot(p);
      const started = Date.now();
      const r =
        p.id === "claude"
          ? await callClaude(p, model, input)
          : await callOpenAiCompatible(p, model, input);
      const json = r.ok && req.json ? firstJsonObject(r.text) : null;
      const good = r.ok && (!req.json || !!json);
      await recordAiAction({
        task: req.task,
        provider: p.id,
        model,
        ok: good,
        ms: Date.now() - started,
        error: r.ok ? (good ? null : "нет JSON в ответе") : r.error,
        inputChars: input.system.length + input.user.length,
        outputChars: r.ok ? r.text.length : 0,
      });
      if (r.ok && good) return { ok: true, text: r.text, json, provider: p.id, model };
      if (!r.ok) {
        lastError = `${p.label}: ${r.error}`;
        if (r.refused) {
          // A refusal is an answer: it is not passed on to a less careful model.
          refused = true;
          break;
        }
        if (r.cool) coolDown(r.cool.scope === "model" ? modelKey : p.id, r.cool.ms);
        if (r.cool?.scope === "provider") break;
      } else {
        lastError = `${p.label}: нет JSON в ответе`;
      }
    }
    if (refused) break;
  }
  if (refused) return { ok: false, reason: "refused" };
  return { ok: false, reason: "busy", detail: lastError || "все провайдеры на паузе" };
}

/** Provider rows for the settings screen: name, key present, paused for how long. */
export async function providerStatus(): Promise<
  { id: ProviderId; label: string; paid: boolean; ready: boolean; pausedMs: number }[]
> {
  const s = await readAiStaffSettings();
  return providerDefs(s).map((p) => ({
    id: p.id,
    label: p.label,
    paid: p.paid,
    ready: providerReady(p),
    pausedMs: coolingDown(p.id),
  }));
}
