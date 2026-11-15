import { createIsomorphicFn } from "@tanstack/react-start";

/**
 * Content-Security-Policy. Scripts run only from this origin, from
 * telegram.org (the Mini App SDK) or as inline scripts carrying the
 * per-request nonce: TanStack's hydration/streaming scripts get it via the
 * router's `ssr.nonce`, our own inline scripts in the root shell read it from
 * the router too. No 'unsafe-inline' for scripts, so injected markup cannot
 * run code. Styles keep 'unsafe-inline' (React style attributes, motion).
 */
const BASE_DIRECTIVES = [
  "frame-ancestors 'self' https://web.telegram.org https://*.telegram.org",
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "form-action 'self'",
  // oauth.telegram.org: the website sign-in popup asks it for the result when
  // the popup is closed before it posts the result back.
  "connect-src 'self' https://api.telegram.org https://oauth.telegram.org",
  "img-src 'self' data: blob: https:",
  "style-src 'self' 'unsafe-inline'",
  // Fonts are self-hosted (src/fonts.css): no third-party font host.
  "font-src 'self' data:",
];

/** Policy for a response; without a nonce no inline script may run at all. */
export function contentSecurityPolicy(nonce?: string): string {
  const script = ["script-src 'self'", nonce ? `'nonce-${nonce}'` : "", "https://telegram.org"]
    .filter(Boolean)
    .join(" ");
  return [...BASE_DIRECTIVES, script].join("; ");
}

/**
 * Development keeps inline scripts allowed: Vite's dev server injects its own
 * inline module preambles (React Refresh) that carry no nonce.
 */
export const CSP_DEV_FALLBACK = `${contentSecurityPolicy()} 'unsafe-inline'`;

export function randomNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

/**
 * Key of the per-request nonce store. src/server.ts (the node entry) creates
 * an AsyncLocalStorage under it, generates one nonce per request, runs the
 * whole request inside it and sends the matching CSP header on HTML
 * responses, including 404/error renders. Kept on globalThis so this module
 * stays free of node-only imports for the client bundle.
 */
export const CSP_NONCE_STORE = Symbol.for("trumpcurves.cspNonceStore");

type NonceStore = { getStore(): string | undefined };

/**
 * Nonce for this render. On the server it is the request's nonce (undefined
 * in development or outside the node entry, e.g. tests); on the client the
 * router reads it back from the `csp-nonce` meta tag it renders, so
 * client-side renders produce the same attributes.
 */
export const cspNonce = createIsomorphicFn()
  .server((): string | undefined =>
    (globalThis as { [CSP_NONCE_STORE]?: NonceStore })[CSP_NONCE_STORE]?.getStore(),
  )
  .client((): string | undefined => {
    const meta = document.querySelector<HTMLMetaElement>('meta[property="csp-nonce"]');
    return meta?.content || undefined;
  });
