import crypto from "node:crypto";

// Personal data in the marketing tables never sits there in the clear.
//  - Lookups go through HMAC-SHA256 with a secret pepper (MKT_PII_PEPPER), so
//    a leaked table cannot be reversed by hashing every phone number.
//  - Values that must be read back (phones, e-mails) are AES-256-GCM
//    encrypted with a versioned key ring (MKT_PII_KEYS="2:secret,1:old"); the
//    first entry encrypts, every entry decrypts, so keys can be rotated.
// Format of an encrypted value: version(1) | iv(12) | tag(16) | data.

export const IDENTITY_KINDS = ["tg_user_id", "phone", "email", "username"] as const;
export type IdentityKind = (typeof IDENTITY_KINDS)[number];

const MIN_SECRET = 32;

export class PiiKeysMissing extends Error {
  constructor() {
    super("MKT_PII_KEYS_MISSING");
  }
}

type KeyRing = { current: number; keys: Map<number, Buffer> };

/** "2:secret,1:old" → key ring; null when unset or any key is too short. */
export function parseKeyRing(raw: string | undefined): KeyRing | null {
  if (!raw?.trim()) return null;
  const keys = new Map<number, Buffer>();
  let current = 0;
  for (const part of raw.split(",")) {
    const m = /^\s*(\d{1,3}):(.+?)\s*$/.exec(part);
    if (!m) return null;
    const version = Number(m[1]);
    if (version < 1 || version > 255 || m[2].length < MIN_SECRET || keys.has(version)) return null;
    keys.set(version, crypto.createHash("sha256").update(`mkt-pii:${m[2]}`).digest());
    if (!current) current = version;
  }
  return current ? { current, keys } : null;
}

function pepper(): string | null {
  const p = process.env.MKT_PII_PEPPER ?? "";
  return p.length >= MIN_SECRET ? p : null;
}

/** Both secrets are configured, so the module can hash and encrypt. */
export function piiKeysReady(): boolean {
  return !!pepper() && !!parseKeyRing(process.env.MKT_PII_KEYS);
}

/** Canonical form of an identifier, or null when it is not usable. */
export function normalizeIdentity(kind: IdentityKind, raw: string | number): string | null {
  const v = String(raw ?? "").trim();
  if (!v) return null;
  switch (kind) {
    case "tg_user_id":
      return /^\d{1,20}$/.test(v) && Number(v) > 0 ? String(Number(v)) : null;
    case "phone": {
      let d = v.replace(/\D/g, "");
      // Russian numbers are written as 8XXXXXXXXXX as often as +7XXXXXXXXXX.
      if (d.length === 11 && d.startsWith("8")) d = `7${d.slice(1)}`;
      return d.length >= 10 && d.length <= 15 ? d : null;
    }
    case "email": {
      const e = v.toLowerCase();
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 254 ? e : null;
    }
    case "username": {
      const u = v.replace(/^@/, "").toLowerCase();
      return /^[a-z0-9_]{4,32}$/.test(u) ? u : null;
    }
  }
}

/** HMAC of a normalized identifier; null when it does not normalize. */
export function identityHash(kind: IdentityKind, raw: string | number): Buffer | null {
  const p = pepper();
  if (!p) throw new PiiKeysMissing();
  const v = normalizeIdentity(kind, raw);
  if (!v) return null;
  return crypto.createHmac("sha256", p).update(`${kind}:${v}`).digest();
}

/** Stable pseudonymous subject for a client card (consent evidence survives erasure). */
export function subjectHash(clientId: string): Buffer {
  const p = pepper();
  if (!p) throw new PiiKeysMissing();
  return crypto.createHmac("sha256", p).update(`client:${clientId}`).digest();
}

export function encryptPii(plain: string): Buffer {
  const ring = parseKeyRing(process.env.MKT_PII_KEYS);
  if (!ring) throw new PiiKeysMissing();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", ring.keys.get(ring.current)!, iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return Buffer.concat([Buffer.from([ring.current]), iv, cipher.getAuthTag(), body]);
}

export function decryptPii(data: Buffer): string {
  const ring = parseKeyRing(process.env.MKT_PII_KEYS);
  if (!ring) throw new PiiKeysMissing();
  if (data.length < 29) throw new Error("MKT_PII_CORRUPT");
  const key = ring.keys.get(data[0]);
  if (!key) throw new Error("MKT_PII_UNKNOWN_KEY");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, data.subarray(1, 13));
  decipher.setAuthTag(data.subarray(13, 29));
  return Buffer.concat([decipher.update(data.subarray(29)), decipher.final()]).toString("utf8");
}

/** Key version an encrypted value was written with (for rotation reports). */
export function piiKeyVersion(data: Buffer): number {
  return data[0] ?? 0;
}
