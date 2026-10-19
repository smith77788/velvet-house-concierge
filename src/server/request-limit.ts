/**
 * One ceiling for every request body that reaches the app (server functions,
 * page posts). Validators cap each field, but they run only after the whole
 * JSON body has been read into memory, so without this a single anonymous
 * POST of a few gigabytes could take the site and the bot down together.
 *
 * The largest legitimate body is an admin photo upload: a 20 MB image as a
 * base64 data URL is ~27 MB, plus the JSON around it.
 */
export const REQUEST_BODY_MAX_BYTES = 32 * 1024 * 1024;

// Wrapped requests whose chunked body ran past the limit mid-stream.
const overflowed = new WeakSet<Request>();

/** True once a request from limitRequestBody was cut off for its size. */
export function bodyOverflowed(request: Request): boolean {
  return overflowed.has(request);
}

export function tooLarge(): Response {
  return new Response(JSON.stringify({ error: "payload_too_large" }), {
    status: 413,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

/**
 * The request to hand on, or a 413 response. A declared length is checked
 * up front (Node's HTTP parser never reads past it); a chunked body without a
 * length is counted while it streams and aborted once over the limit.
 */
export function limitRequestBody(
  request: Request,
  maxBytes = REQUEST_BODY_MAX_BYTES,
): Request | Response {
  if (!request.body) return request;
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    const length = Number(declared);
    return Number.isFinite(length) && length > maxBytes ? tooLarge() : request;
  }
  let total = 0;
  const counted = request.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        total += chunk.byteLength;
        if (total > maxBytes) {
          overflowed.add(wrapped);
          controller.error(new Error("REQUEST_BODY_TOO_LARGE"));
        } else controller.enqueue(chunk);
      },
    }),
  );
  // Rebuilt from its parts: the Node adapter's own Request class is not one
  // undici accepts as `input`.
  const wrapped = new Request(request.url, {
    method: request.method,
    headers: request.headers,
    body: counted,
    signal: request.signal,
    duplex: "half",
  } as RequestInit);
  // The Node adapter hangs the socket address and the raw request off its own
  // Request; keep them so IP fallbacks still see the real peer.
  const extra = request as unknown as { ip?: unknown; runtime?: unknown };
  for (const key of ["ip", "runtime"] as const) {
    if (extra[key] !== undefined) Object.defineProperty(wrapped, key, { value: extra[key] });
  }
  return wrapped;
}
