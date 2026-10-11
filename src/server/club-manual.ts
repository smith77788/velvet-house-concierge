import { dbAvailable, getSettings, sql } from "./db";
import { ALL_CITIES, CLUB_PLANS, type AccessScope, type ClubPlan, type ClubPlanId } from "./club";
import { addEvent, upsertTelegramClient, type TgProfile } from "./crm";

// Paying for closed-catalogue access by bank transfer, through a manager:
// the manager bills the guest from the access request, the bot sends the
// guest the payment details and the amount, the guest sends a receipt back,
// and the manager confirms it (access opens) or rejects it (guest may resend).

export const REQUISITES_KEY = "club_requisites";

/** Rouble prices for paying by details. The owner changes them with /set. */
export const CLUB_RUB_KEYS = [
  "club_rub_month",
  "club_rub_year",
  "club_rub_city_month",
  "club_rub_city_year",
] as const;

const DEFAULT_RUB: Record<"all" | "city", Record<ClubPlanId, number>> = {
  all: { month: 3000, year: 24000 },
  city: { month: 1800, year: 14000 },
};

function rubKey(plan: ClubPlan, scope: AccessScope): string {
  return scope === ALL_CITIES ? `club_rub_${plan.id}` : `club_rub_city_${plan.id}`;
}

export function rubPrice(
  plan: ClubPlan,
  scope: AccessScope,
  settings: Record<string, string> = {},
): number {
  const raw = settings[rubKey(plan, scope)]?.replace(/\s/g, "");
  const n = raw ? Number(raw) : NaN;
  return Number.isInteger(n) && n > 0 && n <= 10_000_000
    ? n
    : DEFAULT_RUB[scope === ALL_CITIES ? "all" : "city"][plan.id];
}

export async function manualSettings(): Promise<{
  requisites: string;
  rub: Record<"all" | "city", Record<ClubPlanId, number>>;
}> {
  const s = dbAvailable() ? await getSettings().catch(() => ({})) : {};
  const settings = s as Record<string, string>;
  const row = (scope: AccessScope) =>
    Object.fromEntries(CLUB_PLANS.map((p) => [p.id, rubPrice(p, scope, settings)])) as Record<
      ClubPlanId,
      number
    >;
  return {
    requisites: (settings[REQUISITES_KEY] ?? "").trim(),
    rub: { all: row(ALL_CITIES), city: row("city") },
  };
}

export function formatRub(n: number): string {
  return `${n.toLocaleString("ru-RU").replace(/[\u00a0\u202f]/g, " ")} ₽`;
}

export type ManualStatus = "billed" | "submitted" | "confirmed" | "rejected" | "cancelled";

export type ManualPayment = {
  id: string;
  tg_user_id: number;
  tg_username: string | null;
  scope: string;
  plan: string;
  days: number;
  amount_rub: number;
  status: ManualStatus;
  receipt_file_id: string | null;
  receipt_kind: string | null;
  billed_by: string | null;
  decided_by: string | null;
  created_at: Date;
  armed_at: Date;
};

/** How long after a bill a photo or file from the guest counts as its receipt. */
export const RECEIPT_WINDOW_HOURS = 72;

let schemaReady: Promise<void> | null = null;

