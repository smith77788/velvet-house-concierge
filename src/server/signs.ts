import { createHmac } from "node:crypto";
import { dbAvailable, ensureSchema, sql } from "./db";

type Sharp = typeof import("sharp").default;
let sharpPromise: Promise<Sharp | null> | undefined;

/**
 * Sticker drawing is optional. Keep the native encoder out of the server's
 * startup path: a missing platform binary must disable /signs only, never
 * take down SSR, the bot or the rest of the Mini App.
 */
function loadSharp(): Promise<Sharp | null> {
  sharpPromise ??= import("sharp")
    .then((module) => module.default)
    .catch((error) => {
      console.error("[signs] sharp unavailable, sticker drawing disabled:", error);
      return null;
    });
  return sharpPromise;
}

// "Личный язык": every guest gets a sticker pack drawn for them alone, where
// each sticker is an action (repeat my last evening, I'm free tonight, this
// weekend, call me, stop, what's with my request). Sending one is the whole
// order: no words in the chat, and to anyone else the stickers are abstract
// patterns in a pack with a neutral title. After an evening that took place
// a "memory" sticker joins the pack; sending it asks for that evening again.
//
// A sticker is recognised by the pack it comes from (one pack per guest,
// stored here) and its emoji; memory stickers by their file_unique_id.

export const SIGN_ACTIONS = ["again", "tonight", "weekend", "call", "stop", "status"] as const;
export type SignAction = (typeof SIGN_ACTIONS)[number];

/** The emoji each sticker carries; Telegram reports it back with the sticker. */
export const SIGN_EMOJI: Record<SignAction, string> = {
  again: "🔁",
  tonight: "🌙",
  weekend: "📅",
  call: "📞",
  stop: "✋",
  status: "❓",
};
export const MEMORY_EMOJI = "✨";

/** Telegram may add or drop the emoji variation selector: compare without it. */
const bare = (e: string) => e.replace(/️/g, "");

export function actionOfEmoji(emoji: string | undefined): SignAction | null {
  if (!emoji) return null;
  const e = bare(emoji);
  return SIGN_ACTIONS.find((a) => bare(SIGN_EMOJI[a]) === e) ?? null;
}

/** Packs can't exceed this many stickers; memories stop before it. */
export const MAX_PACK = 120;

// ---- names: nothing in the pack points to the guest or to us ----

function seedOf(userId: number): Buffer {
  const key = process.env.SIGNS_SECRET || process.env.BOT_TOKEN || "trump-curves-signs";
  return createHmac("sha256", key).update(`signs:${userId}`).digest();
}

/**
 * Pack name: Telegram requires "<letters/digits/_>_by_<bot>", at most 64
 * characters. Derived from a keyed hash, so the link reveals no Telegram ID.
 */
export function packNameFor(userId: number, botUsername: string, version = 0): string {
  const code = seedOf(userId).toString("hex").slice(0, 12);
  const v = version ? `v${version}` : "";
  return `p${code}${v}_by_${botUsername}`.slice(0, 64);
}

/** A title that means nothing to anyone else: "Узоры 4271". */
export function packTitleFor(userId: number, lang: "ru" | "en" | "ar"): string {
  const n = 1000 + (seedOf(userId).readUInt16BE(0) % 9000);
  return `${{ ru: "Узоры", en: "Patterns", ar: "Patterns" }[lang]} ${n}`;
}

// ---- drawing ----

const PALETTES = [
  { a: "#1b1410", b: "#3a2a1c", ink: "#e8c27a" },
  { a: "#2a0f16", b: "#55202c", ink: "#f3dcc0" },
  { a: "#0f1a22", b: "#21384a", ink: "#d9b26a" },
  { a: "#161616", b: "#343434", ink: "#e6d3a3" },
  { a: "#1d1426", b: "#3d2a52", ink: "#f0c987" },
] as const;

