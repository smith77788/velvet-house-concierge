// Put profile photos back onto the upload volume from the encrypted photo
// archives (trump-curves-photos-ДАТА-NofM.vhp) the daily backup sends to the
// owners. Default mode is a read-only dry-run; --apply writes the files.
// Existing files are never overwritten. Keep the archive format in sync with
// src/server/photo-backup.ts and the encryption with src/server/backup-crypto.ts.
import { createHash, createDecipheriv, scryptSync } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { strFromU8, unzipSync } from "fflate";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const files = args.filter((arg) => !arg.startsWith("-"));
const unknown = args.filter(
  (arg) => arg.startsWith("-") && !["--apply", "--dry-run"].includes(arg),
);
const password = process.env.BACKUP_PASSWORD?.trim();
const dir = resolve(process.env.UPLOAD_DIR || ".data/uploads");
if (!files.length || !password || unknown.length || (apply && args.includes("--dry-run"))) {
  console.error(
    "Usage: BACKUP_PASSWORD=… UPLOAD_DIR=/data/uploads node scripts/restore-photos.mjs [--dry-run|--apply] <archive.vhp>…",
  );
  console.error("Default mode is read-only dry-run; --apply is required to write files.");
  process.exit(1);
}

const SAFE_NAME = /^[^\\/.][^\\/]*\.(?:jpe?g|png|webp|gif)$/i;
const sha256 = (data) => createHash("sha256").update(data).digest("hex");

function fail(message) {
  console.error(`Photo restore failed: ${message}`);
  process.exit(1);
}

function decrypt(buf) {
  if (buf.subarray(0, 4).toString() !== "VHB1" || buf.length < 48)
    throw new Error("not an encrypted archive");
  const key = scryptSync(password, buf.subarray(4, 20), 32, {
    N: 2 ** 15,
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024,
  });
  const decipher = createDecipheriv("aes-256-gcm", key, buf.subarray(20, 32));
  decipher.setAuthTag(buf.subarray(32, 48));
  return Buffer.concat([decipher.update(buf.subarray(48)), decipher.final()]);
}

/** Every archive is checked completely before anything is written. */
const plan = [];
for (const file of files) {
  let zip;
  try {
    zip = unzipSync(new Uint8Array(decrypt(readFileSync(file))));
  } catch {
    fail(`${basename(file)}: wrong BACKUP_PASSWORD or damaged archive`);
  }
  let manifest;
  try {
    manifest = JSON.parse(strFromU8(zip["manifest.json"]));
  } catch {
    fail(`${basename(file)}: no readable manifest`);
  }
  if (manifest?.format !== "trump-curves-photos" || manifest.version !== 1)
    fail(`${basename(file)}: not a supported photo archive`);
  for (const entry of manifest.files ?? []) {
    if (!SAFE_NAME.test(entry?.name ?? "")) fail(`${basename(file)}: unsafe file name`);
    const data = zip[`photos/${entry.name}`];
    if (!data || sha256(data) !== entry.sha256)
      fail(`${basename(file)}: ${entry.name} is missing or damaged`);
    plan.push({ archive: basename(file), createdAt: manifest.createdAt, name: entry.name, data });
  }
}

// The newest copy of a photo wins when several archives carry it.
plan.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
const seen = new Set();
const counts = { write: 0, same: 0, differs: 0 };
for (const item of plan) {
  if (seen.has(item.name)) continue;
  seen.add(item.name);
  const target = join(dir, item.name);
  if (existsSync(target)) {
    if (sha256(readFileSync(target)) === sha256(item.data)) counts.same++;
    else {
      counts.differs++;
      console.warn(`[photos] ${item.name}: a different file is already there — left as is`);
    }
    continue;
  }
  counts.write++;
  if (apply) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(target, item.data, { flag: "wx" });
  }
}
console.log(
  `[photos] mode=${apply ? "apply" : "dry-run"} dir=${dir} archives=${files.length} ` +
    `${apply ? "written" : "to write"}=${counts.write} already-present=${counts.same} conflicts=${counts.differs}`,
);
if (!apply) console.log("Dry-run complete. No files were written. Re-run with --apply.");
