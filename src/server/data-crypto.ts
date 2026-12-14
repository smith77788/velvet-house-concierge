import crypto from "node:crypto";

// Client personal data at rest (152-ФЗ / GDPR): a guest's contact in `leads`
// is stored encrypted with a key that lives only in Railway variables, never
// in the database or in a backup, so a leaked dump or a stolen backup does not
// reveal who wrote to the agency.
//
//   DATA_KEY   one secret of 32+ characters, e.g. `openssl rand -base64 32`,
//              or a ring "2:new-secret,1:old-secret" when rotating: the first
//              entry encrypts, every entry decrypts. Losing the key means
//              losing the encrypted contacts: keep a copy in a password vault.
//
// Without DATA_KEY nothing changes: values are written and read in the clear,
// exactly as before. Once it is set, new values are sealed on write and the
// old ones are sealed by a background pass (sealLeadContacts in db.ts).
//
// Reading is transparent: the database driver opens every value that carries
// the `enc1:` prefix (db.ts, transform.row), so the hundred places that show a
// lead's contact need no change. Lookups that used to compare the contact in
// SQL use a keyed hash (blind index) of its normalised form instead.
//
// Format: "enc1:" + base64url(version(1) | iv(12) | tag(16) | ciphertext).

export const SEALED_PREFIX = "enc1:";
/** Shown instead of a value that cannot be opened (key missing or changed). */
export const SEALED_PLACEHOLDER = "[зашифровано: нужен DATA_KEY]";

const MIN_SECRET = 32;

type Ring = { current: number; enc: Map<number, Buffer>; mac: Buffer };

let cache: { raw: string; ring: Ring | null } | null = null;
let warned = false;

/** "secret" or "2:secret,1:old" → key ring; null when unset or a key is too short. */
export function parseDataKey(raw: string | undefined): Ring | null {
  const value = raw?.trim() ?? "";
  if (!value) return null;
  const parts = /^\d{1,3}:/.test(value) ? value.split(",") : [`1:${value}`];
  const enc = new Map<number, Buffer>();
  let current = 0;
  let currentSecret = "";
  for (const part of parts) {
    const m = /^\s*(\d{1,3}):(.+?)\s*$/.exec(part);
    if (!m) return null;
    const version = Number(m[1]);
    if (version < 1 || version > 255 || m[2].length < MIN_SECRET || enc.has(version)) return null;
    enc.set(version, crypto.createHash("sha256").update(`data-key:enc:${m[2]}`).digest());
    if (!current) {
      current = version;
      currentSecret = m[2];
    }
  }
  if (!current) return null;
  // The blind index must not change on rotation, or old rows stop matching:
  // it is derived from the oldest key in the ring (the last entry).
  const oldest = /^\s*\d{1,3}:(.+?)\s*$/.exec(parts[parts.length - 1])?.[1] ?? currentSecret;
  const mac = crypto.createHash("sha256").update(`data-key:mac:${oldest}`).digest();
  return { current, enc, mac };
}

function ring(): Ring | null {
  const raw = process.env.DATA_KEY ?? "";
  if (cache?.raw === raw) return cache.ring;
  const parsed = parseDataKey(raw);
  if (raw.trim() && !parsed && !warned) {
    warned = true;
    console.warn(
      "[data-crypto] DATA_KEY is set but unusable (need 32+ characters); contacts stay unencrypted",
    );
  }
  cache = { raw, ring: parsed };
  return parsed;
}

/** DATA_KEY is configured: new personal data is sealed on write. */
export function dataKeyReady(): boolean {
  return !!ring();
}

export function isSealed(value: unknown): value is string {
  return typeof value === "string" && value.startsWith(SEALED_PREFIX);
}

/**
 * Encrypt a value for storage. Empty strings stay empty (nothing to hide and
 * `contact = ''` checks keep working); already sealed values are kept; with no
 * DATA_KEY the value is returned as is.
 */
export function seal(plain: string): string {
  if (!plain || isSealed(plain)) return plain;
  const r = ring();
  if (!r) return plain;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", r.enc.get(r.current)!, iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const packed = Buffer.concat([Buffer.from([r.current]), iv, cipher.getAuthTag(), body]);
  return SEALED_PREFIX + packed.toString("base64url");
}

/** Decrypt a stored value; plain values pass through. Null when it cannot be opened. */
export function open(value: string): string | null {
  if (!isSealed(value)) return value;
  const r = ring();
  if (!r) return null;
  try {
    const data = Buffer.from(value.slice(SEALED_PREFIX.length), "base64url");
    if (data.length < 29) return null;
    const key = r.enc.get(data[0]);
    if (!key) return null;
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, data.subarray(1, 13));
    decipher.setAuthTag(data.subarray(13, 29));
    return Buffer.concat([decipher.update(data.subarray(29)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/** A sealed value for display: the plain text, or a placeholder when it cannot be opened. */
export function openForDisplay(value: string): string {
  return open(value) ?? SEALED_PLACEHOLDER;
}

/**
 * Keyed hash of a normalised identifier ("phone:9991234567", "tg:ivan",
 * "email:a@b.c") for equality lookups on sealed data. Null without DATA_KEY.
 */
export function blindIndex(normalised: string | null | undefined): string | null {
  if (!normalised) return null;
  const r = ring();
  if (!r) return null;
  return crypto.createHmac("sha256", r.mac).update(normalised).digest("base64url");
}

/**
 * Driver hook (postgres.js transform.row.from): open every sealed string in a
 * result row, including strings in a top-level array column. Rows without a
 * sealed value are returned untouched, so the cost is one prefix check per
 * string column.
 */
export function openRow<T>(row: T): T {
  if (!row || typeof row !== "object") return row;
  const rec = row as Record<string, unknown>;
  for (const k in rec) {
    const v = rec[k];
    if (typeof v === "string") {
      if (v.startsWith(SEALED_PREFIX)) rec[k] = openForDisplay(v);
    } else if (Array.isArray(v) && v.some(isSealed)) {
      rec[k] = v.map((x) => (isSealed(x) ? openForDisplay(x) : x));
    }
  }
  return row;
}

/** Test hook: forget the parsed key so a changed process.env.DATA_KEY is read again. */
export function resetDataKeyCache(): void {
  cache = null;
  warned = false;
}