function glyph(kind: SignAction | "memory", ink: string, n: number): string {
  const s = `stroke="${ink}" stroke-width="22" stroke-linecap="round" fill="none"`;
  switch (kind) {
    case "again":
      return `<path d="M176 196 A110 110 0 1 1 156 300" ${s}/><path d="M150 150 L176 196 L224 178" ${s}/>`;
    case "tonight":
      return `<path d="M300 150 A120 120 0 1 0 330 330 A96 96 0 1 1 300 150 Z" fill="${ink}"/><circle cx="356" cy="176" r="10" fill="${ink}"/>`;
    case "weekend":
      return `<rect x="166" y="176" width="180" height="170" rx="26" ${s}/><path d="M206 150 V196 M306 150 V196" ${s}/><circle cx="296" cy="296" r="18" fill="${ink}"/>`;
    case "call":
      return [0, 1, 2]
        .map((i) => {
          const r = 46 + i * 52;
          const o = (1 - i * 0.25).toFixed(2);
          return `<path d="M180 ${256 - r} A${r} ${r} 0 0 1 180 ${256 + r}" ${s} opacity="${o}"/>`;
        })
        .join("");
    case "stop":
      return `<rect x="176" y="176" width="160" height="160" rx="28" fill="${ink}"/>`;
    case "status":
      return `<circle cx="256" cy="256" r="96" ${s} stroke-dasharray="40 26"/><circle cx="256" cy="256" r="22" fill="${ink}"/>`;
    case "memory": {
      const rays = 5 + (n % 4);
      const pts: string[] = [];
      for (let i = 0; i < rays * 2; i++) {
        const r = i % 2 ? 54 : 120;
        const a = (Math.PI * i) / rays - Math.PI / 2 + (n % 7) * 0.1;
        pts.push(`${(256 + r * Math.cos(a)).toFixed(1)},${(256 + r * Math.sin(a)).toFixed(1)}`);
      }
      return `<polygon points="${pts.join(" ")}" fill="${ink}" opacity="0.92"/>`;
    }
  }
}

