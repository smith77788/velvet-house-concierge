import { brotliDecompressSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { maybeCompress } from "./compress";

const page = "<html>" + "x".repeat(5000) + "</html>";
const req = (enc = "gzip, br", method = "GET") =>
  new Request("http://x/", { method, headers: { "accept-encoding": enc } });
const html = (body = page, extra: Record<string, string> = {}) =>
  new Response(body, { headers: { "content-type": "text/html; charset=utf-8", ...extra } });

describe("maybeCompress", () => {
  it("prefers brotli when the browser accepts it", async () => {
    const res = maybeCompress(req("gzip, deflate, br"), html());
    expect(res.headers.get("content-encoding")).toBe("br");
    expect(res.headers.get("vary")).toMatch(/Accept-Encoding/);
    expect(res.headers.get("content-length")).toBeNull();
    const body = Buffer.from(await res.arrayBuffer());
    expect(body.length).toBeLessThan(page.length / 10);
    expect(brotliDecompressSync(body).toString()).toBe(page);
  });

  it("gzips HTML for browsers without brotli", async () => {
    const res = maybeCompress(req("gzip, deflate"), html());
    expect(res.headers.get("content-encoding")).toBe("gzip");
    expect(res.headers.get("vary")).toMatch(/Accept-Encoding/);
    const raw = await new Response(res.body!.pipeThrough(new DecompressionStream("gzip"))).text();
    expect(raw).toBe(page);
  });

  it("leaves images, small bodies and non-gzip clients alone", () => {
    const img = new Response("abc".repeat(1000), { headers: { "content-type": "image/webp" } });
    expect(maybeCompress(req(), img)).toBe(img);
    const small = html("<p>hi</p>", { "content-length": "9" });
    expect(maybeCompress(req(), small)).toBe(small);
    const plain = html();
    expect(maybeCompress(req("identity"), plain)).toBe(plain);
    const head = html();
    expect(maybeCompress(req("gzip", "HEAD"), head)).toBe(head);
  });

  it("does not double-encode", () => {
    const pre = html(page, { "content-encoding": "br" });
    expect(maybeCompress(req(), pre)).toBe(pre);
  });

  it("honours gzip q=0 and compresses bodies without a length header", async () => {
    const refused = html(page);
    expect(maybeCompress(req("gzip;q=0"), refused)).toBe(refused);

    const compressed = maybeCompress(req("br;q=0, gzip;q=0.8"), html(page));
    expect(compressed.headers.get("content-encoding")).toBe("gzip");
    expect(compressed.headers.get("vary")).toBe("Accept-Encoding");
  });
});
