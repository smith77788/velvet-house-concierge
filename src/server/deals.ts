import { dbAvailable, sql } from "./db";
import { addEvent, ensureCrmSchema } from "./crm";
import { ensurePresenceSchema } from "./app-presence";
import { ensureVaultSchema } from "./business-vault";

// Deal funnel: one deal per client, moving through STAGES (idea from
// Infragram's CRM, rebuilt on our own client base).
//
// A manager sets the stage and amount by hand; the bot also moves deals
// forward on its own from what already happens in the CRM, so the board is
// right without anyone filling it in:
//   interest — opened the app or looked at profiles;
//   contact  — a manager wrote to them (bot chat or personal chat);
//   offer    — a personal selection of profiles was sent;
//   talks    — a request was filed (and a new request reopens a closed deal);
//   won/lost — the request was closed as done / lost.
// Automatic moves only go forward and never undo a manager's choice; every
// change, by hand or automatic, is written to the stage history.

import { STAGES, STAGE_LABEL, type Stage } from "@/lib/deal-stages";

export { CURRENCIES, STAGES, STAGE_LABEL, type Stage } from "@/lib/deal-stages";

const RANK: Record<Stage, number> = {
  interest: 1,
  contact: 2,
  offer: 3,
  talks: 4,
  won: 5,
  lost: 5,
};

export function isStage(v: string): v is Stage {
  return (STAGES as readonly string[]).includes(v);
}

let _ready: Promise<void> | null = null;

