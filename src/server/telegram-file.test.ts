import { afterEach, describe, expect, it, vi } from "vitest";
import { downloadTelegramFile, MAX_TELEGRAM_FILE_BYTES } from "./telegram-file";

describe("downloadTelegramFile", () => {
  afterEach(() => vi.restoreAllMocks());

  it("fails gracefully for invalid URLs and fetch errors", async () => {
    expect(await downloadTelegramFile("http://example.test/file")).toBeNull();
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("network down"));
    expect(await downloadTelegramFile("https://example.test/file")).toBeNull();
  });

  it("rejects a response over the cap even when it is streamed", async () => {
    const oversized = new Uint8Array(MAX_TELEGRAM_FILE_BYTES + 1);
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(oversized, { headers: { "content-length": String(oversized.byteLength) } }),
    );
    expect(await downloadTelegramFile("https://example.test/file")).toBeNull();
  });
});
