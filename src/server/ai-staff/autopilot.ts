import { dbAvailable, ensureSchema, sql } from "../db";
import type { RoleMode } from "./settings";
import { channelChatId } from "../channel";
import { ensureScheduledPostsSchema } from "../scheduled-posts";

// The content autopilot: before each publishing time of the day the AI employee
// writes a post, picks a picture and either schedules it (mode «auto», the
// owner can still cancel) or sends it to the owner for one-tap approval
// (mode «draft»). Times are Moscow time (UTC+3, no DST).

const MSK_OFFSET_MS = 3 * 3600_000;
/** The last moment a slot is prepared: 10 minutes before publishing. */
const PREPARE_END_MS = 10 * 60_000;
/** How early a slot is prepared: drafts need time for the owner to approve. */
const PREPARE_LEAD_MS: Record<"draft" | "auto", number> = {
  draft: 3 * 3600_000,
  auto: 60 * 60_000,
};

export type Slot = {
  /** "13:00" */
  time: string;
  /** Moscow date of the slot, "2026-11-24". */
  day: string;
  at: Date;
};

const mskDay = (d: Date) => new Date(d.getTime() + MSK_OFFSET_MS).toISOString().slice(0, 10);

/** The UTC moment of HH:MM Moscow time on a Moscow date. */
export function slotAt(day: string, time: string): Date {
  const [h, m] = time.split(":").map(Number);
  return new Date(Date.parse(`${day}T00:00:00Z`) + (h * 60 + m) * 60_000 - MSK_OFFSET_MS);
}

/**
 * The slot to prepare right now, if any: one whose window
 * [slot − lead, slot − 10 min] contains `now`. Today's and tomorrow's slots are
 * considered so an early-morning time is prepared the evening before.
 */
export function slotToPrepare(now: Date, times: string[], mode: RoleMode): Slot | null {
  if (mode !== "draft" && mode !== "auto") return null;
  const lead = PREPARE_LEAD_MS[mode];
  const today = mskDay(now);
  const tomorrow = mskDay(new Date(now.getTime() + 24 * 3600_000));
  for (const day of [today, tomorrow])
    for (const time of times) {
      const at = slotAt(day, time);
      const t = at.getTime() - now.getTime();
      if (t >= PREPARE_END_MS && t <= lead) return { time, day, at };
    }
  return null;
}

/** "13:00" → the settings key that marks the slot as taken for a day. */
export const slotClaimKey = (time: string) => `ai_staff_slot_${time.replace(":", "")}`;

/** Three total attempts, separated by 5 and 15 minutes, within the preparation window. */
export const MAX_PREPARATION_ATTEMPTS = 3;

export async function preparationRetryReady(slot: Slot, now = new Date()): Promise<boolean> {
  await ensureDrafts();
  const [r] = await sql()<{ retry_at: Date | null }[]>`
    SELECT retry_at FROM ai_post_preparation WHERE slot_at = ${slot.at.toISOString()}`;
  return !r || (r.retry_at !== null && new Date(r.retry_at).getTime() <= now.getTime());
}

/**
 * Only known failures BEFORE queueing a post may release the legacy slot claim.
 * Failure count and next attempt survive restarts. Terminal errors keep the
 * claim, as do uncertain queue writes, so they cannot duplicate a publication.
 */
export async function recordPreparationFailure(
  slot: Slot,
  retryable: boolean,
  now = new Date(),
): Promise<Date | null> {
  await ensureDrafts();
  return sql().begin(async (tx) => {
    const [r] = await tx<{ failures: number }[]>`
      INSERT INTO ai_post_preparation (slot_at, failures) VALUES (${slot.at.toISOString()}, 1)
      ON CONFLICT (slot_at) DO UPDATE SET failures = ai_post_preparation.failures + 1
      RETURNING failures`;
    const next = new Date(now.getTime() + (r.failures === 1 ? 5 : 15) * 60_000);
    const retry =
      retryable &&
      r.failures < MAX_PREPARATION_ATTEMPTS &&
      next.getTime() <= slot.at.getTime() - PREPARE_END_MS;
    await tx`UPDATE ai_post_preparation SET retry_at = ${retry ? next.toISOString() : null}
      WHERE slot_at = ${slot.at.toISOString()}`;
    if (retry)
      await tx`DELETE FROM settings WHERE key = ${slotClaimKey(slot.time)} AND value = ${slot.day}`;
    return retry ? next : null;
  });
}

// ── Recent rubrics and headlines, so the channel does not repeat itself ──

export const RECENT_KEY = "ai_staff_recent";
export type Recent = { rubrics: string[]; headlines: string[] };

export function parseRecent(raw: string | undefined): Recent {
  try {
    const v = JSON.parse(raw ?? "") as Partial<Recent>;
    const strs = (a: unknown) =>
      Array.isArray(a) ? a.filter((x): x is string => typeof x === "string") : [];
    return { rubrics: strs(v.rubrics).slice(0, 12), headlines: strs(v.headlines).slice(0, 10) };
  } catch {
    return { rubrics: [], headlines: [] };
  }
}

