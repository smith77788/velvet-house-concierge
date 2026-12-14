import { firstJsonObject, freeLlmConfig } from "../llm";
import {
  mayReceivePersonalData,
  privateModels,
  privateRouting,
  vendorOf,
  type AiVendor,
} from "../ai-privacy";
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
  /** Extra request fields (OpenRouter's no-training, zero-retention routing). */
  routing?: Record<string, unknown>;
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

/** The service behind a provider row, for the personal-data policy (ai-privacy.ts). */
export function providerVendor(p: ProviderDef): AiVendor {
  if (p.id === "openrouter") return vendorOf(p.base);
  return p.id;
}

/**
 * Providers that may see a guest's conversation: only services that do not
 * train on or keep it; OpenRouter only with paid models and its
 * zero-retention routing. Gemini's free tier drops out here.
 */
export function personalDataProviders(defs: ProviderDef[], env: Env = process.env): ProviderDef[] {
  return defs
    .filter((d) => mayReceivePersonalData(providerVendor(d), env))
    .map((d) => {
      const vendor = providerVendor(d);
      if (vendor !== "openrouter") return d;
      return {
        ...d,
        models: privateModels(vendor, d.models, env),
        routing: privateRouting(vendor),
      };
    });
}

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
const cooldownCause = new Map<string, { kind: FailKind; error: string }>();
const recent = new Map<ProviderId, number[]>();

export function resetProviderState(): void {
  cooldownUntil.clear();
  cooldownCause.clear();
  recent.clear();
  discovered.clear();
  slowUntil.clear();
  plainOnly.clear();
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
  /** Timed out: the model is skipped for a few minutes, the provider is fine. */
  slow?: boolean;
  /** Why it failed, for an honest message to the owner. */
  kind?: FailKind;
  error: string;
};

/** quota: 429 · down: 5xx/network/timeout · auth: key refused · model: no such model. */
export type FailKind = "quota" | "down" | "auth" | "model";

type CallInput = { system: string; user: string; json: boolean; timeoutMs: number };

type ClaudeErrorShape = {
  headers?: { get?: (name: string) => string | null };
  message?: unknown;
  status?: unknown;
};

function claudeErrorShape(value: unknown): ClaudeErrorShape {
  return typeof value === "object" && value !== null ? (value as ClaudeErrorShape) : {};
}

/** Models that timed out recently: skipped for a few minutes. */
const slowUntil = new Map<string, number>();

/** Provider:model pairs that rejected the speed-up parameters. */
const plainOnly = new Set<string>();

