// Optional AI background generation for channel posters. It stays off until the
// owner adds an image-generation key to the environment (Railway), exactly like
// BOT_TOKEN — so nothing here runs, or costs anything, without their key. When a
// key is present the bot can generate a luxury/city ambiance background, which
// is then branded by photoPoster (src/server/promo-card.ts). Any failure (no
// key, blocked host, provider error, safety refusal) returns null and the
// caller falls back to a real photo, so a channel post is never broken by this.
//
// Default provider: OpenAI Images (gpt-image-1). Override the model with
// IMAGE_GEN_MODEL. The key lives in IMAGE_GEN_API_KEY.

const ENDPOINT = "https://api.openai.com/v1/images/generations";

/** True when an image-generation key is configured. */
export function imageGenAvailable(): boolean {
  return !!process.env.IMAGE_GEN_API_KEY?.trim();
}

/**
 * Generate a portrait background from a text prompt. Returns the image bytes,
 * or null when generation is off or fails. Never throws.
 */
export async function generateBackground(prompt: string): Promise<Buffer | null> {
  const key = process.env.IMAGE_GEN_API_KEY?.trim();
  if (!key) return null;
  const model = process.env.IMAGE_GEN_MODEL?.trim() || "gpt-image-1";
  try {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({
        model,
        prompt,
        n: 1,
        size: "1024x1536",
        quality: "high",
      }),
      signal: AbortSignal.timeout(90_000),
    });
    const json = (await res.json().catch(() => null)) as {
      data?: { b64_json?: string; url?: string }[];
      error?: { message?: string };
    } | null;
    if (!res.ok || !json || json.error) {
      console.warn("[image-gen] failed:", json?.error?.message ?? `HTTP ${res.status}`);
      return null;
    }
    const item = json.data?.[0];
    if (item?.b64_json) return Buffer.from(item.b64_json, "base64");
    if (item?.url) {
      const img = await fetch(item.url, { signal: AbortSignal.timeout(30_000) });
      if (!img.ok) return null;
      return Buffer.from(await img.arrayBuffer());
    }
    return null;
  } catch (e) {
    console.warn("[image-gen] error:", (e as Error).message);
    return null;
  }
}
