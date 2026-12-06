import { randomUUID } from "node:crypto";
import { adminIdsWith } from "./telegram-auth";
import { addEvent, ensureCrmSchema } from "./crm";
import { dbAvailable, sql } from "./db";
import { leadKeyboard, notifyAdminsQueued } from "./inquiry";
import type { InlineKeyboardMarkup } from "grammy/types";
import { loadCrmSettings } from "./crm-plus";
import { withDistributedJobLock } from "./distributed-job-lock";
import { noteJob } from "./job-health";
import { clientBlockedAt } from "./guest-reach";
import { ensureBotReachability, primaryBotId } from "./bot-reachability";

/**
 * Durable CRM automation worker.
 *
 * This is deliberately separate from the Telegram update/relay middleware:
 * an unavailable Bot API only delays a queue job, never an incoming update or
 * the guest's progress response. Jobs are at-least-once and deduplicated by
 * their business key; a dead job remains inspectable for recovery.
 */

export const CRM_AUTOMATION_KINDS = ["sla", "escalation"] as const;
type AutomationKind = (typeof CRM_AUTOMATION_KINDS)[number];
type JobStatus = "queued" | "processing" | "retry" | "done" | "dead";

type AutomationJob = {
  id: string;
  kind: AutomationKind;
  dedupe_key: string;
  client_id: string | null;
  message_id: string | null;
  payload: SlaPayload;
  status: JobStatus;
  attempts: number;
};

type SlaPayload = {
  botId?: number | null;
  clientId: string;
  messageId: string;
  /** Latest open lead for this client, when the conversation came from a lead. */
  leadId?: string | null;
  leadStatus?: "new" | "in_progress" | "closed" | null;
  displayName: string;
  text: string;
  managerId: number | null;
  waitingSince: string;
  minutes: number;
};

type SlaRow = SlaPayload & {
  alertedAt: string | null;
  createdAt: string;
  readAt: string | null;
};

const WORKER_TICK_MS = 30_000;
const CLAIM_LIMIT = 8;
const CLAIM_LEASE_MS = 5 * 60_000;
const MAX_ATTEMPTS = 6;
const MAX_RECOVERY_DELAY_MS = 30 * 60_000;
const WORKER_ID = `crm-${process.pid}-${randomUUID().slice(0, 8)}`;

let schemaReady: Promise<void> | null = null;
let timer: ReturnType<typeof setInterval> | undefined;
let firstTick: ReturnType<typeof setTimeout> | undefined;
let activePass: Promise<void> | null = null;
let stopping = false;