function ensureManualSchema(): Promise<void> {
  schemaReady ??= (async () => {
    const s = sql();
    await s`
      CREATE TABLE IF NOT EXISTS club_manual_payments (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tg_user_id BIGINT NOT NULL,
        tg_username TEXT,
        scope TEXT NOT NULL,
        plan TEXT NOT NULL,
        days INT NOT NULL,
        amount_rub INT NOT NULL,
        status TEXT NOT NULL DEFAULT 'billed',
        receipt_file_id TEXT,
        receipt_kind TEXT,
        billed_by TEXT,
        decided_by TEXT,
        decided_at TIMESTAMPTZ,
        armed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
    await s`CREATE INDEX IF NOT EXISTS idx_club_manual_user ON club_manual_payments(tg_user_id, status)`;
  })().catch((e) => {
    schemaReady = null;
    throw e;
  });
  return schemaReady;
}

/** The short code the guest puts in the transfer comment, e.g. RP-3F9A1C. */
export function paymentCode(id: string): string {
  return "RP-" + id.replace(/-/g, "").slice(0, 6).toUpperCase();
}

/** A new bill replaces the guest's earlier unpaid ones, so only one receipt slot is open. */
export async function createBill(input: {
  userId: number;
  username?: string | null;
  scope: AccessScope;
  plan: ClubPlan;
  amountRub: number;
  billedBy: string;
}): Promise<ManualPayment> {
  await ensureManualSchema();
  return await sql().begin(async (tx) => {
    await tx`
      UPDATE club_manual_payments SET status = 'cancelled', updated_at = now()
      WHERE tg_user_id = ${input.userId} AND status = 'billed'`;
    const [row] = await tx<ManualPayment[]>`
      INSERT INTO club_manual_payments ${tx({
        tg_user_id: input.userId,
        tg_username: input.username ?? null,
        scope: input.scope,
        plan: input.plan.id,
        days: input.plan.days,
        amount_rub: input.amountRub,
        billed_by: input.billedBy,
      })} RETURNING *`;
    return row;
  });
}

/** The bill a photo or file from this guest is a receipt for, if any is open. */
export async function openBillFor(userId: number): Promise<ManualPayment | null> {
  await ensureManualSchema();
  const [row] = await sql()<ManualPayment[]>`
    SELECT * FROM club_manual_payments
    WHERE tg_user_id = ${userId} AND status = 'billed'
      AND armed_at > now() - make_interval(hours => ${RECEIPT_WINDOW_HOURS})
    ORDER BY created_at DESC LIMIT 1`;
  return row ?? null;
}

export async function getManualPayment(id: string): Promise<ManualPayment | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  await ensureManualSchema();
  const [row] = await sql()<ManualPayment[]>`SELECT * FROM club_manual_payments WHERE id = ${id}`;
  return row ?? null;
}

/** Attach a receipt; returns false when the bill is no longer waiting for one. */
export async function submitReceipt(id: string, fileId: string, kind: string): Promise<boolean> {
  await ensureManualSchema();
  const rows = await sql()`
    UPDATE club_manual_payments
    SET status = 'submitted', receipt_file_id = ${fileId}, receipt_kind = ${kind}, updated_at = now()
    WHERE id = ${id} AND status = 'billed'
    RETURNING id`;
  return rows.length > 0;
}

/**
 * The manager's decision on a submitted receipt. Only one decision wins, even
 * if two managers press at once. Rejecting reopens the bill for a new receipt.
 */
export async function decideReceipt(
  id: string,
  ok: boolean,
  decidedBy: string,
): Promise<ManualPayment | null> {
  await ensureManualSchema();
  const [row] = ok
    ? await sql()<ManualPayment[]>`
        UPDATE club_manual_payments
        SET status = 'confirmed', decided_by = ${decidedBy}, decided_at = now(), updated_at = now()
        WHERE id = ${id} AND status = 'submitted' RETURNING *`
    : await sql()<ManualPayment[]>`
        UPDATE club_manual_payments
        SET status = 'billed', decided_by = ${decidedBy}, decided_at = now(),
            armed_at = now(), updated_at = now()
        WHERE id = ${id} AND status = 'submitted' RETURNING *`;
  return row ?? null;
}

export async function manualStats(): Promise<{
  confirmed: number;
  rub: number;
  waiting: number;
  billed: number;
}> {
  await ensureManualSchema();
  const [r] = await sql()<{ confirmed: number; rub: number; waiting: number; billed: number }[]>`
    SELECT
      COUNT(*) FILTER (WHERE status = 'confirmed')::int AS confirmed,
      COALESCE(SUM(amount_rub) FILTER (WHERE status = 'confirmed'), 0)::int AS rub,
      COUNT(*) FILTER (WHERE status = 'submitted')::int AS waiting,
      COUNT(*) FILTER (WHERE status = 'billed')::int AS billed
    FROM club_manual_payments`;
  return r;
}

/** Write a step into the guest's history in the client base. Best effort. */
export async function logClientHistory(
  user: TgProfile,
  kind: string,
  summary: string,
  actor: string | null = null,
): Promise<void> {
  if (!dbAvailable()) return;
  try {
    const clientId = await upsertTelegramClient(user, "закрытый каталог");
    await addEvent(clientId, kind, summary, actor);
  } catch (e) {
    console.error("[club] client history not written:", e);
  }
}
