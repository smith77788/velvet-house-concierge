// Text responses (SSR pages, server-function JSON, sitemap) are gzipped on the
// fly: a catalog page shrinks several times, which matters on mobile data in
// Telegram. Static JS/CSS is pre-compressed at build time (vite.config.ts) and
// images are already compressed.
const COMPRESSIBLE = /^(text\/(html|plain|xml|css)|application\/(json|xml|javascript)|image\/svg)/i;

function acceptsGzip(value: string): boolean {
  return value.split(",").some((part) => {
    const [encoding, ...params] = part.trim().toLowerCase().split(";");
    if (encoding !== "gzip") return false;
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
    (Number.isFinite(length) && length < 1024) ||
    !acceptsGzip(request.headers.get("accept-encoding") ?? "") ||
    typeof CompressionStream === "undefined"
  ) {
    return response;
  }
  const headers = new Headers(response.headers);
  headers.set("content-encoding", "gzip");
  headers.delete("content-length");
  const vary = headers.get("vary");
  headers.set("vary", vary ? `${vary}, Accept-Encoding` : "Accept-Encoding");
  return new Response(response.body.pipeThrough(new CompressionStream("gzip")), {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