/** One sticker as SVG: a rounded tile in the guest's own colours with a glyph. */
export function signSvg(userId: number, kind: SignAction | "memory", n = 0): string {
  const seed = seedOf(userId);
  const p = PALETTES[seed[2] % PALETTES.length];
  const tilt = (seed[3] % 21) - 10;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${p.a}"/><stop offset="1" stop-color="${p.b}"/></linearGradient></defs>
<rect x="36" y="36" width="440" height="440" rx="110" fill="url(#g)" transform="rotate(${tilt} 256 256)"/>
<rect x="56" y="56" width="400" height="400" rx="96" fill="none" stroke="${p.ink}" stroke-opacity="0.25" stroke-width="4" transform="rotate(${tilt} 256 256)"/>
${glyph(kind, p.ink, n)}
</svg>`;
}

/** 512×512 PNG, as Telegram wants static stickers. */
export async function signPng(userId: number, kind: SignAction | "memory", n = 0): Promise<Buffer> {
  const sharp = await loadSharp();
  if (!sharp) throw new Error("sticker encoder unavailable");
  return sharp(Buffer.from(signSvg(userId, kind, n)))
    .png()
    .toBuffer();
}

// ---- storage ----

let _ready: Promise<void> | null = null;

export function ensureSignsSchema(): Promise<void> {
  _ready ??= (async () => {
    await ensureSchema();
    const s = sql();
    await s`
      CREATE TABLE IF NOT EXISTS guest_sign_packs (
        tg_user_id BIGINT PRIMARY KEY,
        set_name TEXT NOT NULL UNIQUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        last_used_at TIMESTAMPTZ,
        uses INT NOT NULL DEFAULT 0
      )`;
    await s`
      CREATE TABLE IF NOT EXISTS guest_sign_memories (
        file_unique_id TEXT PRIMARY KEY,
        tg_user_id BIGINT NOT NULL,
        lead_id UUID NOT NULL,
        profile_id UUID,
        profile_name TEXT,
        city TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (tg_user_id, lead_id)
      )`;
  })().catch((e) => {
    _ready = null;
    throw e;
  });
  return _ready;
}

export async function packOf(userId: number): Promise<string | null> {
  if (!dbAvailable()) return null;
  await ensureSignsSchema();
  const [r] = await sql()<{ set_name: string }[]>`
    SELECT set_name FROM guest_sign_packs WHERE tg_user_id = ${userId}`;
  return r?.set_name ?? null;
}

/** Whose pack a sticker set is (null: not one of ours). */
export async function ownerOfPack(setName: string): Promise<number | null> {
  if (!dbAvailable()) return null;
  await ensureSignsSchema();
  const [r] = await sql()<{ tg_user_id: string }[]>`
    SELECT tg_user_id FROM guest_sign_packs WHERE set_name = ${setName}`;
  return r ? Number(r.tg_user_id) : null;
}

export async function savePack(userId: number, setName: string): Promise<void> {
  await ensureSignsSchema();
  await sql()`
    INSERT INTO guest_sign_packs (tg_user_id, set_name) VALUES (${userId}, ${setName})
    ON CONFLICT (tg_user_id) DO UPDATE SET set_name = EXCLUDED.set_name, created_at = now()`;
}

export async function markPackUsed(userId: number): Promise<void> {
  await ensureSignsSchema();
  await sql()`
    UPDATE guest_sign_packs SET uses = uses + 1, last_used_at = now() WHERE tg_user_id = ${userId}`;
}

/** Erase the guest's pack record and memories (the pack itself is deleted in Telegram by the bot). */
export async function forgetPack(userId: number): Promise<string | null> {
  if (!dbAvailable()) return null;
  await ensureSignsSchema();
  const s = sql();
  const [r] = await s<{ set_name: string }[]>`
    DELETE FROM guest_sign_packs WHERE tg_user_id = ${userId} RETURNING set_name`;
  await s`DELETE FROM guest_sign_memories WHERE tg_user_id = ${userId}`;
  return r?.set_name ?? null;
}

export type LastLead = {
  id: string;
  profile_id: string | null;
  profile_name: string | null;
  city: string;
  date: string | null;
  status: string;
  outcome: string | null;
  locale: string | null;
};

/** The guest's latest request (what "as last time", "stop" and "status" act on). */
export async function lastLeadOf(userId: number): Promise<LastLead | null> {
  if (!dbAvailable()) return null;
  await ensureSignsSchema();
  const [r] = await sql()<LastLead[]>`
    SELECT id, profile_id, profile_name, city, date, status, outcome, locale
    FROM leads WHERE tg_user_id = ${userId}
    ORDER BY created_at DESC LIMIT 1`;
  return r ?? null;
}

/** The guest's city as far as we know it: their last request, else their card. */
export async function cityOf(userId: number): Promise<string | null> {
  if (!dbAvailable()) return null;
  await ensureSignsSchema();
  const s = sql();
  const [lead] = await s<{ city: string }[]>`
    SELECT city FROM leads WHERE tg_user_id = ${userId} AND city <> ''
    ORDER BY created_at DESC LIMIT 1`;
  if (lead?.city?.trim()) return lead.city.trim();
  // The CRM card, when the base has one (its table appears with the CRM).
  const [card] = await s<{ city: string | null }[]>`
    SELECT city FROM clients WHERE tg_user_id = ${userId} LIMIT 1`.catch(() => []);
  return card?.city?.trim() || null;
}

/** Evenings that took place and have no memory sticker yet, oldest first. */
export async function missingMemories(userId: number, limit = 5): Promise<LastLead[]> {
  if (!dbAvailable()) return [];
  await ensureSignsSchema();
  return sql()<LastLead[]>`
    SELECT l.id, l.profile_id, l.profile_name, l.city, l.date, l.status, l.outcome, l.locale
    FROM leads l
    WHERE l.tg_user_id = ${userId}
      AND l.status = 'closed' AND COALESCE(l.outcome, 'done') = 'done'
      AND l.profile_name IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM guest_sign_memories m WHERE m.tg_user_id = ${userId} AND m.lead_id = l.id)
    ORDER BY l.created_at
    LIMIT ${limit}`;
}

export async function saveMemory(
  userId: number,
  fileUniqueId: string,
  lead: Pick<LastLead, "id" | "profile_id" | "profile_name" | "city">,
): Promise<void> {
  await ensureSignsSchema();
  await sql()`
    INSERT INTO guest_sign_memories (file_unique_id, tg_user_id, lead_id, profile_id, profile_name, city)
    VALUES (${fileUniqueId}, ${userId}, ${lead.id}, ${lead.profile_id}, ${lead.profile_name}, ${lead.city ?? ""})
    ON CONFLICT DO NOTHING`;
}

export async function memoryOf(
  userId: number,
  fileUniqueId: string,
): Promise<{ profile_id: string | null; profile_name: string | null; city: string } | null> {
  if (!dbAvailable()) return null;
  await ensureSignsSchema();
  const [r] = await sql()<
    { profile_id: string | null; profile_name: string | null; city: string }[]
  >`
    SELECT profile_id, profile_name, city FROM guest_sign_memories
    WHERE tg_user_id = ${userId} AND file_unique_id = ${fileUniqueId}`;
  return r ?? null;
}

export async function memoryCount(userId: number): Promise<number> {
  if (!dbAvailable()) return 0;
  await ensureSignsSchema();
  const [r] = await sql()<{ n: number }[]>`
    SELECT count(*)::int AS n FROM guest_sign_memories WHERE tg_user_id = ${userId}`;
  return r?.n ?? 0;
}

export type SignStats = { packs: number; usedPacks: number; uses: number; memories: number };

export async function signStats(): Promise<SignStats> {
  await ensureSignsSchema();
  const [r] = await sql()<SignStats[]>`
    SELECT count(*)::int AS packs,
      count(last_used_at)::int AS "usedPacks",
      COALESCE(sum(uses), 0)::int AS uses,
      (SELECT count(*)::int FROM guest_sign_memories) AS memories
    FROM guest_sign_packs`;
  return r ?? { packs: 0, usedPacks: 0, uses: 0, memories: 0 };
}