async function callOpenAiCompatible(
  p: ProviderDef,
  model: string,
  input: CallInput,
): Promise<CallOk | CallFail> {
  // Privacy routing is not a speed-up: never dropped on a retry.
  const base = {
    ...(p.routing ?? {}),
    model,
    temperature: 0.7,
    messages: [
      { role: "system", content: input.system },
      { role: "user", content: input.user },
    ],
  };
  // Speed-ups the provider may not support: little «thinking» (Gemini 3 thinks
  // by default and a long post then outlasts the timeout) and a JSON-only answer.
  // A 400 about them is retried once without, and remembered.
  const extras: Record<string, unknown> = {};
  if (!plainOnly.has(`${p.id}:${model}`)) {
    if (p.id === "gemini") extras.reasoning_effort = "low";
    if (input.json && p.id !== "openrouter") extras.response_format = { type: "json_object" };
  }
  const post = (body: object) =>
    fetch(`${p.base.replace(/\/+$/, "")}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${p.key}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(input.timeoutMs),
    });
  let res: Response;
  try {
    res = await post({ ...base, ...extras });
    if (res.status === 400 && Object.keys(extras).length) {
      const why = await res
        .clone()
        .text()
        .catch(() => "");
      if (/reasoning|thinking|response_format|json/i.test(why)) {
        plainOnly.add(`${p.id}:${model}`);
        res = await post(base);
      }
    }
  } catch (e) {
    const timeout = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    // A slow model is not a dead provider: the next (lighter) model is tried.
    return timeout
      ? {
          ok: false,
          slow: true,
          kind: "down",
          error: `модель «${model}» не ответила за ${Math.round(input.timeoutMs / 1000)} с`,
        }
      : {
          ok: false,
          cool: { scope: "provider", ms: 15_000 },
          kind: "down",
          error: e instanceof Error ? e.name : "network",
        };
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    if (res.status === 429)
      return {
        ok: false,
        cool: { scope: "provider", ms: retryAfterMs(res.headers.get("retry-after"), body) },
        kind: "quota",
        error: "HTTP 429",
      };
    if (res.status === 401 || res.status === 403)
      return {
        ok: false,
        cool: { scope: "provider", ms: 10 * 60_000 },
        kind: "auth",
        error: `HTTP ${res.status} (ключ не принят)`,
      };
    if (res.status === 404 || res.status === 400)
      return {
        ok: false,
        cool: { scope: "model", ms: 60 * 60_000 },
        kind: "model",
        error: `модель «${model}» недоступна (HTTP ${res.status})`,
      };
    return {
      ok: false,
      cool: { scope: "provider", ms: 15_000 },
      kind: "down",
      error: `HTTP ${res.status}`,
    };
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
        kind: "quota",
        error: "HTTP 429",
      };
    }
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError)
      return {
        ok: false,
        cool: { scope: "provider", ms: 10 * 60_000 },
        kind: "auth",
        error: "ключ Claude не принят",
      };
    if (e instanceof Anthropic.NotFoundError || e instanceof Anthropic.BadRequestError)
      return {
        ok: false,
        cool: { scope: "model", ms: 60 * 60_000 },
        kind: "model",
        error: `модель: ${String(error.message ?? "ошибка").slice(0, 120)}`,
      };
    if (e instanceof Anthropic.APIError)
      return {
        ok: false,
        cool: { scope: "provider", ms: 15_000 },
        kind: "down",
        error: `HTTP ${String(error.status ?? "?")}`,
      };
    return { ok: false, cool: { scope: "provider", ms: 15_000 }, kind: "down", error: "сеть" };
  }
}

// ---------- finding a model that exists ----------

// Providers retire model names (Gemini 2.0 Flash was shut down on 1 June 2026;
// 2.5 is closed to new projects). When every configured name answers «no such
// model», the provider's own model list (GET /models, same key) is read and
// the best text model on it is used, so a retired default never stops the bot.

const discovered = new Map<ProviderId, { models: string[]; at: number }>();
const DISCOVERY_TTL_MS = 6 * 60 * 60_000;

/** Best text models first, from a provider's /models list. Pure. */
export function rankModels(provider: ProviderId, ids: string[]): string[] {
  const clean = [...new Set(ids.map((id) => id.replace(/^models\//, "").trim()).filter(Boolean))];
  const version = (id: string) => {
    const m = id.match(/(\d+(?:\.\d+)?)/);
    return m ? Number(m[1]) : 0;
  };
  if (provider === "gemini") {
    return clean
      .filter((id) => /^gemini-/.test(id) && /flash/.test(id))
      .filter(
        (id) => !/image|tts|audio|live|embed|vision|exp|thinking|computer|robotics|native/.test(id),
      )
      .sort((a, b) => {
        // Stable named versions before previews and «latest» aliases, newest first, full before lite.
        const rank = (id: string) => (/preview/.test(id) ? 2 : /latest/.test(id) ? 1 : 0);
        return (
          rank(a) - rank(b) ||
          version(b) - version(a) ||
          Number(/lite/.test(a)) - Number(/lite/.test(b)) ||
          a.localeCompare(b)
        );
      })
      .slice(0, 4);
  }
  return clean
    .filter((id) => !/whisper|guard|tts|speech|embed|prompt|vision|compound|audio/i.test(id))
    .sort((a, b) => {
      const score = (id: string) =>
        (/versatile|70b|120b|maverick/i.test(id) ? 2 : 0) +
        (/llama|qwen|gpt-oss|kimi/i.test(id) ? 1 : 0);
      return score(b) - score(a) || a.localeCompare(b);
    })
    .slice(0, 4);
}

async function discoverModels(p: ProviderDef): Promise<string[]> {
  const hit = discovered.get(p.id);
  if (hit && Date.now() - hit.at < DISCOVERY_TTL_MS) return hit.models;
  let models: string[] = [];
  try {
    const res = await fetch(`${p.base.replace(/\/+$/, "")}/models`, {
      headers: { authorization: `Bearer ${p.key}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) {
      const body = (await res.json().catch(() => null)) as {
        data?: { id?: string }[];
        models?: { name?: string }[];
      } | null;
      const ids = [
        ...(body?.data ?? []).map((m) => m.id ?? ""),
        ...(body?.models ?? []).map((m) => m.name ?? ""),
      ];
      models = rankModels(p.id, ids);
    } else {
      console.warn(`[ai-staff] ${p.id} /models: HTTP ${res.status}`);
    }
  } catch (e) {
    console.warn(`[ai-staff] ${p.id} /models:`, e instanceof Error ? e.message : e);
  }
  discovered.set(p.id, { models, at: Date.now() });
  return models;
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
  /**
   * The text carries someone's messages (a guest's conversation). Default true:
   * only services that do not train on or keep it are asked. Set false only
   * for text written by the agency itself (a channel post).
   */
  personalData?: boolean;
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
      /** busy: quota or outage, try later · auth: a key was refused · model: no usable model name */
      reason: "off" | "limit" | "no_provider" | "busy" | "refused" | "auth" | "model";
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
  const defs = providerDefs(s, deps.env);
  const order = providerOrder(
    s.provider,
    req.personalData === false ? defs : personalDataProviders(defs, deps.env),
  );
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
  const kinds = new Set<FailKind>();
  const deadline = Date.now() + (req.background ? BG_WAIT_MS : 0);

  for (const p of order) {
    if (coolingDown(p.id)) {
      const cause = cooldownCause.get(p.id);
      if (cause) {
        kinds.add(cause.kind);
        lastError = `${p.label}: ${cause.error}`;
      }
      continue;
    }
    let wait = slotWait(p);
    if (wait > 0) {
      if (!req.background || Date.now() + wait > deadline) continue;
      await sleep(wait);
      wait = slotWait(p);
      if (wait > 0) continue;
    }
    const tried = new Set<string>();
    let providerFailed = false;
    const attempt = async (model: string): Promise<AiAnswer | "next"> => {
      const modelKey = `${p.id}:${model}`;
      if (tried.has(model) || coolingDown(p.id)) return "next";
      if ((slowUntil.get(modelKey) ?? 0) > Date.now()) {
        kinds.add("down");
        lastError ||= `${p.label}: модель «${model}» недавно не успела ответить`;
        return "next";
      }
      if (coolingDown(modelKey)) {
        // Known missing from an earlier try within the hour.
        kinds.add("model");
        lastError ||= `${p.label}: модель «${model}» недоступна`;
        return "next";
      }
      tried.add(model);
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
        kinds.add(r.kind ?? "down");
        if (r.refused) {
          // A refusal is an answer: it is not passed on to a less careful model.
          refused = true;
          providerFailed = true;
          return "next";
        }
        if (r.slow) slowUntil.set(modelKey, Date.now() + 5 * 60_000);
        if (r.cool) {
          const key = r.cool.scope === "model" ? modelKey : p.id;
          coolDown(key, r.cool.ms);
          cooldownCause.set(key, { kind: r.kind ?? "down", error: r.error });
        }
        if (r.cool?.scope === "provider") providerFailed = true;
      } else {
        lastError = `${p.label}: нет JSON в ответе`;
        kinds.add("down");
      }
      return "next";
    };
    for (const model of p.models) {
      const a = await attempt(model);
      if (a !== "next") return a;
      if (providerFailed) break;
    }
    // Every configured name is unknown to the provider: use one it lists.
    const allMissing =
      p.id !== "claude" && !providerFailed && p.models.every((m) => coolingDown(`${p.id}:${m}`));
    if (allMissing) {
      const found = await discoverModels(p);
      if (!found.length)
        lastError = `${p.label}: ни одна модель из настроек не найдена, список моделей ключа пуст`;
      for (const model of found.slice(0, 3)) {
        if (slotWait(p) > 0) break;
        const a = await attempt(model);
        if (a !== "next") return a;
        if (providerFailed) break;
      }
    }
    if (refused) break;
  }
  if (refused) return { ok: false, reason: "refused" };
  // «Try later» only when later can help: a quota or an outage. A refused key or
  // a missing model is a setting to fix and is named as such.
  const detail = lastError || "все провайдеры на паузе";
  if (!kinds.size || kinds.has("quota") || kinds.has("down"))
    return { ok: false, reason: "busy", detail };
  if (kinds.has("auth")) return { ok: false, reason: "auth", detail };
  return { ok: false, reason: "model", detail };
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