export function ensureDealsSchema(): Promise<void> {
  _ready ??= (async () => {
    await ensureCrmSchema();
    const s = sql();
    await s`
      CREATE TABLE IF NOT EXISTS client_deals (
        client_id UUID PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
        stage TEXT NOT NULL DEFAULT 'interest',
        amount NUMERIC(14,2),
        currency TEXT NOT NULL DEFAULT 'USD',
        manual_at TIMESTAMPTZ,
        stage_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;
    await s`
      CREATE TABLE IF NOT EXISTS deal_stage_history (
        id BIGSERIAL PRIMARY KEY,
        client_id UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
        from_stage TEXT,
        to_stage TEXT NOT NULL,
        actor TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;
    await s`CREATE INDEX IF NOT EXISTS idx_deal_history_client
      ON deal_stage_history(client_id, created_at DESC)`;
    await s`CREATE INDEX IF NOT EXISTS idx_client_deals_stage ON client_deals(stage, stage_at DESC)`;
  })().catch((e) => {
    _ready = null;
    throw e;
  });
  return _ready;
}

export type Deal = {
  clientId: string;
  stage: Stage;
  amount: number | null;
  currency: string;
  stageAt: string;
  manual: boolean;
};

export type DealHistory = { from: Stage | null; to: Stage; actor: string; at: string };

async function moveTo(
  clientId: string,
  to: Stage,
  actor: string,
  manual: boolean,
): Promise<boolean> {
  const s = sql();
  const [prev] = await s<
    { stage: Stage }[]
  >`SELECT stage FROM client_deals WHERE client_id = ${clientId}`;
  if (prev?.stage === to) return false;
  await s`
    INSERT INTO client_deals (client_id, stage, manual_at, stage_at)
    VALUES (${clientId}, ${to}, CASE WHEN ${manual} THEN now() END, now())
    ON CONFLICT (client_id) DO UPDATE SET stage = EXCLUDED.stage, stage_at = now(),
      manual_at = COALESCE(EXCLUDED.manual_at, client_deals.manual_at), updated_at = now()`;
  await s`INSERT INTO deal_stage_history (client_id, from_stage, to_stage, actor)
    VALUES (${clientId}, ${prev?.stage ?? null}, ${to}, ${actor})`;
  await addEvent(
    clientId,
    "deal_stage",
    `Воронка: ${prev ? `${STAGE_LABEL[prev.stage]} → ` : ""}${STAGE_LABEL[to]}`,
    manual ? actor : null,
  );
  return true;
}

/** A manager's change: stage and/or amount. */
export async function updateDeal(
  clientId: string,
  patch: { stage?: Stage; amount?: number | null; currency?: string },
  actor: string,
): Promise<void> {
  if (!dbAvailable()) return;
  await ensureDealsSchema();
  const s = sql();
  if (patch.stage) await moveTo(clientId, patch.stage, actor, true);
  if (patch.amount !== undefined || patch.currency) {
    await s`
      INSERT INTO client_deals (client_id, amount, currency)
      VALUES (${clientId}, ${patch.amount ?? null}, ${patch.currency ?? "USD"})
      ON CONFLICT (client_id) DO UPDATE SET
        amount = CASE WHEN ${patch.amount !== undefined} THEN EXCLUDED.amount ELSE client_deals.amount END,
        currency = COALESCE(${patch.currency ?? null}, client_deals.currency),
        updated_at = now()`;
  }
}

export async function dealOf(
  clientId: string,
): Promise<{ deal: Deal | null; history: DealHistory[] }> {
  if (!dbAvailable()) return { deal: null, history: [] };
  await ensureDealsSchema();
  const s = sql();
  const [d] = await s<
    {
      stage: Stage;
      amount: string | null;
      currency: string;
      stage_at: Date;
      manual_at: Date | null;
    }[]
  >`SELECT stage, amount, currency, stage_at, manual_at FROM client_deals WHERE client_id = ${clientId}`;
  const h = await s<
    { from_stage: Stage | null; to_stage: Stage; actor: string; created_at: Date }[]
  >`
    SELECT from_stage, to_stage, actor, created_at FROM deal_stage_history
    WHERE client_id = ${clientId} ORDER BY created_at DESC, id DESC LIMIT 30`;
  return {
    deal: d
      ? {
          clientId,
          stage: d.stage,
          amount: d.amount === null ? null : Number(d.amount),
          currency: d.currency,
          stageAt: new Date(d.stage_at).toISOString(),
          manual: !!d.manual_at,
        }
      : null,
    history: h.map((r) => ({
      from: r.from_stage,
      to: r.to_stage,
      actor: r.actor,
      at: new Date(r.created_at).toISOString(),
    })),
  };
}

/** What the CRM's own records say about a client, as a stage (or null). */
export function signalStage(x: {
  openLeads: number;
  lastLeadAt: Date | null;
  lastClosedOutcome: string | null;
  selections: number;
  managerWrote: boolean;
  looked: boolean;
}): Stage | null {
  if (x.openLeads > 0) return "talks";
  if (x.lastClosedOutcome === "done") return "won";
  if (x.lastClosedOutcome === "lost") return "lost";
  if (x.selections > 0) return "offer";
  if (x.managerWrote) return "contact";
  if (x.looked) return "interest";
  return null;
}

/**
 * The automatic move for one deal, or null to leave it. Forward only; a
 * closed deal reopens only for a request filed after it closed; "lost" only
 * replaces "talks" (a lost request does not erase an earlier sale). A stage a
 * manager set by hand changes only on a request filed or closed after it.
 */
export function autoMove(
  current: { stage: Stage; stageAt: Date; manual: boolean } | null,
  signal: Stage | null,
  leads: { lastLeadAt: Date | null; lastClosedAt: Date | null },
): Stage | null {
  if (!signal) return null;
  if (!current) return signal;
  if (current.stage === signal) return null;
  const newLead = !!leads.lastLeadAt && leads.lastLeadAt > current.stageAt;
  const newClose = !!leads.lastClosedAt && leads.lastClosedAt > current.stageAt;
  if (current.manual)
    return (signal === "talks" && newLead) || ((signal === "won" || signal === "lost") && newClose)
      ? signal
      : null;
  const closed = current.stage === "won" || current.stage === "lost";
  if (closed) return signal === "talks" && newLead ? "talks" : null;
  if (signal === "lost") return current.stage === "talks" ? "lost" : null;
  return RANK[signal] > RANK[current.stage] ? signal : null;
}

/** One sweep of automatic moves over recently active clients. */
export async function advanceDeals(limit = 500): Promise<number> {
  if (!dbAvailable()) return 0;
  await ensureDealsSchema();
  await ensurePresenceSchema();
  await ensureVaultSchema();
  const s = sql();
  const rows = await s<
    {
      id: string;
      stage: Stage | null;
      stage_at: Date | null;
      manual: boolean;
      open_leads: number;
      last_closed_at: Date | null;
      last_lead_at: Date | null;
      last_outcome: string | null;
      selections: number;
      wrote: boolean;
      looked: boolean;
    }[]
  >`
    SELECT c.id, d.stage, d.stage_at, COALESCE(d.manual_at >= d.stage_at, false) AS manual,
      (SELECT MAX(COALESCE(l.closed_at, l.created_at)) FROM leads l
        WHERE (l.client_id = c.id OR l.tg_user_id = c.tg_user_id) AND l.status = 'closed') AS last_closed_at,
      (SELECT COUNT(*)::int FROM leads l WHERE (l.client_id = c.id OR l.tg_user_id = c.tg_user_id)
        AND l.status <> 'closed') AS open_leads,
      (SELECT MAX(l.created_at) FROM leads l WHERE l.client_id = c.id OR l.tg_user_id = c.tg_user_id) AS last_lead_at,
      (SELECT l.outcome FROM leads l WHERE (l.client_id = c.id OR l.tg_user_id = c.tg_user_id)
        AND l.status = 'closed' ORDER BY COALESCE(l.closed_at, l.created_at) DESC LIMIT 1) AS last_outcome,
      (SELECT COUNT(*)::int FROM client_selections x WHERE x.client_id = c.id) AS selections,
      (EXISTS (SELECT 1 FROM client_messages m WHERE m.client_id = c.id AND m.direction = 'out')
        OR EXISTS (SELECT 1 FROM business_messages b WHERE b.client_id = c.id AND b.direction = 'out')) AS wrote,
      (EXISTS (SELECT 1 FROM client_events e WHERE e.client_id = c.id
          AND e.kind IN ('app_open', 'profile_view'))
        OR EXISTS (SELECT 1 FROM app_sessions a WHERE a.client_id = c.id)) AS looked
    FROM clients c
    LEFT JOIN client_deals d ON d.client_id = c.id
    WHERE c.status <> 'blocked'
      AND (c.last_seen_at > now() - interval '90 days' OR c.updated_at > now() - interval '90 days'
        OR d.updated_at > now() - interval '90 days')
    ORDER BY c.last_seen_at DESC
    LIMIT ${limit}`;
  let moved = 0;
  for (const r of rows) {
    const signal = signalStage({
      openLeads: r.open_leads,
      lastLeadAt: r.last_lead_at,
      lastClosedOutcome: r.last_outcome,
      selections: r.selections,
      managerWrote: r.wrote,
      looked: r.looked,
    });
    const to = autoMove(
      r.stage && r.stage_at
        ? { stage: r.stage, stageAt: new Date(r.stage_at), manual: r.manual }
        : null,
      signal,
      {
        lastLeadAt: r.last_lead_at ? new Date(r.last_lead_at) : null,
        lastClosedAt: r.last_closed_at ? new Date(r.last_closed_at) : null,
      },
    );
    if (to && (await moveTo(r.id, to, "авто", false))) moved++;
  }
  return moved;
}

export type BoardCard = {
  clientId: string;
  name: string;
  username: string | null;
  stage: Stage;
  amount: number | null;
  currency: string;
  stageAt: string;
  lastSeenAt: string;
  managerId: number | null;
};

/** The board: open deals, plus deals closed within `closedDays`. */
export async function dealBoard(closedDays = 30, perStage = 100): Promise<BoardCard[]> {
  if (!dbAvailable()) return [];
  await ensureDealsSchema();
  const rows = await sql()<
    {
      client_id: string;
      display_name: string;
      tg_username: string | null;
      stage: Stage;
      amount: string | null;
      currency: string;
      stage_at: Date;
      last_seen_at: Date;
      manager_id: number | null;
    }[]
  >`
    SELECT * FROM (
      SELECT d.client_id, c.display_name, c.tg_username, d.stage, d.amount, d.currency,
        d.stage_at, c.last_seen_at, c.manager_id,
        ROW_NUMBER() OVER (PARTITION BY d.stage ORDER BY d.stage_at DESC) AS n
      FROM client_deals d JOIN clients c ON c.id = d.client_id
      WHERE c.status <> 'blocked'
        AND (d.stage NOT IN ('won', 'lost') OR d.stage_at > now() - make_interval(days => ${closedDays}))
    ) t WHERE n <= ${perStage}`;
  return rows.map((r) => ({
    clientId: r.client_id,
    name: r.display_name,
    username: r.tg_username,
    stage: r.stage,
    amount: r.amount === null ? null : Number(r.amount),
    currency: r.currency,
    stageAt: new Date(r.stage_at).toISOString(),
    lastSeenAt: new Date(r.last_seen_at).toISOString(),
    managerId: r.manager_id ? Number(r.manager_id) : null,
  }));
}
