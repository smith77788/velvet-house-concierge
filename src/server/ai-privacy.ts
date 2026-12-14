// Which AI services may see people's messages (152-ФЗ / GDPR).
//
// Guests' and models' messages are personal data. Free AI tiers may keep
// prompts and train on them (Google Gemini's free tier says so outright; most
// «:free» models on OpenRouter are served by providers that log prompts), so
// a conversation is sent only to a service whose terms rule that out:
//
//   openrouter  only paid models, and every request carries OpenRouter's
//               routing filter `provider: { data_collection: "deny", zdr: true }`:
//               it is served only by endpoints that neither train on nor keep
//               the prompt, or it fails (then the bot falls back to its rules).
//   groq        GroqCloud does not retain inference requests by default
//               (console.groq.com/docs/your-data).
//   claude      Anthropic's commercial API terms: inputs are not used for training.
//   gemini      NOT by default: the free tier is used for training. The owner
//               may add it to AI_PRIVATE_PROVIDERS after turning on paid billing.
//   custom      any other AI_BASE_URL: NOT by default, add «custom» once its
//               contract (no training, no storage) is checked.
//
//   AI_PRIVATE_PROVIDERS  comma list overriding the default «openrouter,groq,claude»;
//                         «none» switches AI off for every conversation.
//   AI_PRIVATE_MODELS     paid OpenRouter models for conversations (default below).

export type AiVendor = "openrouter" | "groq" | "gemini" | "claude" | "custom";

type Env = Record<string, string | undefined>;

export const DEFAULT_PRIVATE_VENDORS: AiVendor[] = ["openrouter", "groq", "claude"];

/**
 * Paid OpenRouter models served by several no-training, zero-retention
 * endpoints: a few cents per thousand conversations. Override with
 * AI_PRIVATE_MODELS; «:free» ids are never used for conversations.
 */
export const DEFAULT_PRIVATE_MODELS = [
  "meta-llama/llama-3.3-70b-instruct",
  "deepseek/deepseek-chat-v3-0324",
];

/** OpenRouter provider routing: only endpoints that do not train on or keep prompts. */
export const OPENROUTER_PRIVATE_ROUTING = {
  provider: { data_collection: "deny", zdr: true },
} as const;

/** Which service an OpenAI-compatible base URL belongs to. */
export function vendorOf(base: string): AiVendor {
  if (/openrouter\.ai/i.test(base)) return "openrouter";
  if (/api\.groq\.com/i.test(base)) return "groq";
  if (/generativelanguage\.googleapis\.com/i.test(base)) return "gemini";
  if (/api\.anthropic\.com/i.test(base)) return "claude";
  return "custom";
}

/** Services allowed to receive conversations, from AI_PRIVATE_PROVIDERS or the default. */
export function privateVendors(env: Env = process.env): Set<AiVendor> {
  const raw = env.AI_PRIVATE_PROVIDERS?.trim();
  if (!raw) return new Set(DEFAULT_PRIVATE_VENDORS);
  const known: AiVendor[] = ["openrouter", "groq", "gemini", "claude", "custom"];
  return new Set(
    raw
      .toLowerCase()
      .split(",")
      .map((v) => v.trim())
      .filter((v): v is AiVendor => (known as string[]).includes(v)),
  );
}

export function mayReceivePersonalData(vendor: AiVendor, env: Env = process.env): boolean {
  return privateVendors(env).has(vendor);
}

const isFree = (model: string) => /:free$/i.test(model.trim());

/**
 * Models a conversation may go to at this vendor. OpenRouter: AI_PRIVATE_MODELS,
 * else the configured paid models, else the defaults; never «:free» ones.
 */
export function privateModels(
  vendor: AiVendor,
  configured: string[],
  env: Env = process.env,
): string[] {
  if (vendor !== "openrouter") return configured;
  const own = (env.AI_PRIVATE_MODELS ?? "")
    .split(",")
    .map((m) => m.trim())
    .filter((m) => m && !isFree(m));
  if (own.length) return own;
  const paid = configured.filter((m) => !isFree(m));
  return paid.length ? paid : DEFAULT_PRIVATE_MODELS;
}

/** Extra request fields that keep a conversation private at this vendor. */
export function privateRouting(vendor: AiVendor): Record<string, unknown> {
  return vendor === "openrouter" ? { ...OPENROUTER_PRIVATE_ROUTING } : {};
}
