import { promises as dns } from "node:dns";
import { domainToUnicode } from "node:url";
import { canonicalHost, twinHost } from "./canonical-host";
import { normalizeWebAppUrl } from "./webapp-url";

// «Домен»: is the owner's own domain connected and opening OUR site over
// HTTPS? Read-only checks from the server: DNS of the main host and its
// www/apex twin, then a real HTTPS request to /healthz. Shown in the admin so
// the owner sees «подключён / ждёт DNS / ждёт сертификат» without guessing.

/** The domain the owner bought (dúbai.online); used until SITE_URL names one. */
export const PURCHASED_DOMAIN = "xn--dbai-qra.online";
/** Shown to people: the Unicode spelling. */
export const PURCHASED_DOMAIN_DISPLAY = "dúbai.online";

export type HostState =
  /** DNS answers and https://host opens our site. */
  | "ok"
  /** Opens our site, but by a redirect (GoDaddy forwarding of the bare domain). */
  | "forwards"
  /** DNS has no record for us yet (or still the old GoDaddy site builder). */
  | "dns_wait"
  /** DNS points at Railway, HTTPS not ready yet (certificate within ~1 hour). */
  | "ssl_wait"
  /** HTTPS opens, but some other site. */
  | "wrong_site";

export type HostCheck = {
  host: string;
  display: string;
  state: HostState;
  /** CNAME target, when there is one. */
  cname: string;
  /** IPv4 addresses the host resolves to. */
  ips: string[];
  /** Where https://host ended up after redirects. */
  finalUrl: string;
};

export type DomainStatus = {
  main: string;
  mainDisplay: string;
  /** SITE_URL is set to this domain (canonical links, sitemap, redirects). */
  siteUrlSet: boolean;
  /** WEBAPP_URL is on this domain (bot buttons open the app on it). */
  webAppOnDomain: boolean;
  /** The address the app opens from now (WEBAPP_URL), for reference. */
  webAppUrl: string;
  hosts: HostCheck[];
  connected: boolean;
  /** The registry knows the domain: true, false (free — not bought), null (unknown). */
  registered: boolean | null;
  checkedAt: string;
};

/** "xn--dbai-qra.online" → "dúbai.online" for people; ASCII stays as is. */
export function displayHost(host: string): string {
  return domainToUnicode(host) || host;
}

async function resolve(host: string): Promise<{ cname: string; ips: string[] }> {
  const [cname, ips] = await Promise.all([
    dns
      .resolveCname(host)
      .then((r) => r[0] ?? "")
      .catch(() => ""),
    dns.resolve4(host).catch(() => [] as string[]),
  ]);
  return { cname: cname.toLowerCase().replace(/\.$/, ""), ips };
}

/** GET with a timeout; null on any network/TLS error. */
async function probe(url: string): Promise<Response | null> {
  try {
    return await fetch(url, {
      redirect: "follow",
      signal: AbortSignal.timeout(8000),
      headers: { "user-agent": "domain-check" },
    });
  } catch {
    return null;
  }
}

/** Our /healthz says {ok:true, web:true}. */
async function isOurs(res: Response | null): Promise<boolean> {
  if (!res?.ok) return false;
  try {
    const j = (await res.json()) as { ok?: unknown; web?: unknown };
    return j.ok === true && j.web === true;
  } catch {
    return false;
  }
}

export function classify(input: {
  cname: string;
  ips: string[];
  ours: boolean;
  finalHost: string;
  host: string;
  httpsAnswered: boolean;
}): HostState {
  if (input.ours) return input.finalHost && input.finalHost !== input.host ? "forwards" : "ok";
  const toRailway = input.cname.endsWith(".railway.app");
  if (!toRailway && !input.ips.length) return "dns_wait";
  if (toRailway) return "ssl_wait";
  // Resolves somewhere else: the GoDaddy site builder, parking, another host.
  return input.httpsAnswered ? "wrong_site" : "dns_wait";
}

/**
 * Is the domain actually registered? A DNS zone at GoDaddy alone does not
 * buy the domain: the public RDAP registry answers 404 for a free one.
 */
async function isRegistered(apex: string): Promise<boolean | null> {
  try {
    const res = await fetch(`https://rdap.org/domain/${apex}`, {
      redirect: "follow",
      signal: AbortSignal.timeout(8000),
      headers: { accept: "application/rdap+json" },
    });
    if (res.status === 404) return false;
    return res.ok ? true : null;
  } catch {
    return null;
  }
}

async function checkHost(host: string): Promise<HostCheck> {
  const { cname, ips } = await resolve(host);
  let finalUrl = "";
  let ours = false;
  let httpsAnswered = false;
  if (cname || ips.length) {
    const health = await probe(`https://${host}/healthz`);
    if (await isOurs(health)) {
      ours = true;
      httpsAnswered = true;
      finalUrl = health?.url ?? "";
    } else {
      // GoDaddy forwarding may drop the path: follow the bare domain instead.
      const root = await probe(`https://${host}/`);
      httpsAnswered = !!health || !!root;
      if (root?.url) {
        finalUrl = root.url;
        const landed = new URL(root.url).hostname;
        if (landed !== host) ours = await isOurs(await probe(`https://${landed}/healthz`));
      }
    }
  }
  let finalHost = "";
  try {
    finalHost = finalUrl ? new URL(finalUrl).hostname : "";
  } catch {
    /* keep empty */
  }
  return {
    host,
    display: displayHost(host),
    state: classify({ cname, ips, ours, finalHost, host, httpsAnswered }),
    cname,
    ips,
    finalUrl,
  };
}

let cache: { at: number; value: DomainStatus } | null = null;

export async function domainStatus(force = false): Promise<DomainStatus> {
  if (!force && cache && Date.now() - cache.at < 30_000) return cache.value;
  const configured = canonicalHost();
  // GoDaddy can't point a bare domain at Railway, so www is the main address
  // until SITE_URL names another one.
  const main =
    configured && !configured.endsWith(".railway.app") ? configured : `www.${PURCHASED_DOMAIN}`;
  const webApp = normalizeWebAppUrl(process.env.WEBAPP_URL);
  let webHost = "";
  try {
    webHost = webApp ? new URL(webApp).hostname : "";
  } catch {
    /* keep empty */
  }
  const apex = main.startsWith("www.") ? main.slice(4) : main;
  const [registered, ...hosts] = await Promise.all([
    isRegistered(apex),
    checkHost(main),
    checkHost(twinHost(main)),
  ]);
  const value: DomainStatus = {
    main,
    mainDisplay: displayHost(main),
    siteUrlSet: configured === main,
    webAppOnDomain: webHost === main,
    webAppUrl: webApp,
    hosts,
    connected: hosts[0]?.state === "ok",
    registered,
    checkedAt: new Date().toISOString(),
  };
  cache = { at: Date.now(), value };
  return value;
}
