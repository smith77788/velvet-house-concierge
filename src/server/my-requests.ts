import {
  dbAvailable,
  getLeadById,
  setLeadLossReason,
  sql,
  updateLeadStatus,
  type DBLead,
  type LeadStatus,
} from "./db";
import { findClientIdByTg, recordLeadStatusEvent } from "./crm";
import { escapeHtml } from "./html";
import type { InlineKeyboardButton } from "grammy/types";
import { addDays, formatDay, isDayKey, todayKey } from "@/lib/calendar";
import {
  ensureReviewSchema,
  notifyModerators,
  saveRating,
  saveReviewText,
  ANONYMOUS_AUTHOR,
  type ReviewStatus,
} from "./reviews";

// The guest's side of their requests in "My profile": when each status was
// reached (the progress line) and their own review of a finished request,
// which can now be left right in the app, not only from the bot invitation.

export type RequestStep = { status: LeadStatus; at: string };
export type MyRequestReview = { rating: number; text: string; status: ReviewStatus };
export type MyRequestDetails = {
  /** First time each status was reached, oldest first. */
  steps: RequestStep[];
  review: MyRequestReview | null;
};

const STATUSES: LeadStatus[] = ["new", "in_progress", "closed"];

/** Keep the first time each known status was reached, in order of time. */
export function firstSteps(rows: { status: string; at: string | Date }[]): RequestStep[] {
  const seen = new Map<LeadStatus, string>();
  for (const r of rows) {
    if (!STATUSES.includes(r.status as LeadStatus) || seen.has(r.status as LeadStatus)) continue;
    seen.set(r.status as LeadStatus, new Date(r.at).toISOString());
  }
  return [...seen].map(([status, at]) => ({ status, at })).sort((a, b) => a.at.localeCompare(b.at));
}

/** Status history and the guest's review for each of their requests. Best effort. */
export async function myRequestDetails(
  leads: { id: string; status: LeadStatus; created_at: string }[],
): Promise<Record<string, MyRequestDetails>> {
  const out: Record<string, MyRequestDetails> = {};
  for (const l of leads)
    out[l.id] = {
      steps: [{ status: "new", at: new Date(l.created_at).toISOString() }],
      review: null,
    };
  if (!leads.length || !dbAvailable()) return out;
  const ids = leads.map((l) => l.id);
  const s = sql();
  try {
    const { ensureAnalyticsSchema } = await import("./analytics");
    await ensureAnalyticsSchema();
    const rows = await s<{ lead_id: string; status: string; at: string }[]>`
      SELECT lead_id, status, created_at AS at FROM lead_status_log
      WHERE lead_id IN ${s(ids)} ORDER BY created_at ASC, id ASC`;
    const byLead = new Map<string, { status: string; at: string }[]>();
    for (const r of rows) byLead.set(r.lead_id, [...(byLead.get(r.lead_id) ?? []), r]);
    for (const l of leads) {
      const steps = firstSteps([{ status: "new", at: l.created_at }, ...(byLead.get(l.id) ?? [])]);
      // A status set before the log existed still shows, without a time.
      if (!steps.some((step) => step.status === l.status)) steps.push({ status: l.status, at: "" });
      out[l.id].steps = steps;
    }
  } catch (e) {
    console.warn("[my-requests] status history unavailable:", (e as Error).message);
  }
  try {
    await ensureReviewSchema();
    const reviews = await s<
      { lead_id: string; rating: number; text: string; status: ReviewStatus }[]
    >`
      SELECT lead_id, rating, text, status FROM reviews WHERE lead_id IN ${s(ids)}`;
    for (const r of reviews)
      if (out[r.lead_id])
        out[r.lead_id].review = { rating: r.rating, text: r.text, status: r.status };
  } catch (e) {
    console.warn("[my-requests] reviews unavailable:", (e as Error).message);
  }
  return out;
}

/**
 * The guest's own request: sent from their Telegram account, or attached to
 * their client card (a request from the website they later signed in to).
 * Someone else's request reads as missing, so ids cannot be probed.
 */
async function ownLead(tgUserId: number, leadId: string): Promise<DBLead | null> {
  const lead: DBLead | null = await getLeadById(leadId);
  if (!lead) return null;
  if (Number(lead.tg_user_id) === tgUserId) return lead;
  const viaCard = await (async () => {
    const clientId = await findClientIdByTg(tgUserId);
    if (!clientId) return false;
    const [row] = await sql()<{ id: string }[]>`
      SELECT id FROM leads WHERE id = ${leadId} AND client_id = ${clientId} LIMIT 1`;
    return !!row;
  })().catch(() => false);
  return viaCard ? lead : null;
}

