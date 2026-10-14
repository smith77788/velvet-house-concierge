import { describe, expect, it } from "vitest";
import { contentSecurityPolicy, CSP_DEV_FALLBACK, randomNonce } from "./csp";

const scriptSrc = (policy: string) =>
  policy.split("; ").find((d) => d.startsWith("script-src ")) ?? "";

describe("content security policy", () => {
  it("allows inline scripts only with the response nonce", () => {
    const nonce = randomNonce();
    const policy = contentSecurityPolicy(nonce);
    expect(scriptSrc(policy)).toBe(`script-src 'self' 'nonce-${nonce}' https://telegram.org`);
    expect(scriptSrc(policy)).not.toContain("unsafe-inline");
    expect(policy).toContain("frame-ancestors 'self' https://web.telegram.org");
    expect(policy).toContain("object-src 'none'");
  });

  it("allows no inline script at all without a nonce", () => {
    expect(scriptSrc(contentSecurityPolicy())).toBe("script-src 'self' https://telegram.org");
  });

  it("only the development fallback keeps 'unsafe-inline' for Vite's preambles", () => {
    expect(scriptSrc(CSP_DEV_FALLBACK)).toContain("'unsafe-inline'");
  });

  it("generates unpredictable base64 nonces", () => {
    const a = randomNonce();
    expect(a).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(randomNonce()).not.toBe(a);
  });
});
