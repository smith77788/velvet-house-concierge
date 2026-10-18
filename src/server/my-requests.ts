import { dbAvailable, getLeadById, sql, type DBLead, type LeadStatus } from "./db";
import { findClientIdByTg } from "./crm";
import {
  ensureReviewSchema,
  notifyModerators,
  saveRating,
  saveReviewText,
  signature,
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
  const lead: DBLead | null = await getLeadById(leadId);
  if (!lead) return { ok: false, reason: "missing" };
  const own =
    Number(lead.tg_user_id) === user.id ||
    (await (async () => {
      const clientId = await findClientIdByTg(user.id);
      if (!clientId) return false;
      const [row] = await sql()<{ id: string }[]>`
        SELECT id FROM leads WHERE id = ${leadId} AND client_id = ${clientId} LIMIT 1`;
      return !!row;
    })().catch(() => false));
  if (!own) return { ok: false, reason: "missing" };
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
    signature(user.first_name, user.last_name, lead.locale),
  );
  if (text.trim()) review = (await saveReviewText(review.id, text)) ?? review;
  // The bot does not invite to rate a request already rated here.
  await s`UPDATE leads SET review_requested_at = COALESCE(review_requested_at, now()) WHERE id = ${leadId}`;
  await notifyModerators(review);
  return { ok: true, review: { rating: review.rating, text: review.text, status: review.status } };
}
