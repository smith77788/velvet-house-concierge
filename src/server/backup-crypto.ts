import crypto from "node:crypto";

// Backups hold guests' contacts and the whole CRM, so they never leave the
// server unencrypted. Format: "VHB1" | salt(16) | iv(12) | tag(16) | data,
// AES-256-GCM with a key derived from BACKUP_PASSWORD by scrypt.
// scripts/restore-backup.mjs decrypts the same format — keep them in sync.

const MAGIC = Buffer.from("VHB1");
const HEADER_BYTES = 48;

function keyFor(password: string, salt: Buffer): Buffer {
  return crypto.scryptSync(password, salt, 32, {
    N: 2 ** 15,
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024,
  });
}

export function encryptBackup(data: Buffer, password: string): Buffer {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", keyFor(password, salt), iv);
  const body = Buffer.concat([cipher.update(data), cipher.final()]);
  return Buffer.concat([MAGIC, salt, iv, cipher.getAuthTag(), body]);
}

export function decryptBackup(file: Buffer, password: string): Buffer {
  if (!file.subarray(0, 4).equals(MAGIC)) throw new Error("not an encrypted backup");
  if (file.length < HEADER_BYTES) throw new Error("truncated encrypted backup");
  const salt = file.subarray(4, 20);
  const iv = file.subarray(20, 32);
  const tag = file.subarray(32, 48);
  const decipher = crypto.createDecipheriv("aes-256-gcm", keyFor(password, salt), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(file.subarray(48)), decipher.final()]);
}

/** A password long enough to resist guessing if the file leaks. */
export function backupPassword(raw = process.env.BACKUP_PASSWORD): string | null {
  const v = raw?.trim() ?? "";
  return v.length >= 12 ? v : null;
}
