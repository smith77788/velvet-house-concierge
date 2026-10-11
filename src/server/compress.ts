// Text responses (SSR pages, server-function JSON, sitemap) are gzipped on the
// fly: a catalog page shrinks several times, which matters on mobile data in
// Telegram. Static JS/CSS is pre-compressed at build time (vite.config.ts) and
// images are already compressed.
const COMPRESSIBLE = /^(text\/(html|plain|xml|css)|application\/(json|xml|javascript)|image\/svg)/i;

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
    length < 1024 ||
    !/\bgzip\b/i.test(request.headers.get("accept-encoding") ?? "") ||
    typeof CompressionStream === "undefined"
  ) {
    return response;
  }
  const headers = new Headers(response.headers);
  headers.set("content-encoding", "gzip");
  headers.delete("content-length");
  headers.append("vary", "Accept-Encoding");
  return new Response(response.body.pipeThrough(new CompressionStream("gzip")), {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
