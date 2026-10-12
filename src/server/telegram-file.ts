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

/** Download a Telegram file with a timeout and a streaming byte cap. */
export async function downloadTelegramFile(url: string): Promise<Buffer | null> {
  if (!isTelegramFileUrl(url)) return null;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) return null;
    if (response.url && !isTelegramFileUrl(response.url)) return null;

    const advertised = Number(response.headers.get("content-length"));
    if (Number.isFinite(advertised) && advertised > MAX_TELEGRAM_FILE_BYTES) return null;

    if (!response.body) {
      const bytes = await response.arrayBuffer();
      return bytes.byteLength <= MAX_TELEGRAM_FILE_BYTES ? Buffer.from(bytes) : null;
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
          return null;
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }

    return Buffer.concat(
      chunks.map((chunk) => Buffer.from(chunk)),
      total,
    );
  } catch (e) {
    console.error("[telegram-file] download failed:", e);
    return null;
  }
}