export type LeaveReviewResult =
  | { ok: true; review: MyRequestReview }
  | { ok: false; reason: "missing" | "not_closed" | "lost" | "exists" };

/**
 * A guest rates their own finished request from the app. Same rules as the bot
 * invitation: one review per request, published only after a manager approves.
 */
export async function leaveReview(
  user: { id: number; first_name?: string; last_name?: string },
  leadId: string,
  rating: number,
  text: string,
): Promise<LeaveReviewResult> {
  const lead = await ownLead(user.id, leadId);
  if (!lead) return { ok: false, reason: "missing" };
  if (lead.status !== "closed") return { ok: false, reason: "not_closed" };
  // A meeting that fell through has nothing to rate (the bot does not invite either).
  if (lead.outcome === "lost") return { ok: false, reason: "lost" };
  await ensureReviewSchema();
  const s = sql();
  const [existing] = await s<{ id: string }[]>`SELECT id FROM reviews WHERE lead_id = ${leadId}`;
  if (existing) return { ok: false, reason: "exists" };
  let review = await saveRating(
    lead,
    rating,
    // Anonymous on purpose: the guest's Telegram name is never stored.
    ANONYMOUS_AUTHOR,
  );
  if (text.trim()) review = (await saveReviewText(review.id, text)) ?? review;
  // The bot does not invite to rate a request already rated here.
  await s`UPDATE leads SET review_requested_at = COALESCE(review_requested_at, now()) WHERE id = ${leadId}`;
  await notifyModerators(review);
  return { ok: true, review: { rating: review.rating, text: review.text, status: review.status } };
}

// ---- the guest changes their own open request ----
//
// Plans change. Without a way to say so, a guest who no longer needs the
// meeting simply goes quiet: a manager keeps holding the model for that date
// and later marks the request "client vanished". A guest whose date moved
// writes a new request, and the managers get a duplicate. Both are now one
// tap in "My requests", and the managers hear about it at once.

/** How far ahead a guest may move a request. */
export const RESCHEDULE_MAX_DAYS = 365;
const OPEN: LeadStatus[] = ["new", "in_progress"];

export type ChangeRequestResult =
  /** `busy`: after a move, the model is marked busy or away on the new day. */
  | { ok: true; busy?: boolean }
  | { ok: false; reason: "missing" | "closed" | "bad_date" | "same_date" };

const guestLabel = (lead: DBLead) =>
  escapeHtml(lead.name || (lead.tg_username ? `@${lead.tg_username}` : "гость")) +
  (lead.tg_username && lead.name ? ` (@${escapeHtml(lead.tg_username)})` : "");

const dayLabel = (day: string | null) =>
  !day ? "без даты" : isDayKey(day) ? formatDay(day, "ru", true) : day;

/** Manager card for a request the guest cancelled. */
export function cancelledText(lead: DBLead, reason: string): string {
  return [
    "🚫 <b>Гость отменил заявку</b>",
    "",
    lead.profile_name ? `Анкета: <b>${escapeHtml(lead.profile_name)}</b>` : null,
    `Гость: ${guestLabel(lead)}`,
    `Город: ${escapeHtml(lead.city || "—")} · Дата: ${escapeHtml(dayLabel(lead.date))}`,
    reason ? `\nПричина: ${escapeHtml(reason)}` : null,
    "\nЗаявка закрыта как «не договорились · гость отменил сам». Если модель держала дату, её можно освободить.",
  ]
    .filter((x) => x !== null)
    .join("\n");
}

/** Manager card for a request the guest moved to another date. */
export function rescheduledText(lead: DBLead, from: string | null, to: string): string {
  return [
    "📅 <b>Гость перенёс заявку</b>",
    "",
    lead.profile_name ? `Анкета: <b>${escapeHtml(lead.profile_name)}</b>` : null,
    `Гость: ${guestLabel(lead)}`,
    `Город: ${escapeHtml(lead.city || "—")}`,
    `Дата: <s>${escapeHtml(dayLabel(from))}</s> → <b>${escapeHtml(dayLabel(to))}</b>`,
    lead.status === "in_progress"
      ? "\nЗаявка уже в работе: проверьте, свободна ли модель в новую дату."
      : null,
  ]
    .filter((x) => x !== null)
    .join("\n");
}

/** A day a guest may move their request to: today (agency time) up to a year ahead. */
export function validNewDate(day: string, now = new Date()): boolean {
  if (!isDayKey(day)) return false;
  const today = todayKey(now);
  return day >= today && day <= addDays(today, RESCHEDULE_MAX_DAYS);
}

