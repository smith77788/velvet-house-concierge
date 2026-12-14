// Free AI models through the OpenAI-compatible API that most free providers
// speak: OpenRouter (models ending in ":free"), Groq, Google Gemini's free
// tier, a local Ollama. The provider is chosen by settings, never by code:
//
//   AI_BASE_URL   https://openrouter.ai/api/v1 (default)
//                 https://api.groq.com/openai/v1
//                 https://generativelanguage.googleapis.com/v1beta/openai
//   AI_API_KEY    the provider's key (free accounts are enough)
//   AI_MODELS     comma-separated, tried in order: free models are often busy,
//                 the next one takes over
//
// Voice messages are transcribed the same way (/audio/transcriptions):
//   AI_STT_BASE_URL  https://api.groq.com/openai/v1 (default; free Whisper)
//   AI_STT_API_KEY   defaults to AI_API_KEY when the base URLs match
//   AI_STT_MODEL     whisper-large-v3-turbo (default)
//
// With nothing set, every caller falls back to its rule-based path.
//
// Everything sent from here is someone's message (a guest's request, a model's
// reply), i.e. personal data. So it goes only to a service that does not train
// on it or keep it (src/server/ai-privacy.ts: paid OpenRouter models with the
// zero-retention routing filter, Groq, Claude; never Gemini's free tier or
// «:free» models), and it is masked first (src/server/ai-redact.ts: phones,
// @usernames, e-mails, links, addresses, hotels, room numbers, documents,
// full names). Free models stay available for the AI employee's posts
// (ai-staff), which carry no one's messages.

import {
  mayReceivePersonalData,
  privateModels,
  privateRouting,
  vendorOf,
  type AiVendor,
} from "./ai-privacy";
import { redactPersonal } from "./ai-redact";

const TIMEOUT_MS = 20_000;

const env = (k: string) => process.env[k]?.trim() || "";

// Free OpenRouter models, tried in order (busy ones are skipped). Used when
// AI_MODELS is not set, so the owner only has to paste a free AI_API_KEY. The
// list rotates over time; override it in AI_MODELS with ids from
// https://openrouter.ai/collections/free-models if one is retired.
export const DEFAULT_FREE_MODELS = [
  "google/gemma-4-26b-a4b-it:free",
  "nvidia/nemotron-3.5-super-vl:free",
  "nvidia/nemotron-3-ultra-550b-a55b:free",
  "deepseek/deepseek-chat-v3-0324:free",
  "meta-llama/llama-3.3-70b-instruct:free",
];

function config(source: Record<string, string | undefined> = process.env) {
  const get = (k: string) => source[k]?.trim() || "";
  const models = get("AI_MODELS")
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
  return {
    base: (get("AI_BASE_URL") || "https://openrouter.ai/api/v1").replace(/\/+$/, ""),
    key: get("AI_API_KEY"),
    // With only a key set, fall back to the free defaults.
    models: models.length ? models : DEFAULT_FREE_MODELS,
  };
}

/** The free provider configured through AI_BASE_URL / AI_API_KEY / AI_MODELS. */
export function freeLlmConfig(source: Record<string, string | undefined> = process.env): {
  base: string;
  key: string;
  models: string[];
} {
  return config(source);
}

/**
 * The configured service as it may be used for people's messages: no key when
 * the service may train on or keep them, paid models only on OpenRouter.
 */
export function privateLlmConfig(source: Record<string, string | undefined> = process.env): {
  base: string;
  key: string;
  models: string[];
  vendor: AiVendor;
} {
  const c = config(source);
  const vendor = vendorOf(c.base);
  const allowed = mayReceivePersonalData(vendor, source);
  return {
    base: c.base,
    key: allowed ? c.key : "",
    models: allowed ? privateModels(vendor, c.models, source) : [],
    vendor,
  };
}

let warnedBlocked = false;

export function llmAvailable(): boolean {
  const c = privateLlmConfig();
  if (!c.key && config().key && !warnedBlocked) {
    warnedBlocked = true;
    console.warn(
      `[llm] AI for conversations is off: ${c.vendor} may train on or keep messages (see src/server/ai-privacy.ts, AI_PRIVATE_PROVIDERS)`,
    );
  }
  return !!c.key && c.models.length > 0;
}

