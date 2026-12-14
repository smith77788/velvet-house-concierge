// Text responses (SSR pages, server-function JSON, sitemap) are compressed on
// the fly: a catalog page shrinks several times, which matters on mobile data in
// Telegram. Static JS/CSS is pre-compressed at build time (vite.config.ts) and
// images are already compressed.
//
// Brotli first when the browser takes it (every HTTPS browser and Telegram's
// webview do): the home page is ~8% smaller than with gzip, which brings it
// under the ~14 KB a fresh connection can send before waiting for the first
// acknowledgement. The server is in the US, so for a guest in Russia or the
// UAE that is one ocean round trip (150–250 ms) less on the first screen.
// Quality 5 compresses a page in about a millisecond; higher levels cost far
// more CPU for a few hundred bytes.
import { Duplex } from "node:stream";
import { constants, createBrotliCompress } from "node:zlib";

const BROTLI_QUALITY = 5;
const COMPRESSIBLE = /^(text\/(html|plain|xml|css)|application\/(json|xml|javascript)|image\/svg)/i;

function accepts(value: string, wanted: "gzip" | "br"): boolean {
  return value.split(",").some((part) => {
    const [encoding, ...params] = part.trim().toLowerCase().split(";");
    if (encoding !== wanted) return false;
    const quality = params.find((param) => param.trim().startsWith("q="));
    return !quality || Number(quality.trim().slice(2)) > 0;
  });
}

export function maybeCompress(request: Request, response: Response): Response {
  const type = response.headers.get("content-type") ?? "";
  const length = Number(response.headers.get("content-length") ?? NaN);
  if (
    !response.body ||
    request.method === "HEAD" ||
    response.status === 204 ||
    response.status === 304 ||
    response.headers.has("content-encoding") ||
    !COMPRESSIBLE.test(type) ||
    (Number.isFinite(length) && length < 1024)
  ) {
    return response;
  }
  const acceptEncoding = request.headers.get("accept-encoding") ?? "";
  const encoding = accepts(acceptEncoding, "br")
    ? "br"
    : accepts(acceptEncoding, "gzip") && typeof CompressionStream !== "undefined"
      ? "gzip"
      : null;
  if (!encoding) return response;
  const headers = new Headers(response.headers);
  headers.set("content-encoding", encoding);
  headers.delete("content-length");
  const vary = headers.get("vary");
  headers.set("vary", vary ? `${vary}, Accept-Encoding` : "Accept-Encoding");
  const compressor =
    encoding === "br"
      ? (Duplex.toWeb(
          createBrotliCompress({
            params: {
              [constants.BROTLI_PARAM_QUALITY]: BROTLI_QUALITY,
              [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
            },
          }),
        ) as unknown as ReadableWritablePair<Uint8Array, Uint8Array>)
      : new CompressionStream("gzip");
  return new Response(response.body.pipeThrough(compressor), {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
