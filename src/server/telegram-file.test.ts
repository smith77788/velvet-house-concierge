import { afterEach, describe, expect, it, vi } from "vitest";
import {
  downloadTelegramFile,
  downloadTelegramFileDetailed,
  MAX_TELEGRAM_FILE_BYTES,
} from "./telegram-file";

describe("downloadTelegramFile", () => {
  afterEach(() => vi.restoreAllMocks());

  it("fails gracefully for invalid URLs and fetch errors", async () => {
    expect(await downloadTelegramFile("http://example.test/file")).toBeNull();
    const invalid = await downloadTelegramFileDetailed("http://example.test/file");
    expect(invalid).toMatchObject({ ok: false, reason: "invalid-url" });
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network down"));
    expect(await downloadTelegramFile("https://api.telegram.org/file/bot123/photo.jpg")).toBeNull();
    const failed = await downloadTelegramFileDetailed(
      "https://api.telegram.org/file/bot123/photo.jpg",
    );
    expect(failed).toMatchObject({ ok: false, reason: "network" });
    expect(await downloadTelegramFile("https://example.test/file")).toBeNull();
  });

  it("rejects a response over the cap even when it is streamed", async () => {
    const oversized = new Uint8Array(MAX_TELEGRAM_FILE_BYTES + 1);
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(oversized, {
        headers: { "content-length": String(oversized.byteLength) },
      }),
    );
    expect(await downloadTelegramFile("https://api.telegram.org/file/bot123/photo.jpg")).toBeNull();
  });

  it("enforces the cap while reading chunked data without content-length", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(MAX_TELEGRAM_FILE_BYTES - 1));
        controller.enqueue(new Uint8Array(2));
        controller.close();
      },
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(stream));
    expect(await downloadTelegramFile("https://api.telegram.org/file/bot123/photo.jpg")).toBeNull();
  });

  it("rejects a redirect that lands outside Telegram", async () => {
    const response = new Response("ok");
    Object.defineProperty(response, "url", { value: "https://evil.example/file" });
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(response);
    expect(await downloadTelegramFile("https://api.telegram.org/file/bot123/photo.jpg")).toBeNull();
  });
});