export function pushRecent(r: Recent, rubric: string, headline: string): Recent {
  return {
    rubrics: [rubric, ...r.rubrics.filter((x) => x !== rubric)].slice(0, 12),
    headlines: [headline, ...r.headlines].filter(Boolean).slice(0, 10),
  };
}

// ── Drafts waiting for the owner's tap ──

export type AiDraft = {
  id: number;
  slotAt: Date;
  rubric: string;
  photoFileId: string;
  caption: string;
  buttons: { text: string; url: string }[][];
  headline: string;
  status: "pending" | "scheduled" | "skipped";
};

let _ready: Promise<void> | null = null;
function ensureDrafts(): Promise<void> {
  _ready ??= (async () => {
    await ensureSchema();
    await sql()`
      CREATE TABLE IF NOT EXISTS ai_post_drafts (
        id BIGSERIAL PRIMARY KEY,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        slot_at TIMESTAMPTZ NOT NULL,
        rubric TEXT NOT NULL,
        photo_file_id TEXT NOT NULL,
        caption TEXT NOT NULL,
        buttons JSONB NOT NULL DEFAULT '[]'::jsonb,
        headline TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'pending'
      )`;
    await sql()`CREATE TABLE IF NOT EXISTS ai_post_preparation (
      slot_at TIMESTAMPTZ PRIMARY KEY,
      failures INTEGER NOT NULL DEFAULT 0,
      retry_at TIMESTAMPTZ
    )`;
  })().catch((e) => {
    _ready = null;
    throw e;
  });
  return _ready;
}

type Row = {
  id: string | number;
  slot_at: string | Date;
  rubric: string;
  photo_file_id: string;
  caption: string;
  buttons: AiDraft["buttons"];
  headline: string;
  status: AiDraft["status"];
};

const toDraft = (r: Row): AiDraft => ({
  id: Number(r.id),
  slotAt: new Date(r.slot_at),
  rubric: r.rubric,
  photoFileId: r.photo_file_id,
  caption: r.caption,
  buttons: Array.isArray(r.buttons) ? r.buttons : [],
  headline: r.headline,
  status: r.status,
});

export async function saveDraft(d: Omit<AiDraft, "id" | "status">): Promise<number> {
  await ensureDrafts();
  const s = sql();
  const [row] = await s<{ id: string | number }[]>`
    INSERT INTO ai_post_drafts (slot_at, rubric, photo_file_id, caption, buttons, headline)
    VALUES (${d.slotAt.toISOString()}, ${d.rubric}, ${d.photoFileId}, ${d.caption.slice(0, 1024)},
      ${s.json(d.buttons as never)}::jsonb, ${d.headline.slice(0, 200)})
    RETURNING id`;
  return Number(row!.id);
}

export async function getDraft(id: number): Promise<AiDraft | null> {
  if (!dbAvailable() || !Number.isFinite(id)) return null;
  await ensureDrafts();
  const [row] = await sql()<Row[]>`SELECT * FROM ai_post_drafts WHERE id = ${id}`;
  return row ? toDraft(row) : null;
}

export async function updateDraftCaption(id: number, caption: string, headline: string) {
  await ensureDrafts();
  await sql()`
    UPDATE ai_post_drafts SET caption = ${caption.slice(0, 1024)}, headline = ${headline.slice(0, 200)}
    WHERE id = ${id} AND status = 'pending'`;
}

/** Move a pending draft to a final status; true only for the first caller. */
export async function closeDraft(id: number, status: "scheduled" | "skipped"): Promise<boolean> {
  await ensureDrafts();
  const done = await sql()`
    UPDATE ai_post_drafts SET status = ${status}
    WHERE id = ${id} AND status = 'pending' RETURNING id`;
  return done.length > 0;
}

/** Approve and enqueue together: failed inserts leave the draft pending. */
export async function scheduleApprovedDraft(
  id: number,
  adminId: number,
  channel: string,
  label: string,
): Promise<{ id: number; publishAt: Date } | null> {
  const destination = channelChatId(channel);
  if (!destination) throw new Error("Канал не задан.");
  await ensureDrafts();
  await ensureScheduledPostsSchema();
  // A single statement is atomic and locks the pending draft. Competing taps
  // (including taps from another admin) cannot create another queued post.
  const [row] = await sql()<{ id: string; publish_at: Date }[]>`
    WITH approved AS (
      UPDATE ai_post_drafts SET status = 'scheduled'
      WHERE id = ${id} AND status = 'pending'
      RETURNING *
    )
    INSERT INTO scheduled_posts
      (admin_tg_id, channel, photo_file_id, caption, buttons, label, publish_at)
    SELECT ${adminId}, ${destination.toLowerCase()}, photo_file_id, caption, buttons,
      ${label.slice(0, 80)}, GREATEST(slot_at, now() + interval '1 minute')
    FROM approved RETURNING id, publish_at`;
  return row ? { id: Number(row.id), publishAt: new Date(row.publish_at) } : null;
}

export async function pruneDrafts(days = 30): Promise<void> {
  if (!dbAvailable()) return;
  await ensureDrafts();
  await sql()`DELETE FROM ai_post_drafts WHERE created_at < now() - make_interval(days => ${days})`;
  await sql()`DELETE FROM ai_post_preparation WHERE slot_at < now() - make_interval(days => ${days})`;
}