async function tellManagers(
  lead: DBLead,
  text: string,
  extraRows: InlineKeyboardButton[][] = [],
): Promise<void> {
  const { clientChatUrl, leadKeyboard, notifyAdmins } = await import("./inquiry");
  const kb = leadKeyboard(lead.id, lead.status, clientChatUrl(lead));
  await notifyAdmins(text, { inline_keyboard: [...kb.inline_keyboard, ...extraRows] }).catch((e) =>
    console.error("[my-requests] managers not told:", e instanceof Error ? e.message : e),
  );
}

/**
 * The guest cancels their own open request. It is closed as "lost" with the
 * reason "cancelled", so no review invitation, loyalty point or "book again"
 * message follows, and the loss report shows it apart from real losses.
 */
export async function cancelMyRequest(
  user: { id: number },
  leadId: string,
  reason = "",
): Promise<ChangeRequestResult> {
  const lead = await ownLead(user.id, leadId);
  if (!lead) return { ok: false, reason: "missing" };
  if (!OPEN.includes(lead.status)) return { ok: false, reason: "closed" };
  // Conditional update: a manager closing it at the same moment wins once.
  if (!(await updateLeadStatus(leadId, "closed", "lost"))) return { ok: false, reason: "closed" };
  await setLeadLossReason(leadId, "cancelled");
  const { recordLeadStatus } = await import("./analytics");
  await recordLeadStatus(leadId, "closed", "гость").catch(() => {});
  await recordLeadStatusEvent(leadId, "closed", "гость (отменил сам)");
  // The model's agent drops its question to her (src/bot/model-agent.ts).
  const { kickAgent } = await import("./model-agent");
  kickAgent();
  await tellManagers(
    { ...lead, status: "closed" },
    cancelledText(lead, reason.trim().slice(0, 300)),
  );
  return { ok: true };
}

/**
 * The guest moves their own open request to another day. Reminders tied to
 * the old date are cleared, so the eve reminder comes for the new one.
 */
export async function rescheduleMyRequest(
  user: { id: number },
  leadId: string,
  day: string,
  now = new Date(),
): Promise<ChangeRequestResult> {
  if (!validNewDate(day, now)) return { ok: false, reason: "bad_date" };
  const lead = await ownLead(user.id, leadId);
  if (!lead) return { ok: false, reason: "missing" };
  if (!OPEN.includes(lead.status)) return { ok: false, reason: "closed" };
  if (lead.date === day) return { ok: false, reason: "same_date" };
  const s = sql();
  const rows = await s`
    UPDATE leads SET date = ${day}
    WHERE id = ${leadId} AND status IN ${s(OPEN)}
    RETURNING id`;
  if (!rows.length) return { ok: false, reason: "closed" };
  const { ensureReminderSchema } = await import("./reminders");
  await ensureReminderSchema()
    .then(
      () =>
        s`DELETE FROM lead_reminders WHERE lead_id = ${leadId} AND kind IN ('soon', 'eve', 'outcome', 'outcome2')`,
    )
    .catch(() => {});
  // Her agent asks again for the new day; her old answer was for the old one.
  const { kickAgent, markAgentAsksMoved } = await import("./model-agent");
  if (await markAgentAsksMoved(leadId).catch(() => 0)) kickAgent();
  // The guest's card in the client base keeps the change too.
  await (async () => {
    const [row] = await s<{ client_id: string | null }[]>`
      SELECT client_id FROM leads WHERE id = ${leadId}`;
    if (!row?.client_id) return;
    const { addEvent } = await import("./crm");
    await addEvent(
      row.client_id,
      "inquiry_status",
      `Заявка${lead.profile_name ? ` (${lead.profile_name})` : ""}: гость перенёс дату ${dayLabel(lead.date)} → ${dayLabel(day)}`,
      "гость",
    );
  })().catch(() => {});
  // Is she free on the new day? The managers see it (with free alternatives
  // and the one-tap offer) and the guest is told honestly.
  const { formatAlternatives, offerRow, requestedProfileState } = await import("./alternatives");
  const state = await requestedProfileState(lead.profile_id, day).catch(() => null);
  await tellManagers(
    lead,
    [rescheduledText(lead, lead.date, day), state ? formatAlternatives(state) : null]
      .filter(Boolean)
      .join("\n\n"),
    state?.alternatives.length && lead.tg_user_id ? [offerRow(leadId)] : [],
  );
  return state ? { ok: true, busy: true } : { ok: true };
}
