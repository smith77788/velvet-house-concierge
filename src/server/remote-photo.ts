import https from "node:https";
import net from "node:net";
import dns from "node:dns";
import type { IncomingMessage } from "node:http";
import { MAX_PHOTO_BYTES } from "./uploads";

/**
 * Download an admin-supplied photo URL so it can be re-encoded and stored on
 * the volume like an upload. Stored photos go through the signed /uploads
 * route, so a closed-catalogue profile never exposes a permanent public link.
 *
 * SSRF guards: https on port 443 only, no credentials in the URL, every
 * resolved address (checked at connect time, so DNS rebinding cannot swap it)
 * must be public unicast, at most 3 redirects (each re-checked), a hard
 * timeout and a streaming byte cap.
 */

export type RemotePhotoFailure =
  | "invalid-url"
  | "blocked-address"
  | "network"
  | "timeout"
  | "http-status"
  | "too-many-redirects"
  | "too-large";

export type RemotePhotoResult =
  | { ok: true; buffer: Buffer }
  | { ok: false; reason: RemotePhotoFailure };

type LookupFn = (
  hostname: string,
  options: dns.LookupAllOptions,
  callback: (err: NodeJS.ErrnoException | null, addresses: dns.LookupAddress[]) => void,
) => void;

export type RemotePhotoOptions = {
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  /** Injected in tests; defaults to the system resolver. */
  lookup?: LookupFn;
};

const blocked = new net.BlockList();
for (const [addr, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  blocked.addSubnet(addr, prefix, "ipv4");
}
for (const [addr, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
] as const) {
  blocked.addSubnet(addr, prefix, "ipv6");
}

/** True for loopback, private, link-local, CGNAT, multicast, reserved and similar ranges. */
export function isBlockedAddress(address: string): boolean {
  const family = net.isIP(address);
  if (family === 4) return blocked.check(address, "ipv4");
  if (family !== 6) return true;
  const lower = address.toLowerCase();
  // IPv4-mapped / IPv4-compatible IPv6 (::ffff:10.0.0.1, ::ffff:a00:1).
  const mapped = /^(?:0*:)*:(?:ffff:)?(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
  if (mapped) return isBlockedAddress(mapped[1]);
  const hex = /^(?:0*:)*:ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
  if (hex) {
    const hi = parseInt(hex[1], 16);
    const lo = parseInt(hex[2], 16);
    return isBlockedAddress(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  }
  if (/^(?:0*:)*:ffff:/.test(lower) || lower.startsWith("::ffff")) return true;
  return blocked.check(address, "ipv6");
}

/** Parse and vet a URL before any network access. */
export function checkRemotePhotoUrl(value: string): URL | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  if (url.port && url.port !== "443") return null;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost")) return null;
  if (net.isIP(host) && isBlockedAddress(host)) return null;
  return url;
}

class BlockedAddressError extends Error {
  code = "EBLOCKEDADDRESS";
}

function guardedLookup(base: LookupFn) {
  return (
    hostname: string,
    options: dns.LookupOptions,
    callback: (
      err: NodeJS.ErrnoException | null,
      address: string | dns.LookupAddress[],
      family?: number,
    ) => void,
  ) => {
    base(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) return callback(err, "", 0);
      if (!addresses.length || addresses.some((a) => isBlockedAddress(a.address))) {
        return callback(new BlockedAddressError(`blocked address for ${hostname}`), "", 0);
      }
      if (options.all) return callback(null, addresses);
      callback(null, addresses[0].address, addresses[0].family);
    });
  };
}

function requestOnce(
  url: URL,
  lookup: LookupFn,
  signal: AbortSignal,
): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      // Never route through a proxy agent or reuse sockets across hosts.
      agent: false,
      lookup: guardedLookup(lookup) as unknown as typeof dns.lookup,
      signal,
      headers: { accept: "image/*", "user-agent": "TrumpCurvesPhotoFetcher/1.0" },
    });
    req.on("response", resolve);
    req.on("error", reject);
  });
}

export async function downloadRemotePhoto(
  value: string,
  opts: RemotePhotoOptions = {},
): Promise<RemotePhotoResult> {
  const maxBytes = opts.maxBytes ?? MAX_PHOTO_BYTES;
  const maxRedirects = opts.maxRedirects ?? 3;
  const lookup = opts.lookup ?? (dns.lookup as unknown as LookupFn);
  const signal = AbortSignal.timeout(opts.timeoutMs ?? 15_000);
  let url = checkRemotePhotoUrl(value);
  if (!url) return { ok: false, reason: "invalid-url" };

  for (let hop = 0; ; hop++) {
    let res: IncomingMessage;
    try {
      res = await requestOnce(url, lookup, signal);
    } catch (e) {
      if (e instanceof BlockedAddressError) return { ok: false, reason: "blocked-address" };
      if (signal.aborted) return { ok: false, reason: "timeout" };
      return { ok: false, reason: "network" };
    }
    const status = res.statusCode ?? 0;
    if (status >= 300 && status < 400 && res.headers.location) {
      res.destroy();
      if (hop >= maxRedirects) return { ok: false, reason: "too-many-redirects" };
      let next: URL | null = null;
      try {
        next = checkRemotePhotoUrl(new URL(res.headers.location, url).toString());
      } catch {
        next = null;
      }
      if (!next) return { ok: false, reason: "invalid-url" };
      url = next;
      continue;
    }
    if (status < 200 || status >= 300) {
      res.destroy();
      return { ok: false, reason: "http-status" };
    }
    const advertised = Number(res.headers["content-length"]);
    if (Number.isFinite(advertised) && advertised > maxBytes) {
      res.destroy();
      return { ok: false, reason: "too-large" };
    }
    const chunks: Buffer[] = [];
    let total = 0;
    try {
      for await (const chunk of res as AsyncIterable<Buffer>) {
        total += chunk.length;
        if (total > maxBytes) {
          res.destroy();
          return { ok: false, reason: "too-large" };
        }
        chunks.push(chunk);
      }
    } catch {
      return { ok: false, reason: signal.aborted ? "timeout" : "network" };
    }
    // The declared content type is ignored: sharp sniffs and re-encodes.
    return { ok: true, buffer: Buffer.concat(chunks, total) };
  }
}
