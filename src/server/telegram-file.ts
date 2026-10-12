/** Maximum download size accepted from Telegram for a user-uploaded photo. */
export const MAX_TELEGRAM_FILE_BYTES = 20 * 1024 * 1024;

function isTelegramFileUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "api.telegram.org";
  } catch {
    return false;
  }
}

export type TelegramFileFailureReason =
  | "invalid-url"
  | "network"
  | "http-status"
  | "redirect"
  | "advertised-too-large"
  | "stream-too-large"
  | "read-failed";

export type TelegramFileResult =
  { ok: true; buffer: Buffer } | { ok: false; reason: TelegramFileFailureReason };

/** Download a Telegram file with a timeout and a streaming byte cap. */
export async function downloadTelegramFile(url: string): Promise<Buffer | null> {
  const result = await downloadTelegramFileDetailed(url);
  return result.ok ? result.buffer : null;
}

export async function downloadTelegramFileDetailed(url: string): Promise<TelegramFileResult> {
  if (!isTelegramFileUrl(url)) return { ok: false, reason: "invalid-url" };
  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  } catch (e) {
    console.error("[telegram-file] request failed:", e);
    return { ok: false, reason: "network" };
  }
  try {
    if (!response.ok) return { ok: false, reason: "http-status" };
    if (response.url && !isTelegramFileUrl(response.url)) {
      return { ok: false, reason: "redirect" };
    }

    const advertised = Number(response.headers.get("content-length"));
    if (Number.isFinite(advertised) && advertised > MAX_TELEGRAM_FILE_BYTES) {
      return { ok: false, reason: "advertised-too-large" };
    }

    if (!response.body) {
      const bytes = await response.arrayBuffer();
      return bytes.byteLength <= MAX_TELEGRAM_FILE_BYTES
        ? { ok: true, buffer: Buffer.from(bytes) }
        : { ok: false, reason: "stream-too-large" };
    }

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_TELEGRAM_FILE_BYTES) {
          await reader.cancel();
          return { ok: false, reason: "stream-too-large" };
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }

    return {
      ok: true,
      buffer: Buffer.concat(
        chunks.map((chunk) => Buffer.from(chunk)),
        total,
      ),
    };
  } catch (e) {
    console.error("[telegram-file] response read failed:", e);
    return { ok: false, reason: "read-failed" };
  }
}