export function ensureCrmAutomationSchema(): Promise<void> {
  if (!dbAvailable()) return Promise.resolve();
  schemaReady ??= (async () => {
    await ensureCrmSchema();
    await ensureBotReachability();
    const s = sql();
    await s`
      CREATE TABLE IF NOT EXISTS crm_automation_jobs (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        kind TEXT NOT NULL CHECK (kind IN ('sla', 'escalation')),
        dedupe_key TEXT NOT NULL UNIQUE,
        client_id UUID REFERENCES clients(id) ON DELETE CASCADE,
        message_id BIGINT,
        payload JSONB NOT NULL DEFAULT '{}'::jsonb,
        status TEXT NOT NULL DEFAULT 'queued'
          CHECK (status IN ('queued', 'processing', 'retry', 'done', 'dead')),
        attempts INT NOT NULL DEFAULT 0 CHECK (attempts >= 0),
        available_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        locked_at TIMESTAMPTZ,
        locked_by TEXT,
        last_error TEXT,
        completed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;
    await s`
      CREATE INDEX IF NOT EXISTS idx_crm_automation_ready
      ON crm_automation_jobs (available_at, created_at)
      WHERE status IN ('queued', 'retry')
    `;
    await s`
      CREATE INDEX IF NOT EXISTS idx_crm_automation_recovery
      ON crm_automation_jobs (status, locked_at)
      WHERE status = 'processing'
    `;
  })().catch((error) => {
    schemaReady = null;
    throw error;
  });
  return schemaReady;
}

export function recoveryDelayMs(attempt: number): number {
  const n = Math.max(0, Math.min(8, attempt - 1));
  return Math.min(MAX_RECOVERY_DELAY_MS, 10_000 * 2 ** n);
}

export function chooseLeastLoadedManager(
  managerIds: number[],
  loads: ReadonlyMap<number, number>,
): number | null {
  return (
    [...new Set(managerIds)].sort(
      (a, b) => (loads.get(a) ?? 0) - (loads.get(b) ?? 0) || a - b,
    )[0] ?? null
  );
}

export function automationDedupeKey(kind: AutomationKind, messageId: string): string {
  return `crm:${kind}:${messageId}`;
}

export function formatSlaAlert(row: SlaPayload, escalation: boolean): string {
  const owner = row.managerId
    ? `Ответственный Telegram ID: <code>${row.managerId}</code>`
    : "Без ответственного";
  const prefix = escalation ? "🚨 <b>Эскалация SLA</b>" : "⏱ <b>SLA: нужен ответ</b>";
  return [
    prefix,
    `<b>${escapeHtml(row.displayName || "клиент")}</b> ждёт ответа уже ${row.minutes} мин.`,
    owner,
    row.text ? `<i>${escapeHtml(row.text.slice(0, 300))}</i>` : null,
    escalation
      ? "Нужен приоритетный перехват заявки менеджером."
      : "Проверьте inbox и ответьте клиенту.",
  ]
    .filter((line): line is string => Boolean(line))
    .join("\n");
}

/**
 * Every SLA alert must leave the manager with an actionable next step. Some
 * client conversations do not have a lead (for example, a free-text chat),
 * so those alerts intentionally get inbox actions instead of a misleading
 * lead status button.
 */
export function slaReplyMarkup(
  row: Pick<SlaPayload, "clientId" | "leadId" | "leadStatus">,
): InlineKeyboardMarkup {
  if (row.leadId) return leadKeyboard(row.leadId, row.leadStatus ?? "new");
  return {
    inline_keyboard: [
      [{ text: "📥 Открыть диалог", callback_data: `inbox:show:${row.clientId}` }],
      [{ text: "✓ Прочитано", callback_data: `inbox:read:${row.clientId}` }],
    ],
  };
}

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char,
  );
}

async function enqueueJob(kind: AutomationKind, row: SlaPayload): Promise<boolean> {
  const key = automationDedupeKey(kind, row.messageId);
  const [inserted] = await sql()<{ id: string }[]>`
    INSERT INTO crm_automation_jobs
      (kind, dedupe_key, client_id, message_id, payload, available_at)
    VALUES (
      ${kind}, ${key}, ${row.clientId}::uuid, ${row.messageId}::bigint,
      ${sql().json(row as never)}, now()
    )
    ON CONFLICT (dedupe_key) DO NOTHING
    RETURNING id`;
  return Boolean(inserted);
}

async function staleAndUnreadSlaRows(minutes: number, escalationAfter: number): Promise<SlaRow[]> {
  return await sql()<SlaRow[]>`
    WITH latest AS (
      SELECT DISTINCT ON (m.client_id)
        m.id::text AS "messageId", m.client_id AS "clientId", m.text, m.bot_id AS "botId",
        m.created_at AS "createdAt", m.alerted_at AS "alertedAt",
        m.read_at AS "readAt",
        c.display_name AS "displayName", c.manager_id AS "managerId", c.tg_user_id AS "guestId",
        (
          SELECT l.id::text
          FROM leads l
          WHERE l.client_id = c.id AND l.status <> 'closed'
          ORDER BY l.created_at DESC
          LIMIT 1
        ) AS "leadId",
        (
          SELECT l.status
          FROM leads l
          WHERE l.client_id = c.id AND l.status <> 'closed'
          ORDER BY l.created_at DESC
          LIMIT 1
        ) AS "leadStatus"
      FROM client_messages m
      JOIN clients c ON c.id = m.client_id
      -- A guest who blocked the bot cannot get the answer: no SLA alarm.
      WHERE m.direction = 'in'
      ORDER BY m.client_id, m.created_at DESC
    )
    SELECT "clientId", "messageId", "displayName", text, "botId",
      "managerId", "createdAt" AS "waitingSince", "alertedAt", "createdAt", "readAt",
      GREATEST(1, FLOOR(EXTRACT(EPOCH FROM (now() - "createdAt")) / 60)::int) AS minutes
    FROM latest
    WHERE "createdAt" <= now() - make_interval(mins => ${minutes}::int)
      AND "createdAt" > now() - interval '7 days'
      AND "readAt" IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM bot_chat_reachability br WHERE br.tg_user_id = "guestId"
          AND br.bot_id = COALESCE("botId", ${primaryBotId()}) AND br.state = 'blocked')
      AND (
        "alertedAt" IS NULL
        OR "createdAt" <= now() - make_interval(mins => ${escalationAfter}::int)
      )
  `;
}

async function reconcileManagerAssignments(limit = 50): Promise<number> {
  const managers = adminIdsWith("leads");
  if (!managers.length) return 0;
  const s = sql();
  const counts = await s<{ manager_id: number; load: number }[]>`
    SELECT manager_id, COUNT(*)::int AS load FROM clients
    WHERE manager_id IN ${s(managers)} AND status <> 'blocked'
    GROUP BY manager_id`;
  const loads = new Map(counts.map((row) => [Number(row.manager_id), row.load]));
  const unassigned = await s<{ id: string }[]>`
    SELECT id FROM clients
    WHERE manager_id IS NULL AND status <> 'blocked'
    ORDER BY last_seen_at DESC NULLS LAST, created_at ASC
    LIMIT ${limit}`;
  let assigned = 0;
  for (const client of unassigned) {
    const managerId = chooseLeastLoadedManager(managers, loads);
    if (!managerId) break;
    const [updated] = await s<{ id: string }[]>`
      UPDATE clients SET manager_id = ${managerId}, updated_at = now()
      WHERE id = ${client.id} AND manager_id IS NULL
      RETURNING id`;
    if (!updated) continue;
    loads.set(managerId, (loads.get(managerId) ?? 0) + 1);
    assigned++;
    await addEvent(
      client.id,
      "assignment",
      `Ответственный назначен: ${managerId}`,
      "CRM automation",
    );
  }
  return assigned;
}

async function scanSla(): Promise<number> {
  const settings = await loadCrmSettings();
  if (settings.slaMinutes <= 0) return 0;
  const escalationAfter = Math.max(settings.slaMinutes * 2, 60);
  const rows = await staleAndUnreadSlaRows(settings.slaMinutes, escalationAfter);
  let queued = 0;
  for (const row of rows) {
    const escalation = row.minutes >= escalationAfter;
    if (await enqueueJob(escalation ? "escalation" : "sla", { ...row, minutes: row.minutes }))
      queued++;
  }
  return queued;
}

async function claimJob(): Promise<AutomationJob | null> {
  const lease = new Date(Date.now() - CLAIM_LEASE_MS);
  const [job] = await sql()<AutomationJob[]>`
    WITH next_job AS (
      SELECT id FROM crm_automation_jobs
      WHERE (
        status IN ('queued', 'retry') AND available_at <= now()
      ) OR (
        status = 'processing' AND locked_at < ${lease}
      )
      ORDER BY CASE WHEN kind = 'escalation' THEN 0 ELSE 1 END, available_at, created_at
      FOR UPDATE SKIP LOCKED LIMIT 1
    )
    UPDATE crm_automation_jobs j
    SET status = 'processing', attempts = j.attempts + 1,
        locked_at = now(), locked_by = ${WORKER_ID}, updated_at = now()
    FROM next_job n WHERE j.id = n.id
    RETURNING j.id, j.kind, j.dedupe_key, j.client_id, j.message_id,
      j.payload, j.status, j.attempts`;
  return job ?? null;
}

async function completeJob(job: AutomationJob): Promise<void> {
  await sql()`
    UPDATE crm_automation_jobs
    SET status = 'done', completed_at = now(), locked_at = NULL, locked_by = NULL,
        updated_at = now()
    WHERE id = ${job.id} AND locked_by = ${WORKER_ID}`;
  if (job.message_id && job.kind === "sla") {
    await sql()`UPDATE client_messages SET alerted_at = COALESCE(alerted_at, now()) WHERE id = ${job.message_id}::bigint`;
  }
}

async function retryJob(job: AutomationJob, error: unknown): Promise<void> {
  const message = String(error instanceof Error ? error.message : error).slice(0, 500);
  const status: JobStatus = job.attempts >= MAX_ATTEMPTS ? "dead" : "retry";
  await sql()`
    UPDATE crm_automation_jobs
    SET status = ${status}, last_error = ${message},
        available_at = now() + make_interval(secs => ${Math.ceil(recoveryDelayMs(job.attempts) / 1000)}::int),
        locked_at = NULL, locked_by = NULL, updated_at = now()
    WHERE id = ${job.id} AND locked_by = ${WORKER_ID}`;
  console.error(
    "[crm-automation] job failed",
    JSON.stringify({ id: job.id, kind: job.kind, attempts: job.attempts, status, error: message }),
  );
}

async function deliver(job: AutomationJob): Promise<void> {
  // Jobs queued before the JSONB fix hold the payload as a JSON string.
  const row: SlaPayload =
    typeof job.payload === "string" ? (JSON.parse(job.payload) as SlaPayload) : job.payload;
  // Queued before the guest blocked the bot: drop it quietly (the reminders
  // send one «Гость заблокировал бота» notice per request instead).
  if (
    row.clientId &&
    (await clientBlockedAt(row.clientId, row.botId ? Number(row.botId) : primaryBotId()))
  )
    return;
  const { sent, queued } = await notifyAdminsQueued(
    formatSlaAlert(row, job.kind === "escalation"),
    slaReplyMarkup(row),
  );
  if (sent === 0 && queued === 0) throw new Error("no manager notification accepted");
}

export async function runPass(): Promise<void> {
  if (stopping || activePass) return;
  const pass = (async () => {
    await withDistributedJobLock("job:crm-automation", async () => {
      await ensureCrmAutomationSchema();
      const assigned = await reconcileManagerAssignments();
      const queued = await scanSla();
      let processed = 0;
      for (let i = 0; i < CLAIM_LIMIT; i++) {
        const job = await claimJob();
        if (!job) break;
        try {
          await deliver(job);
          await completeJob(job);
          processed++;
        } catch (error) {
          await retryJob(job, error);
        }
      }
      if (assigned || queued || processed) {
        console.log("[crm-automation] pass", JSON.stringify({ assigned, queued, processed }));
      }
      noteJob("crm-automation");
    });
  })()
    .catch((error) => {
      noteJob("crm-automation", error);
      console.error("[crm-automation] pass failed:", error);
    })
    .finally(() => {
      activePass = null;
    });
  activePass = pass;
  await pass;
}

export function startCrmAutomation(): void {
  if (timer || stopping || !dbAvailable()) return;
  stopping = false;
  void runPass();
  firstTick = setTimeout(() => void runPass(), WORKER_TICK_MS);
  firstTick.unref?.();
  timer = setInterval(() => void runPass(), WORKER_TICK_MS);
  timer.unref?.();
}

export async function stopCrmAutomation(): Promise<void> {
  stopping = true;
  if (timer) clearInterval(timer);
  if (firstTick) clearTimeout(firstTick);
  timer = undefined;
  firstTick = undefined;
  await activePass;
}