/** Contacts, addresses, hotels, documents and full names never leave for a provider. */
export function redactForAi(text: string): string {
  return redactPersonal(text);
}

/** The first JSON object in a model's answer (free models wrap it in prose or ```). */
export function firstJsonObject(text: string): Record<string, unknown> | null {
  const start = text.indexOf("{");
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (ch === "\\") i++;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) {
      try {
        const v: unknown = JSON.parse(text.slice(start, i + 1));
        return v && typeof v === "object" && !Array.isArray(v)
          ? (v as Record<string, unknown>)
          : null;
      } catch {
        return null;
      }
    }
  }
  return null;
}

/**
 * Ask for a JSON object. Each configured model is tried in turn; null when no
 * model is configured or none answered with JSON, so callers keep their
 * rule-based result.
 */
export async function llmJson(
  system: string,
  user: string,
): Promise<Record<string, unknown> | null> {
  const c = privateLlmConfig();
  if (!c.key || !c.models.length) return null;
  for (const model of c.models) {
    try {
      const res = await fetch(`${c.base}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${c.key}` },
        body: JSON.stringify({
          ...privateRouting(c.vendor),
          model,
          temperature: 0,
          messages: [
            { role: "system", content: system },
            { role: "user", content: redactForAi(user) },
          ],
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) {
        console.warn(`[llm] ${model}: HTTP ${res.status}`);
        continue;
      }
      const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
      const json = firstJsonObject(body.choices?.[0]?.message?.content ?? "");
      if (json) return json;
    } catch (e) {
      console.warn(`[llm] ${model}:`, e instanceof Error ? e.message : e);
    }
  }
  return null;
}

/**
 * Ask for a plain-text answer (a translation, a suggested reply). Each model is
 * tried in turn; null when no model is configured or none answered, so callers
 * keep their own fallback. `maxWords` keeps a chatty free model in check.
 */
export async function llmText(system: string, user: string): Promise<string | null> {
  const c = privateLlmConfig();
  if (!c.key || !c.models.length) return null;
  for (const model of c.models) {
    try {
      const res = await fetch(`${c.base}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${c.key}` },
        body: JSON.stringify({
          ...privateRouting(c.vendor),
          model,
          temperature: 0.2,
          messages: [
            { role: "system", content: system },
            { role: "user", content: redactForAi(user) },
          ],
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) {
        console.warn(`[llm] ${model}: HTTP ${res.status}`);
        continue;
      }
      const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
      const text = body.choices?.[0]?.message?.content?.trim();
      if (text) return text;
    } catch (e) {
      console.warn(`[llm] ${model}:`, e instanceof Error ? e.message : e);
    }
  }
  return null;
}

function sttConfig() {
  const base = (env("AI_STT_BASE_URL") || "https://api.groq.com/openai/v1").replace(/\/+$/, "");
  const sameHost = base === config().base;
  // A voice message is a person's voice: only to a service that keeps no data.
  const allowed = mayReceivePersonalData(vendorOf(base));
  return {
    base,
    key: allowed ? env("AI_STT_API_KEY") || (sameHost ? config().key : "") : "",
    model: env("AI_STT_MODEL") || "whisper-large-v3-turbo",
  };
}

export function sttAvailable(): boolean {
  return !!sttConfig().key;
}

/** A voice message as text, or null when no transcription service is set or it failed. */
export async function transcribe(
  audio: Blob,
  filename = "voice.ogg",
  language?: string,
): Promise<string | null> {
  const c = sttConfig();
  if (!c.key) return null;
  try {
    const form = new FormData();
    form.append("file", audio, filename);
    form.append("model", c.model);
    // The guest's language as a hint: short phrases are recognised better.
    if (language) form.append("language", language);
    const res = await fetch(`${c.base}/audio/transcriptions`, {
      method: "POST",
      headers: { authorization: `Bearer ${c.key}` },
      body: form,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      console.warn(`[stt] HTTP ${res.status}`);
      return null;
    }
    const body = (await res.json()) as { text?: string };
    return body.text?.trim() || null;
  } catch (e) {
    console.warn("[stt]", e instanceof Error ? e.message : e);
    return null;
  }
}
