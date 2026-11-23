import { describe, expect, it } from "vitest";
import { canonicalHost, canonicalRedirect, twinHost } from "./canonical-host";
import { normalizeWebAppUrl } from "./webapp-url";

const req = (host: string, path = "/", method = "GET") =>
  new Request(`http://internal:8080${path}`, {
    method,
    headers: { "x-forwarded-host": host },
  });

describe("canonical host", () => {
  it("turns an international domain into its ASCII form", () => {
    expect(canonicalHost("https://www.dúbai.online")).toBe("www.xn--dbai-qra.online");
    expect(canonicalHost("dúbai.online/")).toBe("xn--dbai-qra.online");
    expect(canonicalHost("")).toBe("");
  });

  it("pairs www and the bare domain", () => {
    expect(twinHost("www.xn--dbai-qra.online")).toBe("xn--dbai-qra.online");
    expect(twinHost("xn--dbai-qra.online")).toBe("www.xn--dbai-qra.online");
  });

  it("sends the twin to the main domain, keeping path and query", () => {
    const main = "www.xn--dbai-qra.online";
    const r = canonicalRedirect(req("xn--dbai-qra.online", "/profiles?lang=en"), main);
    expect(r?.status).toBe(301);
    expect(r?.headers.get("location")).toBe("https://www.xn--dbai-qra.online/profiles?lang=en");
    // Typed in Unicode by the browser's proxy: same host.
    expect(canonicalRedirect(req("dúbai.online"), main)?.status).toBe(301);
  });

  it("leaves the main domain, Railway, machine endpoints and POSTs alone", () => {
    const main = "www.xn--dbai-qra.online";
    expect(canonicalRedirect(req(main), main)).toBeNull();
    expect(canonicalRedirect(req("x.up.railway.app"), main)).toBeNull();
    expect(canonicalRedirect(req("xn--dbai-qra.online", "/healthz"), main)).toBeNull();
    expect(canonicalRedirect(req("xn--dbai-qra.online", "/_serverFn/abc"), main)).toBeNull();
    expect(canonicalRedirect(req("xn--dbai-qra.online", "/", "POST"), main)).toBeNull();
    expect(canonicalRedirect(req("xn--dbai-qra.online"), "")).toBeNull();
  });
});

describe("WEBAPP_URL with an international domain", () => {
  it("is sent to Telegram in ASCII form", () => {
    expect(normalizeWebAppUrl("www.dúbai.online/")).toBe("https://www.xn--dbai-qra.online");
    expect(normalizeWebAppUrl("https://x.up.railway.app")).toBe("https://x.up.railway.app");
    expect(normalizeWebAppUrl("")).toBe("");
  });
});

import { classify, displayHost } from "./domain-status";

describe("domain status", () => {
  const base = {
    cname: "",
    ips: [],
    ours: false,
    finalHost: "",
    host: "www.a.online",
    httpsAnswered: false,
  };
  it("reads the state the owner should see", () => {
    expect(classify(base)).toBe("dns_wait");
    expect(classify({ ...base, cname: "abc.up.railway.app" })).toBe("ssl_wait");
    expect(classify({ ...base, ips: ["1.2.3.4"], httpsAnswered: true })).toBe("wrong_site");
    expect(classify({ ...base, cname: "abc.up.railway.app", ours: true })).toBe("ok");
    expect(classify({ ...base, ips: ["1.2.3.4"], ours: true, finalHost: "www.b.online" })).toBe(
      "forwards",
    );
  });
  it("shows the domain in its own letters", () => {
    expect(displayHost("www.xn--dbai-qra.online")).toBe("www.dúbai.online");
  });
});
