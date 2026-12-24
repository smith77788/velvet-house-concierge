import {
  ACCESS_LABEL,
  ACCESS_BY_EVIDENCE,
  OPERATOR_ACCESS_LABEL,
  OPERATOR_CLIENT_ACCESS,
  CLIENT_ACCESS,
  clientAccess,
  type ClientAccess,
  type OperatorClientAccess,
  type PrimaryBotEvidence,
} from "@/lib/client-access";
import { dbAvailable, ensureSchema, getSettings, sql, type DBLead } from "./db";
import { searchIndexes } from "./lead-contact-seal";
import { DEFAULT_REPLY_TEMPLATES } from "@/lib/reply-templates";
import { adminIdsWith } from "./telegram-auth";
import { withDistributedJobLock } from "./distributed-job-lock";
import { noteJob } from "./job-health";

// Client base (CRM). One card per person, keyed by their Telegram profile when
// we have it, otherwise by the phone / e-mail / @username they left in a
// request. Everything here is either typed in by the client (requests, "My
// profile"), produced by their own actions in the bot and the Mini App
// (start, app opens, viewed and saved profiles, payments), or written by a
// manager. Nothing is collected behind the client's back: the privacy policy
// lists all of it, and a manager erases it on the client's request.

export type ClientStatus = "new" | "active" | "regular" | "vip" | "paused" | "blocked";

export const CLIENT_STATUSES: { value: ClientStatus; label: string }[] = [
  { value: "new", label: "Новый" },
  { value: "active", label: "В работе" },
  { value: "regular", label: "Постоянный" },
  { value: "vip", label: "VIP" },
  { value: "paused", label: "Пауза" },
  { value: "blocked", label: "Чёрный список" },
];

export function statusFromText(raw: string): ClientStatus | null {
  const v = raw.trim().toLowerCase();
  if (!v) return null;
  const hit = CLIENT_STATUSES.find((s) => s.value === v || s.label.toLowerCase() === v);
  return hit?.value ?? null;
}

export type DBClient = {
  id: string;
  tg_user_id: number | null;
  tg_username: string | null;
  first_name: string | null;
  last_name: string | null;
  display_name: string;
  language_code: string | null;
  is_premium: boolean | null;
  phones: string[];
  emails: string[];
  city: string;
  locale: string | null;
  status: ClientStatus;
  tags: string[];
  /** Tags set by the smart-tag rules, kept apart from the manual ones. */
  auto_tags: string[];
  manager: string;
  source: string;
  start_param: string | null;
  preferred_contact: string;
  about: string;
  favorites: string[];
  notify_status: boolean;
  notify_news: boolean;
  consent_at: string | null;
  consent_source: string | null;
  bot_started_at: string | null;
  bot_blocked_at: string | null;
  direct_allowed_at: string | null;
  direct_allowed_by: string | null;
  manager_id: number | null;
  birthday: string | null;
  app_opens: number;
  first_seen_at: string;
  last_seen_at: string;
  created_at: string;
  updated_at: string;
};

export type ClientRow = DBClient & {
  /** Present only for authorized operator-facing evidence queries. */
  botReachability?: PrimaryBotEvidence;
  primaryBotBlockedAt?: string | Date | null;
  leads_total: number;
  leads_open: number;
  /** Open requests nobody has answered yet (status «new»). */
  leads_new: number;
  last_lead_at: string | null;
  stars_total: number;
  member_until: string | null;
  notes_count: number;
  messages_total: number;
  unread: number;
  last_message_at: string | null;
  tasks_open: number;
  next_task_at: string | null;
  temperature: "hot" | "warm" | "cold";
  priority: CrmPriority;
  sla_due_at: string | null;
  sla_overdue: boolean;
};

export type ClientEvent = {
  id: string;
  kind: string;
  summary: string;
  actor: string | null;
  created_at: string;
};

export type ClientNote = { id: string; text: string; author: string; created_at: string };

export type ClientPayment = {
  plan: string;
  /** "all" or a city slug (access bought for one city). */
  scope: string;
  days: number;
  stars: number;
  status: string;
  created_at: string;
};

export type ClientMessage = {
  id: string;
  direction: "in" | "out";
  text: string;
  media: string | null;
  author: string | null;
  delivered: boolean;
  created_at: string;
};

export type ClientTask = {
  id: string;
  text: string;
  due_at: string;
  author: string;
  assignee_id: number | null;
  done_at: string | null;
  overdue: boolean;
};

/** The SLA clock is deliberately derived from existing CRM data. This keeps
 * the workflow deployable to databases created by older versions. */
export type CrmPriority = "urgent" | "high" | "normal" | "low";

export const CRM_SLA_HOURS: Record<CrmPriority, number> = {
  urgent: 1,
  high: 4,
  normal: 24,
  low: 72,
};

export function slaDeadline(createdAt: Date | string, priority: CrmPriority = "normal"): Date {
  const date = new Date(createdAt);
  return new Date(date.getTime() + CRM_SLA_HOURS[priority] * 60 * 60 * 1000);
}

export function isOverdue(dueAt: Date | string, now = new Date()): boolean {
  return new Date(dueAt).getTime() < now.getTime();
}

export function priorityForClient(input: {
  unread?: number;
  openLeads?: number;
  lastSeenAt?: Date | string;
  now?: Date;
}): CrmPriority {
  if ((input.unread ?? 0) > 0) return "urgent";
  if ((input.openLeads ?? 0) > 0) return "high";
  const lastSeen = input.lastSeenAt ? new Date(input.lastSeenAt).getTime() : 0;
  const now = (input.now ?? new Date()).getTime();
  if (lastSeen > now - 3 * 24 * 60 * 60 * 1000) return "normal";
  return "low";
}

export type DuplicateHint = {
  id: string;
  display_name: string;
  reason: string;
  last_seen_at: string;
};

type CardBotReachability = PrimaryBotEvidence;

export type ClientCard = {
  client: ClientRow;
  botReachability?: CardBotReachability;
  tasks: ClientTask[];
  duplicates: DuplicateHint[];
  messages: ClientMessage[];
  leads: DBLead[];
  notes: ClientNote[];
  events: ClientEvent[];
  payments: ClientPayment[];
};

// ---------- contact normalisation (pure) ----------

/** "+7 (999) 123-45-67", "8 999 1234567" → "+79991234567"; null if not a phone. */
export function normPhone(raw: string | null | undefined): string | null {
  let d = (raw ?? "").replace(/\D/g, "");
  if (d.length === 11 && d.startsWith("8")) d = "7" + d.slice(1);
  if (d.length === 10 && d.startsWith("9")) d = "7" + d;
  return d.length >= 7 && d.length <= 15 ? `+${d}` : null;
}

export function normEmail(raw: string | null | undefined): string | null {
  const v = (raw ?? "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v : null;
}

/** "@Name", "t.me/name", "https://t.me/name" → "name"; null if not a username. */
export function normUsername(raw: string | null | undefined): string | null {
  const v = (raw ?? "")
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/^(www\.)?(t|telegram)\.me\//i, "")
    .replace(/^@/, "")
    .toLowerCase();
  return /^[a-z][a-z0-9_]{3,31}$/.test(v) ? v : null;
}

export type ContactParts = { phone: string | null; email: string | null; username: string | null };

/** What a request's "how to reach me" field tells us about the person. */
export function contactParts(method: string, contact: string): ContactParts {
  const email = normEmail(contact);
  if (email) return { phone: null, email, username: null };
  if (method === "phone" || method === "whatsapp")
    return { phone: normPhone(contact), email: null, username: null };
  if (method === "telegram") {
    const username = normUsername(contact);
    if (username) return { phone: null, email: null, username };
    return { phone: normPhone(contact), email: null, username: null };
  }
  return { phone: normPhone(contact), email: null, username: normUsername(contact) };
}

export function splitList(raw: string | null | undefined): string[] {
  return [
    ...new Set(
      (raw ?? "")
        .split(/[,;\n]/)
        .map((x) => x.trim())
        .filter(Boolean),
    ),
  ];
}

const uniq = (a: string[]) => [...new Set(a.filter(Boolean))];

// ---------- schema ----------

let _crmSchema: Promise<void> | null = null;

export function ensureCrmSchema(): Promise<void> {
  if (!dbAvailable()) return Promise.resolve();
  if (!_crmSchema) {
    const s = sql();
    _crmSchema = (async () => {
      await ensureSchema();
      await s`
        CREATE TABLE IF NOT EXISTS clients (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          tg_user_id BIGINT UNIQUE,
          tg_username TEXT,
          first_name TEXT,
          last_name TEXT,
          display_name TEXT NOT NULL DEFAULT '',
          language_code TEXT,
          is_premium BOOLEAN,
          phones TEXT[] NOT NULL DEFAULT '{}',
          emails TEXT[] NOT NULL DEFAULT '{}',
          city TEXT NOT NULL DEFAULT '',
          locale TEXT,
          status TEXT NOT NULL DEFAULT 'new',
          tags TEXT[] NOT NULL DEFAULT '{}',
          manager TEXT NOT NULL DEFAULT '',
          source TEXT NOT NULL DEFAULT '',
          start_param TEXT,
          preferred_contact TEXT NOT NULL DEFAULT '',
          about TEXT NOT NULL DEFAULT '',
          favorites TEXT[] NOT NULL DEFAULT '{}',
          notify_status BOOLEAN NOT NULL DEFAULT true,
          notify_news BOOLEAN NOT NULL DEFAULT false,
          consent_at TIMESTAMPTZ,
          consent_source TEXT,
          bot_started_at TIMESTAMPTZ,
          bot_blocked_at TIMESTAMPTZ,
          app_opens INT NOT NULL DEFAULT 0,
          first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`
        CREATE TABLE IF NOT EXISTS client_events (
          id BIGSERIAL PRIMARY KEY,
          client_id UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
          kind TEXT NOT NULL,
          summary TEXT NOT NULL DEFAULT '',
          actor TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`
        CREATE TABLE IF NOT EXISTS client_notes (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          client_id UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
          text TEXT NOT NULL,
          author TEXT NOT NULL DEFAULT '',
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`
        CREATE TABLE IF NOT EXISTS crm_audit (
          id BIGSERIAL PRIMARY KEY,
          actor_id BIGINT,
          actor TEXT NOT NULL DEFAULT '',
          action TEXT NOT NULL,
          details TEXT NOT NULL DEFAULT '',
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      // Bot-relayed conversation with managers (kept even if the Telegram chat
      // is cleared) and the map from each admin-side copy back to the client.
      await s`
        CREATE TABLE IF NOT EXISTS client_messages (
          id BIGSERIAL PRIMARY KEY,
          client_id UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
          direction TEXT NOT NULL,
          text TEXT NOT NULL DEFAULT '',
          media TEXT,
          file_id TEXT,
          tg_message_id BIGINT,
          author TEXT,
          delivered BOOLEAN NOT NULL DEFAULT true,
          read_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      // Client-side reads are independent of the existing manager read_at.
      // Existing history predates read receipts: baseline it once so deployment
      // does not turn years of old notifications into "new" messages. New rows
      // get NULL after the default is removed in the same atomic migration.
      await s`DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns
          WHERE table_schema = current_schema() AND table_name = 'client_messages'
            AND column_name = 'client_read_at') THEN
          ALTER TABLE client_messages ADD COLUMN client_read_at TIMESTAMPTZ DEFAULT now();
          ALTER TABLE client_messages ALTER COLUMN client_read_at DROP DEFAULT;
        END IF;
      END $$`;
      await s`CREATE INDEX IF NOT EXISTS idx_client_messages_guest_unread
        ON client_messages(client_id) WHERE direction = 'out' AND client_read_at IS NULL`;
      // Telegram retries updates occasionally. The message id is unique per
      // chat, so archiving can be idempotent without a separate dedup table.
      await s`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_client_messages_telegram_unique
        ON client_messages(client_id, tg_message_id)
        WHERE tg_message_id IS NOT NULL
      `;
      await s`
        CREATE TABLE IF NOT EXISTS message_relay (
          admin_chat_id BIGINT NOT NULL,
          admin_message_id BIGINT NOT NULL,
          client_id UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          PRIMARY KEY (admin_chat_id, admin_message_id)
        )
      `;
      await s`
        CREATE TABLE IF NOT EXISTS client_tasks (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          client_id UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
          text TEXT NOT NULL,
          due_at TIMESTAMPTZ NOT NULL,
          author TEXT NOT NULL DEFAULT '',
          assignee_id BIGINT,
          done_at TIMESTAMPTZ,
          notified_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`CREATE INDEX IF NOT EXISTS idx_client_tasks_due ON client_tasks(due_at) WHERE done_at IS NULL`;
      await s`ALTER TABLE clients ADD COLUMN IF NOT EXISTS direct_allowed_at TIMESTAMPTZ`;
      await s`ALTER TABLE clients ADD COLUMN IF NOT EXISTS direct_allowed_by TEXT`;
      // Responsible manager (Telegram id of an admin), client's birthday and
      // the last request a "time to get in touch" task was made for.
      await s`ALTER TABLE clients ADD COLUMN IF NOT EXISTS manager_id BIGINT`;
      await s`ALTER TABLE clients ADD COLUMN IF NOT EXISTS birthday DATE`;
      await s`ALTER TABLE clients ADD COLUMN IF NOT EXISTS revisit_for TIMESTAMPTZ`;
      await s`ALTER TABLE client_messages ADD COLUMN IF NOT EXISTS alerted_at TIMESTAMPTZ`;
      await s`ALTER TABLE client_messages ADD COLUMN IF NOT EXISTS bot_id BIGINT`;
      await s`ALTER TABLE client_tasks ADD COLUMN IF NOT EXISTS auto TEXT`;
      // Which profiles a client looked at, saved, asked about or was offered.
      await s`
        CREATE TABLE IF NOT EXISTS client_interest (
          id BIGSERIAL PRIMARY KEY,
          client_id UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
          profile_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
          kind TEXT NOT NULL,
          via TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`CREATE INDEX IF NOT EXISTS idx_client_interest_client ON client_interest(client_id)`;
      await s`
        CREATE TABLE IF NOT EXISTS client_selections (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          client_id UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
          profile_ids UUID[] NOT NULL,
          opened_ids UUID[] NOT NULL DEFAULT '{}',
          note TEXT NOT NULL DEFAULT '',
          author TEXT NOT NULL DEFAULT '',
          delivered BOOLEAN NOT NULL DEFAULT true,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`
        CREATE TABLE IF NOT EXISTS client_dates (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          client_id UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
          label TEXT NOT NULL,
          month INT NOT NULL,
          day INT NOT NULL,
          reminded_year INT
        )
      `;
      await s`
        CREATE TABLE IF NOT EXISTS crm_admins (
          tg_id BIGINT PRIMARY KEY,
          name TEXT NOT NULL DEFAULT '',
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`CREATE INDEX IF NOT EXISTS idx_client_messages_client ON client_messages(client_id, created_at DESC)`;
      await s`CREATE INDEX IF NOT EXISTS idx_client_messages_unread ON client_messages(client_id) WHERE direction = 'in' AND read_at IS NULL`;
      await s`ALTER TABLE leads ADD COLUMN IF NOT EXISTS client_id UUID REFERENCES clients(id) ON DELETE SET NULL`;
      await s`CREATE INDEX IF NOT EXISTS idx_leads_client ON leads(client_id)`;
      await s`CREATE INDEX IF NOT EXISTS idx_client_events_client ON client_events(client_id, created_at DESC)`;
      // Smart tags (src/server/smart-contacts.ts) live apart from the manual ones,
      // so a rule never removes a tag a manager typed.
      await s`ALTER TABLE clients ADD COLUMN IF NOT EXISTS auto_tags TEXT[] NOT NULL DEFAULT '{}'`;
      // Card versions: the values a manual edit replaced, for «вернуть как было».
      await s`
        CREATE TABLE IF NOT EXISTS client_versions (
          id BIGSERIAL PRIMARY KEY,
          client_id UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
          before JSONB NOT NULL,
          after JSONB NOT NULL,
          actor TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`CREATE INDEX IF NOT EXISTS idx_client_versions_client
        ON client_versions(client_id, created_at DESC)`;
      await s`CREATE INDEX IF NOT EXISTS idx_client_notes_client ON client_notes(client_id)`;
      await s`CREATE INDEX IF NOT EXISTS idx_clients_last_seen ON clients(last_seen_at DESC)`;
      await s`CREATE INDEX IF NOT EXISTS idx_clients_username ON clients(lower(tg_username))`;
      await backfillFromLeads();
    })().catch((e) => {
      _crmSchema = null;
      throw e;
    });
  }
  return _crmSchema;
}

/** One-time: give every request stored before the CRM existed a client card. */
async function backfillFromLeads(): Promise<void> {
  const s = sql();
  const pending = await s<DBLead[]>`
    SELECT * FROM leads WHERE client_id IS NULL ORDER BY created_at ASC LIMIT 5000`;
  for (const lead of pending) {
    try {
      await attachLeadInner(lead);
    } catch (e) {
      console.error("[crm] backfill failed for a lead:", e);
    }
  }
  if (pending.length) console.log(`[crm] linked ${pending.length} earlier request(s) to clients`);
}

// ---------- optional paid catalogue tables (another module creates them) ----------

let _clubTables = false;
async function hasClubTables(): Promise<boolean> {
  if (_clubTables) return true;
  const [row] = await sql()<{ ok: boolean }[]>`
    SELECT to_regclass('public.club_payments') IS NOT NULL
       AND to_regclass('public.club_access') IS NOT NULL AS ok`;
  _clubTables = !!row?.ok;
  return _clubTables;
}

/** Optional pieces of the paid catalogue are deployed together, but older
 * databases may only have the access/payment tables. Keep profile reads
 * compatible with both shapes while migrations finish in the background. */
async function hasManualOrdersTable(): Promise<boolean> {
  const [row] = await sql()<{ ok: boolean }[]>`
    SELECT to_regclass('public.club_manual_orders') IS NOT NULL AS ok`;
  return !!row?.ok;
}

// ---------- events, notes, audit ----------

export async function addEvent(
  clientId: string,
  kind: string,
  summary: string,
  actor: string | null = null,
): Promise<void> {
  await sql()`INSERT INTO client_events ${sql()({ client_id: clientId, kind, summary: summary.slice(0, 500), actor })}`;
}

export async function audit(
  actor: { id?: number; username?: string; first_name?: string } | null,
  action: string,
  details = "",
): Promise<void> {
  try {
    await ensureCrmSchema();
    await sql()`INSERT INTO crm_audit ${sql()({
      actor_id: actor?.id ?? null,
      actor: actorName(actor),
      action,
      details: details.slice(0, 1000),
    })}`;
  } catch (e) {
    console.error("[crm] audit write failed:", e);
  }
}

export function actorName(a: { id?: number; username?: string; first_name?: string } | null) {
  if (!a) return "система";
  return a.username ? `@${a.username}` : a.first_name || String(a.id ?? "админ");
}

// ---------- Telegram activity ----------

export type TgProfile = {
  id: number;
  username?: string;
  first_name?: string;
  last_name?: string;
  language_code?: string;
  is_premium?: boolean;
};

/**
 * Telegram user id is the only stable identity supplied by Telegram. A
 * username is mutable and may be absent, so it is deliberately not part of
 * this key (it remains an optional contact field on the client card).
 */
export function telegramIdentityKey(
  input: number | null | undefined | Pick<TgProfile, "id" | "username">,
): string | null {
  const id = typeof input === "number" ? input : input?.id;
  return typeof id === "number" && Number.isSafeInteger(id) && id > 0 ? `telegram:${id}` : null;
}

/**
 * Create or refresh a client from their Telegram profile and mark them active.
 * Returns the client id. Never throws to the caller's flow when used via
 * `trackTelegram` below.
 */
export async function upsertTelegramClient(u: TgProfile, source: string): Promise<string> {
  await ensureCrmSchema();
  const { id } = await upsertTg(u, source);
  return id;
}

// Inner versions skip ensureCrmSchema(): the one-time backfill runs inside it.
async function upsertTg(u: TgProfile, source: string): Promise<{ id: string; inserted: boolean }> {
  const s = sql();
  const identityKey = telegramIdentityKey(u);
  if (!identityKey) throw new Error("Некорректный Telegram user id");
  const tgUserId = Number(identityKey.slice("telegram:".length));
  const [row] = await s<{ id: string; inserted: boolean }[]>`
    INSERT INTO clients ${s({
      tg_user_id: tgUserId,
      tg_username: normUsername(u.username),
      first_name: u.first_name ?? null,
      last_name: u.last_name ?? null,
      display_name: [u.first_name, u.last_name].filter(Boolean).join(" "),
      language_code: u.language_code ?? null,
      is_premium: u.is_premium ?? null,
      source,
    })}
    ON CONFLICT (tg_user_id) DO UPDATE SET
      -- Telegram itself is the truth: a removed @username is removed here too,
      -- and one typed elsewhere (a request's contact field) never sticks.
      tg_username = EXCLUDED.tg_username,
      first_name = COALESCE(EXCLUDED.first_name, clients.first_name),
      last_name = COALESCE(EXCLUDED.last_name, clients.last_name),
      language_code = COALESCE(EXCLUDED.language_code, clients.language_code),
      is_premium = COALESCE(EXCLUDED.is_premium, clients.is_premium),
      display_name = CASE WHEN clients.display_name = '' THEN EXCLUDED.display_name ELSE clients.display_name END,
      last_seen_at = now()
    RETURNING id, (xmax = 0) AS inserted`;
  if (row.inserted) {
    await addEvent(row.id, "created", `Новый клиент · ${source}`);
    await autoAssign(row.id);
  }
  return row;
}

export type TrackKind =
  | "bot_start"
  | "bot_message"
  | "app_open"
  | "profile_view"
  | "bot_blocked"
  | "bot_unblocked"
  | "bot_write_allowed";

/** Minimum gap between two events of the same kind, so the history stays readable. */
const THROTTLE_HOURS: Partial<Record<TrackKind, number>> = {
  bot_message: 6,
  bot_write_allowed: 6,
  app_open: 3,
  profile_view: 24,
};

/**
 * Record what a Telegram user did in the bot or the Mini App. Best effort:
 * errors are logged, never thrown, so tracking can't break the bot or the app.
 */
export async function trackTelegram(
  u: TgProfile,
  kind: TrackKind,
  opts: {
    summary?: string;
    startParam?: string | null;
    source?: string;
    botId?: number;
    observedAt?: Date;
  } = {},
): Promise<boolean> {
  if (!dbAvailable()) return false;
  try {
    await ensureCrmSchema();
    const { id, inserted } = await upsertTg(
      u,
      opts.source ?? (kind.startsWith("bot") ? "бот" : "приложение"),
    );
    const s = sql();
    let firstBotStart = false;
    if (kind === "bot_start" || kind === "bot_message") {
      const [first] = await s<{ id: string }[]>`UPDATE clients SET
          bot_started_at = now(),
          start_param = CASE WHEN ${kind} = 'bot_start'
            THEN COALESCE(start_param, ${opts.startParam || null})
            ELSE start_param END
        WHERE id = ${id} AND bot_started_at IS NULL
        RETURNING id`;
      firstBotStart = !!first;
      // Not the first contact: the campaign that brought the person stays the
      // one of their first start (none for a direct message), so a later deep
      // link does not take credit for a guest who was already here.
    } else if (kind === "app_open") {
      await s`UPDATE clients SET app_opens = app_opens + 1 WHERE id = ${id}`;
    }
    if (
      ["bot_start", "bot_message", "bot_blocked", "bot_unblocked", "bot_write_allowed"].includes(
        kind,
      )
    ) {
      const reach = await import("./bot-reachability");
      const observed = await reach.observeBotReachability(
        opts.botId ?? reach.primaryBotId(),
        u.id,
        kind === "bot_blocked" ? "blocked" : "active",
        "telegram-update",
        opts.observedAt,
        null,
        // Telegram timestamps are only seconds. A delayed grant must not
        // erase a block with the same timestamp.
        kind === "bot_write_allowed",
      );
      // The CRM timeline must not claim a reachability change the state store rejected.
      if (
        !observed &&
        (kind === "bot_blocked" || kind === "bot_unblocked" || kind === "bot_write_allowed")
      )
        return inserted || firstBotStart;
    }
    const summary = opts.summary ?? EVENT_SUMMARY[kind];
    const gap = THROTTLE_HOURS[kind];
    if (gap) {
      const [recent] = await s<{ n: number }[]>`
        SELECT COUNT(*)::int AS n FROM client_events
        WHERE client_id = ${id} AND kind = ${kind} AND summary = ${summary}
          AND created_at > now() - make_interval(hours => ${gap}::int)`;
      if (recent.n > 0) return inserted || firstBotStart;
    }
    await addEvent(id, kind, summary);
    return inserted || firstBotStart;
  } catch (e) {
    console.error(`[crm] track ${kind} failed:`, e);
    return false;
  }
}

const EVENT_SUMMARY: Record<TrackKind, string> = {
  bot_start: "Запустил бота",
  bot_message: "Написал боту",
  app_open: "Открыл приложение",
  profile_view: "Смотрел анкету",
  bot_blocked: "Остановил бота",
  bot_unblocked: "Снова разрешил боту писать",
  bot_write_allowed: "Разрешил боту писать из приложения",
};

// ---------- requests → clients ----------

/**
 * A card the contacts typed into a request belong to. With `typedOnly`, cards
 * of a signed-in Telegram user are skipped: a phone or @username anyone can
 * type must not attach a stranger's request to that person's history (the
 * marketing module then offers the two cards to a manager as a duplicate).
 */
async function findClientByContacts(
  c: ContactParts,
  opts: { typedOnly?: boolean } = {},
): Promise<string | null> {
  const s = sql();
  const typed = opts.typedOnly ? s`AND tg_user_id IS NULL` : s``;
  if (c.username) {
    const [r] = await s<{ id: string }[]>`
      SELECT id FROM clients WHERE lower(tg_username) = ${c.username} ${typed}
      ORDER BY last_seen_at DESC LIMIT 1`;
    if (r) return r.id;
  }
  if (c.phone) {
    const [r] = await s<{ id: string }[]>`
      SELECT id FROM clients WHERE ${c.phone} = ANY(phones) ${typed} ORDER BY last_seen_at DESC LIMIT 1`;
    if (r) return r.id;
  }
  if (c.email) {
    const [r] = await s<{ id: string }[]>`
      SELECT id FROM clients WHERE ${c.email} = ANY(emails) ${typed} ORDER BY last_seen_at DESC LIMIT 1`;
    if (r) return r.id;
  }
  return null;
}

/** Same key as MARKETING_SETTING in marketing/module.ts (not imported: cycle). */
const MARKETING_ON_KEY = "marketing_module";

/**
 * Link a stored request to its client (creating the card when needed), copy
 * the contacts the client left into the card and add a history line.
 */
export async function attachLead(lead: DBLead, opts: { from?: TgProfile } = {}): Promise<string> {
  await ensureCrmSchema();
  return await attachLeadInner(lead, opts);
}

async function attachLeadInner(lead: DBLead, opts: { from?: TgProfile } = {}): Promise<string> {
  const s = sql();
  const parts = contactParts(lead.method, lead.contact);
  const tgId = opts.from?.id ?? (lead.tg_user_id ? Number(lead.tg_user_id) : null);

  let clientId: string | null = null;
  if (tgId) {
    clientId = (
      await upsertTg(opts.from ?? { id: tgId, username: lead.tg_username ?? undefined }, "заявка")
    ).id;
  } else {
    const typedOnly = (await getSettings())[MARKETING_ON_KEY] === "1";
    clientId = await findClientByContacts(parts, { typedOnly });
    if (!clientId) {
      const [row] = await s<{ id: string }[]>`
        INSERT INTO clients ${s({
          display_name: lead.name,
          tg_username: parts.username,
          source: "сайт",
          first_seen_at: lead.created_at,
          last_seen_at: lead.created_at,
        })} RETURNING id`;
      clientId = row.id;
      await addEvent(clientId, "created", "Новый клиент · заявка с сайта");
      await autoAssign(clientId);
    }
  }
  if (!clientId) throw new Error("Не удалось создать карточку клиента");

  await s`UPDATE clients SET
      display_name = CASE WHEN display_name = '' THEN ${lead.name} ELSE display_name END,
      city = CASE WHEN city = '' THEN ${lead.city} ELSE city END,
      locale = COALESCE(locale, ${lead.locale}),
      phones = CASE WHEN ${parts.phone}::text IS NULL OR ${parts.phone} = ANY(phones) THEN phones ELSE array_append(phones, ${parts.phone}) END,
      emails = CASE WHEN ${parts.email}::text IS NULL OR ${parts.email} = ANY(emails) THEN emails ELSE array_append(emails, ${parts.email}) END,
      -- A Telegram account's @username comes from Telegram, not from what was
      -- typed into the contact field (that can be someone else's, e.g. a manager's).
      tg_username = CASE WHEN tg_user_id IS NULL THEN COALESCE(tg_username, ${parts.username}) ELSE tg_username END,
      preferred_contact = CASE WHEN preferred_contact = '' THEN ${lead.method} ELSE preferred_contact END,
      consent_at = COALESCE(consent_at, ${lead.created_at}),
      consent_source = COALESCE(consent_source, 'заявка'),
      last_seen_at = GREATEST(last_seen_at, ${lead.created_at}),
      updated_at = now()
    WHERE id = ${clientId}`;
  await s`UPDATE leads SET client_id = ${clientId} WHERE id = ${lead.id}`;
  const what = [lead.profile_name && `анкета ${lead.profile_name}`, lead.city, lead.date]
    .filter(Boolean)
    .join(", ");
  await s`INSERT INTO client_events ${s({
    client_id: clientId,
    kind: "inquiry",
    summary: `Заявка${what ? `: ${what}` : ""}`.slice(0, 500),
    created_at: lead.created_at,
  })}`;
  return clientId;
}

/** Called after a request is stored. Best effort. */
export async function linkNewLead(leadId: string, from?: TgProfile): Promise<void> {
  if (!dbAvailable()) return;
  try {
    await ensureCrmSchema();
    const [lead] = await sql()<DBLead[]>`SELECT * FROM leads WHERE id = ${leadId} LIMIT 1`;
    if (lead) await attachLead(lead, { from });
  } catch (e) {
    console.error("[crm] linking request to client failed:", e);
  }
}

const LEAD_STATUS_RU: Record<string, string> = {
  new: "новая",
  in_progress: "в работе",
  closed: "закрыта",
};

export async function recordLeadStatusEvent(
  leadId: string,
  status: string,
  actor?: string,
): Promise<void> {
  if (!dbAvailable()) return;
  try {
    await ensureCrmSchema();
    const [lead] = await sql()<{ client_id: string | null; profile_name: string | null }[]>`
      SELECT client_id, profile_name FROM leads WHERE id = ${leadId}`;
    if (lead?.client_id)
      await addEvent(
        lead.client_id,
        "inquiry_status",
        `Заявка${lead.profile_name ? ` (${lead.profile_name})` : ""}: ${LEAD_STATUS_RU[status] ?? status}`,
        actor ?? null,
      );
  } catch (e) {
    console.error("[crm] lead status event failed:", e);
  }
}

/** Whether a Telegram user agreed to status updates in the bot (default yes). */
export async function wantsStatusUpdates(tgUserId: number): Promise<boolean> {
  if (!dbAvailable()) return true;
  try {
    await ensureCrmSchema();
    const [r] = await sql()<{ notify_status: boolean }[]>`
      SELECT notify_status FROM clients WHERE tg_user_id = ${tgUserId}`;
    return r ? r.notify_status : true;
  } catch {
    return true;
  }
}

// ---------- admin: list / search ----------

export type ClientSort =
  "activity" | "priority" | "tasks" | "messages" | "created" | "leads" | "paid" | "name";

export type ClientFilter = {
  q?: string;
  status?: ClientStatus | "";
  tag?: string;
  /** "open" — has open requests; "any" — has any request; "none" — never asked. */
  leads?: "open" | "any" | "none" | "";
  /** "paid" — paid at least once; "member" — catalogue access active now. */
  paid?: "paid" | "member" | "";
  source?: string;
  /** Only clients this admin is responsible for. */
  managerId?: number;
  /** Tasks due today or overdue. */
  tasksDue?: boolean;
  temperature?: "hot" | "warm" | "cold" | "";
  priority?: CrmPriority | "";
  sla?: "overdue" | "at_risk" | "all" | "";
  /** Only clients with unread messages. */
  unread?: boolean;
  /** Active within the last N days. */
  activeDays?: number;
  /** Not active for at least N days. */
  silentDays?: number;
  /** Card created within the last N days. */
  createdDays?: number;
  /** Bot status: receives messages / blocked the bot / never opened it. */
  bot?: "active" | "blocked" | "never" | "";
  /**
   * One status per person (src/lib/client-access.ts): active / banned /
   * blocked the bot / never opened it. Mutually exclusive, a ban wins.
   */
  access?: OperatorClientAccess | "";
  sort?: ClientSort;
  limit?: number;
  offset?: number;
};

const likeEsc = (v: string) => v.replace(/[\\%_]/g, (m) => `\\${m}`);

type OperatorEvidenceOptions = { primaryBotStatus?: boolean };

async function selectClients(
  f: ClientFilter,
  only?: { id?: string; tgUserId?: number },
  options?: OperatorEvidenceOptions,
): Promise<(ClientRow & { total_count: number })[]> {
  if (!options?.primaryBotStatus) return selectClientsWithEvidence(f, only);
  return withPrimaryBotEvidence((primaryBot) => selectClientsWithEvidence(f, only, primaryBot));
}

async function withPrimaryBotEvidence<T>(select: (bot: number | null) => Promise<T>): Promise<T> {
  let primaryBot: number | null = null;
  try {
    const { primaryBotId, ensureBotReachability } = await import("./bot-reachability");
    primaryBot = primaryBotId();
    if (primaryBot != null) await ensureBotReachability();
  } catch {
    primaryBot = null;
  }
  try {
    return await select(primaryBot);
  } catch (error) {
    // Optional table missing/denied after initialization: never fall back to stale legacy labels.
    const code = (error as { code?: string } | null)?.code;
    if (primaryBot == null || (code !== "42P01" && code !== "42501")) throw error;
    return await select(null);
  }
}

async function clientSelectionScope(
  f: ClientFilter,
  only?: { id?: string; tgUserId?: number },
  primaryBot?: number | null,
) {
  await ensureCrmSchema();
  const s = sql();
  const club = await hasClubTables();
  const conds = [s`TRUE`];
  if (only?.id) conds.push(s`c.id = ${only.id}`);
  if (only?.tgUserId) conds.push(s`c.tg_user_id = ${only.tgUserId}`);
  const q = f.q?.trim();
  if (q) {
    const pat = `%${likeEsc(q)}%`;
    const digits = q.replace(/\D/g, "");
    const user = q.replace(/^@/, "");
    // A sealed lead contact is matched by the blind index of the whole query.
    const indexes = searchIndexes(q);
    conds.push(s`(
      c.display_name ILIKE ${pat} OR c.first_name ILIKE ${pat} OR c.last_name ILIKE ${pat}
      OR c.tg_username ILIKE ${`%${likeEsc(user)}%`} OR c.city ILIKE ${pat} OR c.manager ILIKE ${pat}
      OR c.about ILIKE ${pat} OR c.source ILIKE ${pat}
      OR array_to_string(c.emails, ' ') ILIKE ${pat}
      OR array_to_string(c.tags, ' ') ILIKE ${pat}
      ${digits.length >= 4 ? s`OR c.tg_user_id::text = ${digits} OR regexp_replace(array_to_string(c.phones, ' '), '\\D', '', 'g') LIKE ${`%${digits}%`}` : s``}
      OR EXISTS (SELECT 1 FROM client_notes n WHERE n.client_id = c.id AND n.text ILIKE ${pat})
      OR EXISTS (SELECT 1 FROM leads ld WHERE ld.client_id = c.id
                 AND (ld.name ILIKE ${pat} OR ld.contact ILIKE ${pat} OR ld.notes ILIKE ${pat}
                      OR ld.profile_name ILIKE ${pat}
                      ${indexes.length ? s`OR ld.contact_key = ANY(${indexes})` : s``}))
    )`);
  }
  if (f.status) conds.push(s`c.status = ${f.status}`);
  if (f.unread) conds.push(s`COALESCE(mm.unread, 0) > 0`);
  if (f.managerId) conds.push(s`c.manager_id = ${f.managerId}`);
  // "Due today": up to the end of the current day on the agency's calendar,
  // not "within the next 24 hours" (which would pull in tomorrow's tasks).
  if (f.tasksDue)
    conds.push(
      s`tk.next_due < (date_trunc('day', now() AT TIME ZONE 'Europe/Moscow') + interval '1 day') AT TIME ZONE 'Europe/Moscow'`,
    );
  if (f.temperature === "hot")
    conds.push(
      s`(COALESCE(l.open, 0) > 0 OR COALESCE(mm.unread, 0) > 0 OR c.last_seen_at > now() - interval '3 days')`,
    );
  if (f.temperature === "warm")
    conds.push(
      s`NOT (COALESCE(l.open, 0) > 0 OR COALESCE(mm.unread, 0) > 0 OR c.last_seen_at > now() - interval '3 days') AND c.last_seen_at > now() - interval '30 days'`,
    );
  if (f.temperature === "cold")
    conds.push(
      s`COALESCE(l.open, 0) = 0 AND COALESCE(mm.unread, 0) = 0 AND c.last_seen_at <= now() - interval '30 days'`,
    );
  const prioritySql = s`CASE
    WHEN COALESCE(mm.unread, 0) > 0 THEN 'urgent'
    WHEN COALESCE(l.open, 0) > 0 THEN 'high'
    WHEN c.last_seen_at > now() - interval '3 days' THEN 'normal'
    ELSE 'low'
  END`;
  if (f.priority) conds.push(s`${prioritySql} = ${f.priority}`);
  if (f.sla === "overdue")
    conds.push(s`(
    (COALESCE(l.open, 0) > 0 OR COALESCE(mm.unread, 0) > 0)
    AND COALESCE(l.first_open_at, mm.last_at, c.last_seen_at)
      + CASE ${prioritySql}
          WHEN 'urgent' THEN interval '1 hour'
          WHEN 'high' THEN interval '4 hours'
          WHEN 'normal' THEN interval '24 hours'
          ELSE interval '72 hours'
        END < now()
  )`);
  if (f.sla === "at_risk")
    conds.push(s`(
    (COALESCE(l.open, 0) > 0 OR COALESCE(mm.unread, 0) > 0)
    AND COALESCE(l.first_open_at, mm.last_at, c.last_seen_at)
      + CASE ${prioritySql}
          WHEN 'urgent' THEN interval '1 hour'
          WHEN 'high' THEN interval '4 hours'
          WHEN 'normal' THEN interval '24 hours'
          ELSE interval '72 hours'
        END BETWEEN now() AND now() + interval '1 hour'
  )`);
  if (f.tag?.trim())
    conds.push(s`(${f.tag.trim()} = ANY(c.tags) OR ${f.tag.trim()} = ANY(c.auto_tags))`);
  if (f.source?.trim()) conds.push(s`c.source = ${f.source.trim()}`);
  if (f.leads === "open") conds.push(s`COALESCE(l.open, 0) > 0`);
  if (f.leads === "any") conds.push(s`COALESCE(l.total, 0) > 0`);
  if (f.leads === "none") conds.push(s`COALESCE(l.total, 0) = 0`);
  if (f.paid && !club) conds.push(s`FALSE`);
  if (f.paid === "paid" && club) conds.push(s`COALESCE(p.stars, 0) > 0`);
  if (f.paid === "member" && club) conds.push(s`m.expires_at > now()`);
  if (f.activeDays && f.activeDays > 0)
    conds.push(s`c.last_seen_at > now() - make_interval(days => ${f.activeDays}::int)`);
  if (f.createdDays && f.createdDays > 0)
    conds.push(s`c.created_at > now() - make_interval(days => ${f.createdDays}::int)`);
  const evidence = s`CASE
    WHEN c.status = 'blocked' THEN 'agency_banned'
    WHEN c.tg_user_id IS NULL THEN 'no_link'
    ELSE ${primaryBot == null ? s`'unknown'` : s`COALESCE(br.state, 'unknown')`}
  END`;
  if (primaryBot !== undefined) {
    const evidenceFor = (access: OperatorClientAccess) =>
      Object.entries(ACCESS_BY_EVIDENCE).find(([, value]) => value === access)?.[0];
    if (f.access) conds.push(s`${evidence} = ${evidenceFor(f.access) ?? ""}`);
    if (f.bot) {
      // Legacy operator bot chips translate to the same confirmed primary evidence.
      const kind = { active: "active", blocked: "blocked", never: "no_link" }[f.bot];
      conds.push(s`${evidence} = ${kind}`);
    }
  } else {
    if (f.access && !CLIENT_ACCESS.includes(f.access as ClientAccess)) conds.push(s`FALSE`);
    if (f.bot === "active")
      conds.push(s`c.bot_started_at IS NOT NULL AND c.bot_blocked_at IS NULL`);
    if (f.bot === "blocked") conds.push(s`c.bot_blocked_at IS NOT NULL`);
    if (f.bot === "never") conds.push(s`c.bot_started_at IS NULL AND c.bot_blocked_at IS NULL`);
    if (f.access === "banned") conds.push(s`c.status = 'blocked'`);
    if (f.access === "bot_blocked")
      conds.push(s`c.status <> 'blocked' AND c.bot_blocked_at IS NOT NULL`);
    if (f.access === "active")
      conds.push(
        s`c.status <> 'blocked' AND c.bot_blocked_at IS NULL AND c.bot_started_at IS NOT NULL`,
      );
    if (f.access === "never")
      conds.push(
        s`c.status <> 'blocked' AND c.bot_blocked_at IS NULL AND c.bot_started_at IS NULL`,
      );
  }
  if (f.silentDays && f.silentDays > 0)
    conds.push(s`c.last_seen_at < now() - make_interval(days => ${f.silentDays}::int)`);
  const where = conds.reduce((acc, c) => s`${acc} AND ${c}`);

  const fromWhere = s`
    FROM clients c
    ${
      primaryBot == null
        ? s``
        : s`LEFT JOIN bot_chat_reachability br
      ON br.bot_id = ${primaryBot} AND br.tg_user_id = c.tg_user_id`
    }
    LEFT JOIN LATERAL (
      SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE status <> 'closed') AS open,
             COUNT(*) FILTER (WHERE status = 'new') AS fresh,
             MAX(created_at) AS last_at,
             MIN(created_at) FILTER (WHERE status <> 'closed') AS first_open_at
      FROM leads WHERE client_id = c.id
    ) l ON true
    LEFT JOIN LATERAL (
      SELECT COUNT(*) AS total,
             COUNT(*) FILTER (WHERE direction = 'in' AND read_at IS NULL) AS unread,
             MAX(created_at) AS last_at
      FROM client_messages WHERE client_id = c.id
    ) mm ON true
    LEFT JOIN LATERAL (
      SELECT COUNT(*) AS open, MIN(due_at) AS next_due
      FROM client_tasks WHERE client_id = c.id AND done_at IS NULL
    ) tk ON true
    ${
      club
        ? s`LEFT JOIN LATERAL (
              SELECT SUM(stars) AS stars FROM club_payments
              WHERE tg_user_id = c.tg_user_id AND status = 'paid'
            ) p ON true
            LEFT JOIN LATERAL (
              SELECT MAX(expires_at) AS expires_at FROM club_access
              WHERE tg_user_id = c.tg_user_id
            ) m ON true`
        : s``
    }
    WHERE ${where}
  `;
  return { s, club, evidence, prioritySql, fromWhere };
}

async function selectClientsWithEvidence(
  f: ClientFilter,
  only?: { id?: string; tgUserId?: number },
  primaryBot?: number | null,
): Promise<(ClientRow & { total_count: number })[]> {
  const { s, club, evidence, prioritySql, fromWhere } = await clientSelectionScope(
    f,
    only,
    primaryBot,
  );
  const order =
    f.sort === "priority"
      ? s`CASE ${prioritySql} WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
          COALESCE(l.first_open_at, mm.last_at, c.last_seen_at) ASC`
      : f.sort === "tasks"
        ? s`tk.next_due ASC NULLS LAST, c.last_seen_at DESC`
        : f.sort === "messages"
          ? s`mm.last_at DESC NULLS LAST, c.last_seen_at DESC`
          : f.sort === "created"
            ? s`c.created_at DESC`
            : f.sort === "leads"
              ? s`COALESCE(l.total, 0) DESC, c.last_seen_at DESC`
              : f.sort === "paid" && club
                ? s`COALESCE(p.stars, 0) DESC, c.last_seen_at DESC`
                : f.sort === "name"
                  ? s`lower(c.display_name) ASC`
                  : s`c.last_seen_at DESC`;

  const limit = Math.min(Math.max(f.limit ?? 50, 1), 20000);
  const offset = Math.max(f.offset ?? 0, 0);

  return await s<(ClientRow & { total_count: number })[]>`
    SELECT c.*,
      ${
        primaryBot === undefined
          ? s``
          : s`${evidence} AS "botReachability",
        ${primaryBot == null ? s`NULL::timestamptz` : s`CASE WHEN ${evidence} = 'blocked' THEN br.blocked_at END`}
          AS "primaryBotBlockedAt",`
      }
      COALESCE(l.total, 0)::int AS leads_total,
      COALESCE(l.open, 0)::int AS leads_open,
      COALESCE(l.fresh, 0)::int AS leads_new,
      l.last_at AS last_lead_at,
      ${club ? s`COALESCE(p.stars, 0)::int` : s`0`} AS stars_total,
      ${club ? s`m.expires_at` : s`NULL::timestamptz`} AS member_until,
      (SELECT COUNT(*)::int FROM client_notes n WHERE n.client_id = c.id) AS notes_count,
      COALESCE(mm.total, 0)::int AS messages_total,
      COALESCE(mm.unread, 0)::int AS unread,
      mm.last_at AS last_message_at,
      COALESCE(tk.open, 0)::int AS tasks_open,
      tk.next_due AS next_task_at,
      CASE
        WHEN COALESCE(l.open, 0) > 0 OR COALESCE(mm.unread, 0) > 0
          OR c.last_seen_at > now() - interval '3 days' THEN 'hot'
        WHEN c.last_seen_at > now() - interval '30 days' THEN 'warm'
        ELSE 'cold'
      END AS temperature,
      ${prioritySql} AS priority,
      CASE WHEN (COALESCE(l.open, 0) > 0 OR COALESCE(mm.unread, 0) > 0)
        THEN COALESCE(l.first_open_at, mm.last_at, c.last_seen_at)
          + CASE ${prioritySql}
              WHEN 'urgent' THEN interval '1 hour'
              WHEN 'high' THEN interval '4 hours'
              WHEN 'normal' THEN interval '24 hours'
              ELSE interval '72 hours'
            END
        ELSE NULL::timestamptz END AS sla_due_at,
      CASE WHEN (COALESCE(l.open, 0) > 0 OR COALESCE(mm.unread, 0) > 0)
        THEN COALESCE(l.first_open_at, mm.last_at, c.last_seen_at)
          + CASE ${prioritySql}
              WHEN 'urgent' THEN interval '1 hour'
              WHEN 'high' THEN interval '4 hours'
              WHEN 'normal' THEN interval '24 hours'
              ELSE interval '72 hours'
            END < now()
        ELSE false END AS sla_overdue,
      COUNT(*) OVER()::int AS total_count
    ${fromWhere}
    ORDER BY ${order}
    LIMIT ${limit} OFFSET ${offset}`;
}

export async function countClientAccess(
  f: ClientFilter,
): Promise<{ byAccess: Record<OperatorClientAccess, number>; total: number }> {
  return withPrimaryBotEvidence(async (primaryBot) => {
    const { s, evidence, fromWhere } = await clientSelectionScope(
      { ...f, access: undefined },
      undefined,
      primaryBot,
    );
    const rows = await s<{ kind: PrimaryBotEvidence; count: number }[]>`
      SELECT ${evidence} AS kind, COUNT(*)::int AS count ${fromWhere}
      GROUP BY 1`;
    const byAccess = Object.fromEntries(OPERATOR_CLIENT_ACCESS.map((key) => [key, 0])) as Record<
      OperatorClientAccess,
      number
    >;
    let total = 0;
    for (const row of rows) {
      byAccess[ACCESS_BY_EVIDENCE[row.kind]] = row.count;
      total += row.count;
    }
    return { byAccess, total };
  });
}

export async function listClients(
  f: ClientFilter,
  options?: OperatorEvidenceOptions,
): Promise<{ rows: ClientRow[]; total: number }> {
  const rows = await selectClients(f, undefined, options);
  return { rows, total: rows[0]?.total_count ?? 0 };
}

export async function clientStats(): Promise<{
  total: number;
  newWeek: number;
  activeMonth: number;
  withOpenLeads: number;
  unreadClients: number;
  tags: string[];
  sources: string[];
}> {
  await ensureCrmSchema();
  const s = sql();
  const [r] = await s<
    { total: number; new_week: number; active_month: number; open: number; unread: number }[]
  >`
    SELECT COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE created_at > now() - interval '7 days')::int AS new_week,
      COUNT(*) FILTER (WHERE last_seen_at > now() - interval '30 days')::int AS active_month,
      COUNT(*) FILTER (WHERE EXISTS (
        SELECT 1 FROM leads WHERE client_id = clients.id AND status <> 'closed'))::int AS open,
      COUNT(*) FILTER (WHERE EXISTS (
        SELECT 1 FROM client_messages WHERE client_id = clients.id AND direction = 'in'
          AND read_at IS NULL))::int AS unread
    FROM clients`;
  const tags = await s<{ t: string }[]>`
    SELECT DISTINCT unnest(tags || auto_tags) AS t FROM clients ORDER BY 1 LIMIT 200`;
  const sources = await s<{ v: string }[]>`
    SELECT DISTINCT source AS v FROM clients WHERE source <> '' ORDER BY 1 LIMIT 50`;
  return {
    total: r?.total ?? 0,
    newWeek: r?.new_week ?? 0,
    activeMonth: r?.active_month ?? 0,
    withOpenLeads: r?.open ?? 0,
    unreadClients: r?.unread ?? 0,
    tags: tags.map((x) => x.t),
    sources: sources.map((x) => x.v),
  };
}

// ---------- admin: card ----------

async function paymentsOf(tgUserId: number | null): Promise<ClientPayment[]> {
  if (!tgUserId || !(await hasClubTables())) return [];
  return await sql()<ClientPayment[]>`
    SELECT plan, days, stars, status, scope, created_at FROM club_payments
    WHERE tg_user_id = ${tgUserId} ORDER BY created_at DESC LIMIT 200`;
}

/** The compact CRM row for one client by card id (for quick admin lookups). */
export async function clientRowById(id: string): Promise<ClientRow | null> {
  if (!dbAvailable()) return null;
  const [c] = await selectClients({ limit: 1 }, { id });
  return c ?? null;
}

/** Display evidence only. Do not use these labels to admit or route delivery. */
async function cardBotReachability(client: ClientRow): Promise<CardBotReachability> {
  if (client.status === "blocked") return "agency_banned";
  if (client.tg_user_id == null) return "no_link";
  try {
    const { primaryBotId, ensureBotReachability } = await import("./bot-reachability");
    const bot = primaryBotId();
    if (bot == null) return "unknown";
    await ensureBotReachability();
    const [row] = await sql()<{ state: "active" | "blocked" | "chat_not_found" | "deactivated" }[]>`
      SELECT r.state FROM bot_chat_reachability r
      JOIN clients c ON c.id = ${client.id} AND c.tg_user_id = r.tg_user_id
      WHERE r.bot_id = ${bot} AND r.tg_user_id = ${client.tg_user_id}`;
    return row?.state ?? "unknown";
  } catch {
    // An unavailable optional lookup does not make the card or chat unavailable.
    return "unknown";
  }
}

export async function getClientCard(
  id: string,
  options?: { primaryBotStatus?: boolean },
): Promise<ClientCard | null> {
  const [client] = await selectClients({ limit: 1 }, { id });
  if (!client) return null;
  const s = sql();
  const [messages, leads, notes, events, payments, botReachability] = await Promise.all([
    s<ClientMessage[]>`SELECT id::text, direction, text, media, author, delivered, created_at
      FROM client_messages WHERE client_id = ${id} ORDER BY created_at DESC LIMIT 1000`,
    s<DBLead[]>`SELECT * FROM leads WHERE client_id = ${id} ORDER BY created_at DESC LIMIT 500`,
    s<
      ClientNote[]
    >`SELECT id, text, author, created_at FROM client_notes WHERE client_id = ${id} ORDER BY created_at DESC`,
    s<
      ClientEvent[]
    >`SELECT id::text, kind, summary, actor, created_at FROM client_events WHERE client_id = ${id} ORDER BY created_at DESC LIMIT 500`,
    paymentsOf(client.tg_user_id ? Number(client.tg_user_id) : null),
    options?.primaryBotStatus ? cardBotReachability(client) : undefined,
  ]);
  const tasks = await s<ClientTask[]>`
    SELECT id, text, due_at, author, assignee_id, done_at,
      (done_at IS NULL AND due_at < now()) AS overdue
      FROM client_tasks WHERE client_id = ${id}
    ORDER BY done_at IS NOT NULL, due_at ASC LIMIT 200`;
  const duplicates = await findDuplicates(client);
  return {
    client,
    ...(botReachability === undefined ? {} : { botReachability }),
    tasks,
    duplicates,
    messages: messages.reverse(),
    leads,
    notes,
    events,
    payments,
  };
}

export type ClientPatch = Partial<{
  display_name: string;
  first_name: string | null;
  last_name: string | null;
  tg_username: string | null;
  phones: string[];
  emails: string[];
  city: string;
  locale: string | null;
  status: ClientStatus;
  tags: string[];
  manager: string;
  source: string;
  preferred_contact: string;
  about: string;
  notify_status: boolean;
  notify_news: boolean;
  /** YYYY-MM-DD, or null to clear. */
  birthday: string | null;
}>;

const PATCH_LABEL: Record<keyof ClientPatch, string> = {
  display_name: "имя",
  first_name: "имя в Telegram",
  last_name: "фамилия",
  tg_username: "@username",
  phones: "телефоны",
  emails: "e-mail",
  city: "город",
  locale: "язык",
  status: "статус",
  tags: "теги",
  manager: "менеджер",
  source: "источник",
  preferred_contact: "способ связи",
  about: "пожелания",
  notify_status: "уведомления о заявках",
  notify_news: "новости",
  birthday: "день рождения",
};

export function cleanPatch(p: ClientPatch): ClientPatch {
  const out: ClientPatch = { ...p };
  if (out.phones) out.phones = uniq(out.phones.map((x) => normPhone(x) ?? x.trim()));
  if (out.emails) out.emails = uniq(out.emails.map((x) => normEmail(x) ?? x.trim()));
  if (out.tags) out.tags = uniq(out.tags.map((x) => x.trim()));
  if (out.tg_username !== undefined)
    out.tg_username = out.tg_username
      ? (normUsername(out.tg_username) ?? out.tg_username.replace(/^@/, ""))
      : null;
  if (out.birthday !== undefined)
    out.birthday = out.birthday && /^\d{4}-\d{2}-\d{2}$/.test(out.birthday) ? out.birthday : null;
  return out;
}

export async function updateClient(
  id: string,
  patch: ClientPatch,
  actor: string,
  kind: "edit" | "self_edit" = "edit",
): Promise<void> {
  await ensureCrmSchema();
  const clean = cleanPatch(patch);
  const cols = Object.keys(clean).filter((k) => k in PATCH_LABEL) as (keyof ClientPatch)[];
  if (!cols.length) return;
  await sql().begin(async (tx) => {
    const [current] = await tx<DBClient[]>`SELECT * FROM clients WHERE id = ${id} FOR UPDATE`;
    if (!current) throw new Error("Клиент не найден");
    const changed = cols.filter((col) => {
      const next = clean[col];
      const previous = current[col];
      return Array.isArray(next) && Array.isArray(previous)
        ? JSON.stringify(next) !== JSON.stringify(previous)
        : next !== previous;
    });
    if (!changed.length) return;
    await tx`UPDATE clients SET ${tx(clean as Record<string, unknown>, ...changed)}, updated_at = now() WHERE id = ${id}`;
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    for (const col of changed) {
      before[col] = current[col];
      after[col] = clean[col];
    }
    await tx`INSERT INTO client_versions ${tx({ client_id: id, before: tx.json(before as never), after: tx.json(after as never), actor })}`;
    const what =
      clean.status && changed.length === 1
        ? `Статус: ${CLIENT_STATUSES.find((x) => x.value === clean.status)?.label ?? clean.status}`
        : `Изменено: ${changed.map((c) => PATCH_LABEL[c]).join(", ")}`;
    await tx`INSERT INTO client_events ${tx({ client_id: id, kind, summary: what, actor })}`;
  });
}

export async function addNote(clientId: string, text: string, author: string): Promise<void> {
  await ensureCrmSchema();
  await sql().begin(async (tx) => {
    const [client] = await tx<
      { id: string }[]
    >`SELECT id FROM clients WHERE id = ${clientId} FOR UPDATE`;
    if (!client) throw new Error("Клиент не найден");
    const note = text.slice(0, 5000);
    await tx`INSERT INTO client_notes ${tx({ client_id: clientId, text: note, author })}`;
    await tx`UPDATE clients SET updated_at = now() WHERE id = ${clientId}`;
    await tx`INSERT INTO client_events ${tx({ client_id: clientId, kind: "note", summary: `Внутренняя заметка: ${note.slice(0, 200)}`, actor: author })}`;
  });
}

export async function deleteNote(noteId: string): Promise<void> {
  await ensureCrmSchema();
  await sql()`DELETE FROM client_notes WHERE id = ${noteId}`;
}

/**
 * Erase a client: the card, notes, history and every request they sent.
 * Payment records of the paid catalogue are kept (accounting) but stay
 * without a card. Returns how many requests were deleted.
 */
export async function eraseClient(id: string): Promise<number> {
  await ensureCrmSchema();
  return await sql().begin(async (tx) => {
    const [c] = await tx<
      { tg_user_id: number | null }[]
    >`SELECT tg_user_id FROM clients WHERE id = ${id}`;
    if (!c) return 0;
    const leads = c.tg_user_id
      ? await tx`DELETE FROM leads WHERE client_id = ${id} OR tg_user_id = ${c.tg_user_id} RETURNING id`
      : await tx`DELETE FROM leads WHERE client_id = ${id} RETURNING id`;
    await tx`DELETE FROM clients WHERE id = ${id}`;
    return leads.length;
  });
}

export async function clientTgUserId(id: string): Promise<number | null> {
  await ensureCrmSchema();
  const [r] = await sql()<
    { tg_user_id: string | number | null }[]
  >`SELECT tg_user_id FROM clients WHERE id = ${id}`;
  return r?.tg_user_id ? Number(r.tg_user_id) : null;
}

export async function findClientIdByTg(tgUserId: number): Promise<string | null> {
  await ensureCrmSchema();
  const [r] = await sql()<{ id: string }[]>`SELECT id FROM clients WHERE tg_user_id = ${tgUserId}`;
  return r?.id ?? null;
}

export type AuditRow = {
  id: string;
  actor: string;
  action: string;
  details: string;
  created_at: string;
};

export async function listAudit(limit = 100): Promise<AuditRow[]> {
  await ensureCrmSchema();
  return await sql()<AuditRow[]>`
    SELECT id::text, actor, action, details, created_at FROM crm_audit
    ORDER BY created_at DESC LIMIT ${limit}`;
}

// ---------- export / import ----------

export const EXPORT_COLUMNS = [
  "ID клиента",
  "Telegram ID",
  "Telegram @",
  "Имя",
  "Фамилия",
  "Как обращаться",
  "Телефоны",
  "Email",
  "Город",
  "Язык",
  "Статус",
  "Доступ",
  "Теги",
  "Менеджер",
  "Источник",
  "Способ связи",
  "Пожелания",
  "День рождения",
  "Заявок всего",
  "Открытых заявок",
  "Последняя заявка",
  "Оплачено, звёзд",
  "Закрытый каталог до",
  "Согласие на обработку",
  "Первый визит",
  "Последняя активность",
  "Запустил бота",
  "Остановил бота",
  "Открытий приложения",
  "Сохранённые анкеты",
  "Заметки менеджера",
] as const;

const fmtDate = (v: string | Date | null | undefined) => {
  if (!v) return "";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 16).replace("T", " ");
};

/** Keep admin exports inert when opened in spreadsheet software. */
export function safeSpreadsheetCell(value: string): string {
  return /^\s*[=+\-@]/.test(value) ? `'${value}` : value;
}

/** Cards matching a filter, for exports in other formats (vCard). */
export async function clientsMatching(
  f: ClientFilter,
  options?: OperatorEvidenceOptions,
): Promise<ClientRow[]> {
  await ensureCrmSchema();
  return selectClients({ ...f, limit: 20000, offset: 0 }, undefined, options);
}

export async function exportClients(
  f: ClientFilter,
  options?: OperatorEvidenceOptions,
): Promise<{ header: string[]; rows: string[][] }> {
  const list = await selectClients({ ...f, limit: 20000, offset: 0 }, undefined, options);
  const ids = list.map((c) => c.id);
  const notes = ids.length
    ? await sql()<{ client_id: string; text: string; created_at: string }[]>`
        SELECT client_id, text, created_at FROM client_notes
        WHERE client_id IN ${sql()(ids)} ORDER BY created_at ASC`
    : [];
  const byClient = new Map<string, string[]>();
  for (const n of notes) {
    const arr = byClient.get(n.client_id) ?? [];
    arr.push(n.text);
    byClient.set(n.client_id, arr);
  }
  const label = (st: string) => CLIENT_STATUSES.find((x) => x.value === st)?.label ?? st;
  const rows = list.map((c) =>
    [
      c.id,
      c.tg_user_id ? String(c.tg_user_id) : "",
      c.tg_username ? `@${c.tg_username}` : "",
      c.first_name ?? "",
      c.last_name ?? "",
      c.display_name,
      c.phones.join(", "),
      c.emails.join(", "),
      c.city,
      c.locale ?? c.language_code ?? "",
      label(c.status),
      options?.primaryBotStatus
        ? OPERATOR_ACCESS_LABEL[ACCESS_BY_EVIDENCE[c.botReachability ?? "unknown"]]
        : ACCESS_LABEL[clientAccess(c)],
      c.tags.join(", "),
      c.manager,
      c.source,
      c.preferred_contact,
      c.about,
      c.birthday ? new Date(c.birthday).toISOString().slice(0, 10) : "",
      String(c.leads_total),
      String(c.leads_open),
      fmtDate(c.last_lead_at),
      String(c.stars_total || ""),
      fmtDate(c.member_until),
      fmtDate(c.consent_at),
      fmtDate(c.first_seen_at),
      fmtDate(c.last_seen_at),
      fmtDate(c.bot_started_at),
      fmtDate(options?.primaryBotStatus ? c.primaryBotBlockedAt : c.bot_blocked_at),
      String(c.app_opens),
      String(c.favorites.length || ""),
      (byClient.get(c.id) ?? []).join("\n---\n"),
    ].map(safeSpreadsheetCell),
  );
  const header = EXPORT_COLUMNS.map((label) => {
    if (!options?.primaryBotStatus) return label;
    if (label === "Запустил бота") return "Запуск бота (историческая отметка)";
    if (label === "Остановил бота") return "Блокировка основного бота";
    return label;
  });
  return { header, rows };
}

type ImportField =
  | "id"
  | "tg_user_id"
  | "tg_username"
  | "first_name"
  | "last_name"
  | "display_name"
  | "phones"
  | "emails"
  | "city"
  | "locale"
  | "status"
  | "tags"
  | "manager"
  | "source"
  | "preferred_contact"
  | "about"
  | "consent_at"
  | "birthday"
  | "note";

const HEADER_ALIASES: Record<ImportField, string[]> = {
  id: ["id клиента", "client id", "id"],
  tg_user_id: ["telegram id", "tg id", "tg_user_id", "telegram_id", "айди телеграм"],
  tg_username: [
    "telegram @",
    "telegram",
    "username",
    "tg username",
    "ник",
    "юзернейм",
    "логин telegram",
  ],
  first_name: ["имя", "first name", "first_name"],
  last_name: ["фамилия", "last name", "last_name"],
  display_name: ["как обращаться", "фио", "name", "клиент", "display name"],
  phones: ["телефоны", "телефон", "phone", "phones", "whatsapp", "мобильный"],
  emails: ["email", "e-mail", "почта", "emails", "эл. почта"],
  city: ["город", "city"],
  locale: ["язык", "language", "locale"],
  status: ["статус", "status"],
  tags: ["теги", "метки", "tags"],
  manager: ["менеджер", "manager", "ответственный"],
  source: ["источник", "source"],
  preferred_contact: ["способ связи", "preferred contact", "связь"],
  about: ["пожелания", "о себе", "about", "предпочтения"],
  consent_at: ["согласие на обработку", "согласие", "consent"],
  birthday: ["день рождения", "дата рождения", "birthday", "date of birth", "др"],
  note: ["заметки менеджера", "заметка", "заметки", "комментарий", "note", "notes"],
};

const normHeader = (h: string) => h.trim().toLowerCase().replace(/\s+/g, " ").replace(/[:*]/g, "");

/** Which column holds which field. Unknown columns are ignored. */
export function mapHeader(header: string[]): Partial<Record<ImportField, number>> {
  const out: Partial<Record<ImportField, number>> = {};
  header.forEach((h, i) => {
    const n = normHeader(h);
    for (const [field, names] of Object.entries(HEADER_ALIASES) as [ImportField, string[]][]) {
      if (out[field] === undefined && names.includes(n)) {
        out[field] = i;
        break;
      }
    }
  });
  return out;
}

export type ImportRecord = {
  line: number;
  id?: string;
  tg_user_id?: number;
  tg_username?: string;
  first_name?: string;
  last_name?: string;
  display_name?: string;
  phones: string[];
  emails: string[];
  city?: string;
  locale?: string;
  status?: ClientStatus;
  tags?: string[];
  manager?: string;
  source?: string;
  preferred_contact?: string;
  about?: string;
  consent_at?: string;
  birthday?: string;
  note?: string;
};

/** "1990-05-31", "31.05.1990" or "31/05/1990" → "1990-05-31". */
export function parseBirthday(v: string): string | null {
  const t = v.trim();
  let y: number, m: number, d: number;
  let r = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t);
  if (r) [y, m, d] = [Number(r[1]), Number(r[2]), Number(r[3])];
  else if ((r = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(t)))
    [d, m, y] = [Number(r[1]), Number(r[2]), Number(r[3])];
  else return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d || y < 1900) return null;
  return dt.toISOString().slice(0, 10);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Turn sheet rows into records; rows that can't identify anyone become errors. */
export function parseImportRows(
  header: string[],
  rows: string[][],
): { records: ImportRecord[]; errors: { line: number; error: string }[] } {
  const map = mapHeader(header);
  const records: ImportRecord[] = [];
  const errors: { line: number; error: string }[] = [];
  if (Object.keys(map).length === 0) {
    errors.push({ line: 1, error: "Не нашёл знакомых колонок. Возьмите шапку из экспорта." });
    return { records, errors };
  }
  rows.forEach((r, i) => {
    const line = i + 2;
    const get = (f: ImportField) => {
      const idx = map[f];
      return idx === undefined ? "" : String(r[idx] ?? "").trim();
    };
    const rec: ImportRecord = { line, phones: [], emails: [] };
    const id = get("id");
    if (id && UUID_RE.test(id)) rec.id = id.toLowerCase();
    const tg = get("tg_user_id").replace(/\.0+$/, "");
    if (tg) {
      const n = Number(tg);
      if (!Number.isSafeInteger(n) || n <= 0) {
        errors.push({ line, error: `Telegram ID «${tg}» — не число` });
        return;
      }
      rec.tg_user_id = n;
    }
    const user = normUsername(get("tg_username"));
    if (user) rec.tg_username = user;
    for (const f of [
      "first_name",
      "last_name",
      "display_name",
      "city",
      "locale",
      "manager",
      "source",
      "preferred_contact",
      "about",
      "note",
    ] as const) {
      const v = get(f);
      if (v) rec[f] = v;
    }
    rec.phones = uniq(splitList(get("phones")).map((p) => normPhone(p) ?? p));
    rec.emails = uniq(splitList(get("emails")).map((e) => normEmail(e) ?? e));
    const st = get("status");
    if (st) {
      const v = statusFromText(st);
      if (!v) {
        errors.push({ line, error: `Неизвестный статус «${st}»` });
        return;
      }
      rec.status = v;
    }
    const tags = splitList(get("tags"));
    if (tags.length) rec.tags = tags;
    const consent = get("consent_at");
    if (consent) {
      const d = new Date(consent.replace(" ", "T"));
      if (!Number.isNaN(d.getTime())) rec.consent_at = d.toISOString();
    }
    const bday = parseBirthday(get("birthday"));
    if (bday) rec.birthday = bday;
    const identifies =
      rec.id ||
      rec.tg_user_id ||
      rec.tg_username ||
      rec.phones.length ||
      rec.emails.length ||
      rec.display_name ||
      rec.first_name;
    if (!identifies) {
      if (r.some((c) => String(c ?? "").trim()))
        errors.push({ line, error: "Нет ни имени, ни контакта" });
      return;
    }
    records.push(rec);
  });
  return { records, errors };
}

async function matchRecord(rec: ImportRecord, untrusted: boolean): Promise<string | null> {
  const s = sql();
  if (rec.tg_user_id) {
    const [r] = await s<
      { id: string }[]
    >`SELECT id FROM clients WHERE tg_user_id = ${rec.tg_user_id}`;
    if (r) return r.id;
  }
  if (rec.id && !untrusted) {
    const [r] = await s<{ id: string }[]>`SELECT id FROM clients WHERE id = ${rec.id}`;
    if (r) return r.id;
  }
  const phone = rec.phones.map((p) => normPhone(p)).find(Boolean) ?? null;
  const email = rec.emails.map((e) => normEmail(e)).find(Boolean) ?? null;
  const username = rec.tg_username?.replace(/^@/, "").toLowerCase() || null;
  // A third-party list never lands on a card a guest signed in to: a typed
  // phone or e-mail proves nothing about who that guest is.
  return await findClientByContacts({ username, phone, email }, { typedOnly: untrusted });
}

// Card fields an untrusted list may only fill in, never overwrite.
const UNTRUSTED_FILL_ONLY = new Set([
  "tg_username",
  "first_name",
  "last_name",
  "display_name",
  "city",
  "locale",
  "source",
]);

export type ImportResult = {
  created: number;
  updated: number;
  errors: { line: number; error: string }[];
  dryRun: boolean;
};

/**
 * Add or update clients from a sheet. Existing cards are found by Telegram ID,
 * card ID, @username, phone or e-mail; filled cells overwrite, empty cells
 * keep what is there; phones, e-mails and tags are merged.
 */
export async function importClients(
  header: string[],
  rows: string[][],
  opts: {
    dryRun: boolean;
    actor: string;
    /**
     * A list from outside (the marketing quarantine): it only matches typed
     * cards, fills empty fields and never sets status, manager, consent or
     * notes on an existing card.
     */
    untrusted?: boolean;
  },
): Promise<ImportResult> {
  const untrusted = opts.untrusted === true;
  await ensureCrmSchema();
  const { records, errors } = parseImportRows(header, rows.slice(0, 20000));
  let created = 0;
  let updated = 0;
  const s = sql();
  const onStopList = await stopListChecker();
  for (const rec of records) {
    try {
      if (onStopList && (await onStopList(rec))) {
        errors.push({
          line: rec.line,
          error: "В стоп-листе: человек отказался или просил удалить данные",
        });
        continue;
      }
      const existing = await matchRecord(rec, untrusted);
      let current: Record<string, unknown> | null = null;
      if (existing) {
        [current] = await s<
          Record<string, unknown>[]
        >`SELECT * FROM clients WHERE id = ${existing}`;
        // A phone or e-mail that matches someone else's Telegram card must not
        // rebind that card (and its requests and history) to another account.
        const bound = current?.tg_user_id != null ? Number(current.tg_user_id) : null;
        if (bound !== null && rec.tg_user_id && bound !== rec.tg_user_id) {
          errors.push({
            line: rec.line,
            error: "Контакт уже принадлежит другому клиенту с Telegram: строка пропущена",
          });
          continue;
        }
      }
      if (opts.dryRun) {
        if (existing) updated++;
        else created++;
        continue;
      }
      let id = existing;
      if (!id) {
        const [row] = await s<{ id: string }[]>`
          INSERT INTO clients ${s({
            tg_user_id: rec.tg_user_id ?? null,
            display_name:
              rec.display_name ?? [rec.first_name, rec.last_name].filter(Boolean).join(" "),
            source: rec.source ?? "импорт",
          })} RETURNING id`;
        id = row.id;
        created++;
        await addEvent(id, "import", "Добавлен импортом", opts.actor);
      } else {
        updated++;
        await addEvent(id, "import", "Обновлён импортом", opts.actor);
      }
      const set: Record<string, unknown> = {};
      for (const f of [
        "tg_username",
        "first_name",
        "last_name",
        "display_name",
        "city",
        "locale",
        "status",
        "manager",
        "source",
        "preferred_contact",
        "about",
        "consent_at",
        "birthday",
      ] as const) {
        if (rec[f] === undefined) continue;
        if (untrusted && current) {
          if (!UNTRUSTED_FILL_ONLY.has(f)) continue;
          const was = current[f];
          if (was !== null && was !== undefined && String(was).trim() !== "") continue;
        }
        set[f] = rec[f];
      }
      if (rec.tg_user_id && current?.tg_user_id == null) set.tg_user_id = rec.tg_user_id;
      if (rec.tags && !(untrusted && current)) set.tags = rec.tags;
      if (Object.keys(set).length)
        await s`UPDATE clients SET ${s(set, ...Object.keys(set))}, updated_at = now() WHERE id = ${id}`;
      if (rec.phones.length || rec.emails.length)
        await s`UPDATE clients SET
            phones = ARRAY(SELECT DISTINCT unnest(phones || ${rec.phones}::text[])),
            emails = ARRAY(SELECT DISTINCT unnest(emails || ${rec.emails}::text[]))
          WHERE id = ${id}`;
      if (rec.note && !(untrusted && current)) {
        for (const text of rec.note
          .split(/\n---\n/)
          .map((x) => x.trim())
          .filter(Boolean)) {
          const [dup] = await s<{ n: number }[]>`
            SELECT COUNT(*)::int AS n FROM client_notes WHERE client_id = ${id} AND text = ${text}`;
          if (!dup.n) await addNote(id, text, `${opts.actor} (импорт)`);
        }
      }
    } catch (e) {
      const msg = (e as Error).message || "ошибка";
      errors.push({
        line: rec.line,
        error: /unique/i.test(msg)
          ? "Этот Telegram ID уже есть у другого клиента"
          : msg.slice(0, 200),
      });
    }
  }
  return { created, updated, errors: errors.slice(0, 200), dryRun: opts.dryRun };
}

/**
 * Rows whose Telegram ID, phone or e-mail is on the marketing stop list
 * (erased at their request, complaint, forbidden list…) are not imported
 * back. null when the module was never set up (no keys or no stop list).
 */
async function stopListChecker(): Promise<((rec: ImportRecord) => Promise<boolean>) | null> {
  // Honoured whether or not the module is switched on right now: someone who
  // asked to be erased must not come back with an import made after the
  // owner switched the module off.
  const { identityHash, piiKeysReady } = await import("./marketing/pii");
  if (!piiKeysReady()) return null;
  const s = sql();
  const [t] = await s<{ t: string | null }[]>`SELECT to_regclass('mkt_suppression')::text AS t`;
  if (!t?.t) return null;
  return async (rec) => {
    const pairs: [string, Buffer][] = [];
    const add = (kind: "tg_user_id" | "phone" | "email", raw: string | number) => {
      const h = identityHash(kind, raw);
      if (h) pairs.push([kind, h]);
    };
    if (rec.tg_user_id) add("tg_user_id", rec.tg_user_id);
    rec.phones.forEach((p) => add("phone", p));
    rec.emails.forEach((e) => add("email", e));
    if (!pairs.length) return false;
    // Matched on the (kind, value_hash) primary key: a 20k-row import against
    // a long stop list used to be a full scan per row.
    const [hit] = await s`
      SELECT 1 FROM mkt_suppression
      WHERE (kind, value_hash) IN (
        SELECT k, decode(h, 'hex')
        FROM unnest(${pairs.map((p) => p[0])}::text[], ${pairs.map((p) => p[1].toString("hex"))}::text[]) AS t(k, h))
      LIMIT 1`;
    return !!hit;
  };
}

// ---------- the client's own profile ----------

export type MyProfile = {
  client: DBClient;
  leads: Pick<
    DBLead,
    | "id"
    | "profile_id"
    | "profile_name"
    | "city"
    | "date"
    | "duration"
    | "status"
    | "outcome"
    | "created_at"
  >[];
  payments: ClientPayment[];
  memberUntil: string | null;
  access: { scope: string; expires_at: string }[];
  manualOrders: MyManualOrder[];
  messages: ClientMessage[];
  pendingReplies: number;
  activity: MyActivity[];
};

export type MyManualOrder = {
  id: string;
  plan: string;
  scope: string;
  method: string;
  amount: string;
  status: "pending" | "paid" | "rejected" | "expired";
  expires_at: string;
  created_at: string;
};

export type MyActivity = {
  id: string;
  kind: "request" | "message" | "stars_payment" | "manual_payment";
  created_at: string;
  label: string;
  detail: string;
  status: string | null;
  unread: boolean;
};

/** Build the client-safe activity stream used by the member centre. */
export function buildMemberActivity(input: {
  leads: MyProfile["leads"];
  messages: ClientMessage[];
  payments: ClientPayment[];
  manualOrders: MyManualOrder[];
}): MyActivity[] {
  const items: MyActivity[] = [
    ...input.leads.map((lead) => ({
      id: `lead:${lead.id}`,
      kind: "request" as const,
      created_at: lead.created_at,
      label: lead.profile_name || lead.city || "Запрос",
      detail: [lead.date, lead.duration].filter(Boolean).join(" · "),
      status: lead.status,
      unread: false,
    })),
    ...input.messages.map((message) => ({
      id: `message:${message.id}`,
      kind: "message" as const,
      created_at: message.created_at,
      label: message.direction === "out" ? "Сообщение менеджера" : "Ваше сообщение",
      detail: message.text || (message.media ? "Медиафайл" : ""),
      status: message.direction,
      unread: message.direction === "out" && !message.delivered,
    })),
    ...input.payments.map((payment, index) => ({
      id: `stars:${payment.created_at}:${index}`,
      kind: "stars_payment" as const,
      created_at: payment.created_at,
      label: "Оплата доступа Stars",
      detail: `${payment.days} дн. · ${payment.stars} Stars`,
      status: payment.status,
      unread: false,
    })),
    ...input.manualOrders.map((order) => ({
      id: `manual:${order.id}`,
      kind: "manual_payment" as const,
      created_at: order.created_at,
      label: "Заявка на ручную оплату",
      detail: `${order.method.toUpperCase()} · ${order.amount}`,
      status: order.status,
      unread: false,
    })),
  ];
  return items.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)).slice(0, 40);
}

export async function getMyProfile(u: TgProfile): Promise<MyProfile> {
  const id = await upsertTelegramClient(u, "приложение");
  const s = sql();
  const [client] = await s<DBClient[]>`SELECT * FROM clients WHERE id = ${id}`;
  const leads = await s<MyProfile["leads"]>`
    SELECT id, profile_id, profile_name, city, date, duration, status, outcome, created_at FROM leads
    WHERE client_id = ${id} OR tg_user_id = ${u.id}
    ORDER BY created_at DESC LIMIT 100`;
  const payments = await paymentsOf(u.id);
  let memberUntil: string | null = null;
  let access: MyProfile["access"] = [];
  let manualOrders: MyManualOrder[] = [];
  if (await hasClubTables()) {
    const [m] = await s<{ expires_at: string }[]>`
      SELECT MAX(expires_at) AS expires_at FROM club_access WHERE tg_user_id = ${u.id}`;
    memberUntil = m?.expires_at ?? null;
    access = await s<MyProfile["access"]>`
      SELECT scope, expires_at FROM club_access
      WHERE tg_user_id = ${u.id} AND expires_at > now()
      ORDER BY (scope = 'all') DESC, expires_at DESC`;
  }
  if (await hasManualOrdersTable()) {
    manualOrders = await s<MyManualOrder[]>`
      SELECT id::text, plan, scope, method, amount, status, expires_at, created_at
      FROM club_manual_orders WHERE tg_user_id = ${u.id}
      ORDER BY created_at DESC LIMIT 20`;
  }
  const messages = await s<ClientMessage[]>`
    SELECT id::text, direction, text, media, author, delivered, created_at
    FROM client_messages WHERE client_id = ${id}
    ORDER BY created_at DESC LIMIT 50`;
  const [pending] = await s<{ count: number }[]>`
    SELECT COUNT(*)::int AS count FROM client_messages
    WHERE client_id = ${id} AND direction = 'in' AND read_at IS NULL`;
  const orderedMessages = messages.reverse();
  return {
    client,
    leads,
    payments,
    memberUntil,
    access,
    manualOrders,
    messages: orderedMessages,
    pendingReplies: pending?.count ?? 0,
    activity: buildMemberActivity({ leads, messages: orderedMessages, payments, manualOrders }),
  };
}

export async function setFavorites(u: TgProfile, ids: string[]): Promise<void> {
  const id = await upsertTelegramClient(u, "приложение");
  const s = sql();
  const clean = uniq(ids.filter((x) => UUID_RE.test(x))).slice(0, 100);
  const [before] = await s<
    { favorites: string[] }[]
  >`SELECT favorites FROM clients WHERE id = ${id}`;
  await s`UPDATE clients SET favorites = ${clean}, updated_at = now() WHERE id = ${id}`;
  const added = clean.filter((x) => !before?.favorites.includes(x));
  if (added.length) {
    const names = await s<{ name: string }[]>`SELECT name FROM profiles WHERE id IN ${s(added)}`;
    await addEvent(
      id,
      "favorite",
      `Сохранил анкету: ${names.map((n) => n.name).join(", ") || "—"}`,
    );
  }
}

// ---------- retention ----------

/**
 * Clients with no activity for `days` and nothing open (no open request, no
 * active catalogue access) are erased. 0 = keep forever.
 */
export async function purgeInactiveClients(days: number): Promise<number> {
  if (!days) return 0;
  await ensureCrmSchema();
  const s = sql();
  const club = await hasClubTables();
  const rows = await s<{ id: string }[]>`
    SELECT c.id FROM clients c
    WHERE c.last_seen_at < now() - make_interval(days => ${days}::int)
      AND NOT EXISTS (SELECT 1 FROM leads WHERE client_id = c.id AND status <> 'closed')
      ${club ? s`AND NOT EXISTS (SELECT 1 FROM club_access m WHERE m.tg_user_id = c.tg_user_id AND m.expires_at > now())` : s``}
    LIMIT 1000`;
  for (const r of rows) await eraseClient(r.id);
  return rows.length;
}

export const CLIENT_RETENTION_KEY = "client_retention_days";

let retentionTimer: ReturnType<typeof setInterval> | undefined;

/** Daily sweep driven by the admin setting (read each time, so changes apply). */
export function startClientRetention(): void {
  if (retentionTimer || !dbAvailable()) return;
  const sweep = async () => {
    try {
      await withDistributedJobLock("job:client-retention", async () => {
        const days = Math.floor(Number((await getSettings())[CLIENT_RETENTION_KEY] || 0));
        if (days > 0) {
          const n = await purgeInactiveClients(days);
          if (n) console.log(`[crm] erased ${n} client(s) inactive for more than ${days} days`);
        }
        noteJob("client-retention");
      });
    } catch (e) {
      noteJob("client-retention", e);
      console.error("[crm] retention sweep failed:", e);
    }
  };
  setTimeout(() => void sweep(), 60_000).unref?.();
  retentionTimer = setInterval(() => void sweep(), 24 * 60 * 60 * 1000);
  retentionTimer.unref?.();
}

// ---------- tasks & reminders ----------

export async function addTask(
  clientId: string,
  t: { id?: string; text: string; dueAt: Date; author: string; assigneeId: number | null },
): Promise<string | null> {
  await ensureCrmSchema();
  return await sql().begin(async (tx) => {
    const [client] = await tx<
      { id: string }[]
    >`SELECT id FROM clients WHERE id = ${clientId} FOR UPDATE`;
    if (!client) throw new Error("Клиент не найден");
    const [task] = await tx<{ id: string }[]>`
      INSERT INTO client_tasks ${tx({
        ...(t.id ? { id: t.id } : {}),
        client_id: clientId,
        text: t.text.slice(0, 1000),
        due_at: t.dueAt,
        author: t.author,
        assignee_id: t.assigneeId,
      })}
      ON CONFLICT (id) DO NOTHING
      RETURNING id`;
    if (!task) return null;
    await tx`UPDATE clients SET updated_at = now() WHERE id = ${clientId}`;
    await tx`INSERT INTO client_events ${tx({ client_id: clientId, kind: "task", summary: `Задача: ${t.text.slice(0, 200)}`, actor: t.author })}`;
    return task.id;
  });
}

export async function setTaskDone(taskId: string, done: boolean, actor: string): Promise<void> {
  await ensureCrmSchema();
  await sql().begin(async (tx) => {
    const [t] = await tx<{ client_id: string; text: string; changed: boolean }[]>`
      UPDATE client_tasks SET done_at = ${done ? new Date() : null}
      WHERE id = ${taskId} AND ${done ? tx`done_at IS NULL` : tx`done_at IS NOT NULL`}
      RETURNING client_id, text, TRUE AS changed`;
    if (!t) return;
    await tx`UPDATE clients SET updated_at = now() WHERE id = ${t.client_id}`;
    await tx`INSERT INTO client_events ${tx({ client_id: t.client_id, kind: done ? "task_done" : "task_reopened", summary: `${done ? "Выполнено" : "Возобновлено"}: ${t.text.slice(0, 200)}`, actor })}`;
  });
}

export async function deleteTask(taskId: string): Promise<void> {
  await ensureCrmSchema();
  await sql()`DELETE FROM client_tasks WHERE id = ${taskId}`;
}

export type DueTask = {
  id: string;
  client_id: string;
  text: string;
  assignee_id: number | null;
  display_name: string;
  tg_username: string | null;
};

/** Tasks whose time has come and nobody was reminded yet (marks them reminded). */
export async function takeDueTasks(): Promise<DueTask[]> {
  await ensureCrmSchema();
  return await sql()<DueTask[]>`
    UPDATE client_tasks t SET notified_at = now()
    FROM clients c
    WHERE c.id = t.client_id AND t.done_at IS NULL AND t.notified_at IS NULL AND t.due_at <= now()
    RETURNING t.id, t.client_id, t.text, t.assignee_id, c.display_name, c.tg_username`;
}

// ---------- duplicates & merge ----------

async function findDuplicates(c: ClientRow): Promise<DuplicateHint[]> {
  const s = sql();
  const user = c.tg_username?.toLowerCase() ?? null;
  return await s<DuplicateHint[]>`
    SELECT id, display_name, last_seen_at,
      CASE
        WHEN ${user}::text IS NOT NULL AND lower(tg_username) = ${user} THEN 'тот же @username'
        WHEN phones && ${c.phones}::text[] THEN 'тот же телефон'
        ELSE 'тот же e-mail'
      END AS reason
    FROM clients
    WHERE id <> ${c.id} AND (
      (${user}::text IS NOT NULL AND lower(tg_username) = ${user})
      OR (cardinality(${c.phones}::text[]) > 0 AND phones && ${c.phones}::text[])
      OR (cardinality(${c.emails}::text[]) > 0 AND emails && ${c.emails}::text[])
    )
    LIMIT 10`;
}

/**
 * Merge `sourceId` into `targetId`: requests, messages, history, notes and
 * tasks move over, contacts and tags are combined, empty fields are filled,
 * then the source card is removed.
 */
export async function mergeClients(
  targetId: string,
  sourceId: string,
  actor: string,
): Promise<void> {
  if (targetId === sourceId) throw new Error("Нельзя объединить клиента с самим собой");
  await ensureCrmSchema();
  await sql().begin(async (tx) => {
    const rows = await tx<
      DBClient[]
    >`SELECT * FROM clients WHERE id IN (${targetId}, ${sourceId}) FOR UPDATE`;
    const t = rows.find((r) => r.id === targetId);
    const src = rows.find((r) => r.id === sourceId);
    if (!t || !src) throw new Error("Клиент не найден");
    if (t.tg_user_id && src.tg_user_id && Number(t.tg_user_id) !== Number(src.tg_user_id))
      throw new Error("У обоих клиентов разные Telegram-аккаунты — это разные люди");
    for (const table of [
      "leads",
      "client_events",
      "client_notes",
      "client_messages",
      "client_tasks",
      "message_relay",
      "client_interest",
      "client_selections",
      "client_dates",
    ]) {
      await tx`UPDATE ${tx(table)} SET client_id = ${targetId} WHERE client_id = ${sourceId}`;
    }
    // Marketing history follows the person too: their first touch (deleted
    // with the card otherwise) and their consent decisions (a withdrawal
    // made on the merged-away card must still count).
    const [mkt] = await tx<{ touches: string | null; consent: string | null }[]>`
      SELECT to_regclass('mkt_source_touches')::text AS touches,
        to_regclass('mkt_consent_events')::text AS consent`;
    if (mkt?.touches) {
      await tx`UPDATE mkt_source_touches t SET client_id = ${targetId}
        WHERE t.client_id = ${sourceId} AND NOT EXISTS (
          SELECT 1 FROM mkt_source_touches o WHERE o.client_id = ${targetId}
            AND o.source_id = t.source_id AND o.surface = t.surface AND o.touched_at = t.touched_at)`;
    }
    if (mkt?.consent) {
      const { piiKeysReady, subjectHash } = await import("./marketing/pii");
      if (piiKeysReady()) {
        await tx`UPDATE mkt_consent_events SET client_id = ${targetId}, subject_hash = ${subjectHash(targetId)}
          WHERE client_id = ${sourceId} OR subject_hash = ${subjectHash(sourceId)}`;
      }
    }
    await tx`DELETE FROM clients WHERE id = ${sourceId}`;
    await tx`UPDATE clients SET
        tg_user_id = COALESCE(tg_user_id, ${src.tg_user_id}),
        tg_username = COALESCE(tg_username, ${src.tg_username}),
        first_name = COALESCE(first_name, ${src.first_name}),
        last_name = COALESCE(last_name, ${src.last_name}),
        display_name = CASE WHEN display_name = '' THEN ${src.display_name} ELSE display_name END,
        city = CASE WHEN city = '' THEN ${src.city} ELSE city END,
        about = CASE WHEN about = '' THEN ${src.about} ELSE about END,
        manager = CASE WHEN manager = '' THEN ${src.manager} ELSE manager END,
        manager_id = COALESCE(manager_id, ${src.manager_id}),
        birthday = COALESCE(birthday, ${src.birthday}),
        phones = ARRAY(SELECT DISTINCT unnest(phones || ${src.phones}::text[])),
        emails = ARRAY(SELECT DISTINCT unnest(emails || ${src.emails}::text[])),
        tags = ARRAY(SELECT DISTINCT unnest(tags || ${src.tags}::text[])),
        favorites = ARRAY(SELECT DISTINCT unnest(favorites || ${src.favorites}::text[])),
        consent_at = LEAST(consent_at, ${src.consent_at}),
        first_seen_at = LEAST(first_seen_at, ${src.first_seen_at}),
        last_seen_at = GREATEST(last_seen_at, ${src.last_seen_at}),
        app_opens = app_opens + ${src.app_opens},
        updated_at = now()
      WHERE id = ${targetId}`;
    // The marketing module's merge log (when its tables exist): who merged
    // which cards, so the decision can be traced later.
    const [mlog] = await tx<{ t: string | null }[]>`SELECT to_regclass('mkt_merge_log')::text AS t`;
    if (mlog?.t) {
      await tx`INSERT INTO mkt_merge_log (target_id, source_id, moved, actor)
        VALUES (${targetId}, ${sourceId}, ${tx.json({ source_tg: src.tg_user_id ? 1 : 0 })}, ${actor})`;
    }
    await tx`INSERT INTO client_events ${tx({
      client_id: targetId,
      kind: "merge",
      summary: `Объединён с карточкой «${src.display_name || src.tg_username || src.id.slice(0, 8)}»`,
      actor,
    })}`;
  });
}

// ---------- bulk ----------

export async function bulkUpdate(
  ids: string[],
  op: { status?: ClientStatus; addTag?: string; removeTag?: string; manager?: string },
  actor: string,
): Promise<number> {
  if (!ids.length) return 0;
  await ensureCrmSchema();
  const s = sql();
  let n = 0;
  if (op.status)
    n = (
      await s`UPDATE clients SET status = ${op.status}, updated_at = now() WHERE id IN ${s(ids)} RETURNING id`
    ).length;
  if (op.addTag)
    n = (
      await s`UPDATE clients SET tags = array_append(tags, ${op.addTag}), updated_at = now()
      WHERE id IN ${s(ids)} AND NOT (${op.addTag} = ANY(tags)) RETURNING id`
    ).length;
  if (op.removeTag)
    n = (
      await s`UPDATE clients SET tags = array_remove(tags, ${op.removeTag}), updated_at = now()
      WHERE id IN ${s(ids)} RETURNING id`
    ).length;
  if (op.manager !== undefined)
    n = (
      await s`UPDATE clients SET manager = ${op.manager}, updated_at = now() WHERE id IN ${s(ids)} RETURNING id`
    ).length;
  const what = op.status
    ? `Статус: ${CLIENT_STATUSES.find((x) => x.value === op.status)?.label}`
    : op.addTag
      ? `Добавлен тег «${op.addTag}»`
      : op.removeTag
        ? `Убран тег «${op.removeTag}»`
        : `Менеджер: ${op.manager || "—"}`;
  for (const id of ids) await addEvent(id, "edit", `${what} (массово)`, actor);
  return n;
}

// ---------- quick reply templates ----------

export const TEMPLATES_KEY = "crm_templates";

export function parseTemplates(raw: string | undefined): string[] {
  try {
    const v = JSON.parse(raw || "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string" && x.trim()).slice(0, 50) : [];
  } catch {
    return [];
  }
}

/** Until the owner edits the list: replies for each usual moment of a request. */
export const DEFAULT_TEMPLATES: string[] = [...DEFAULT_REPLY_TEMPLATES];

// ---------- responsible manager ----------

/**
 * Give a new client to the admin with the fewest clients (round robin).
 * With one admin everyone goes to them; without ADMIN_IDS nobody is assigned.
 */
async function autoAssign(clientId: string): Promise<void> {
  const ids = adminIdsWith("leads");
  if (!ids.length) return;
  const s = sql();
  const counts = await s<{ manager_id: number; n: number }[]>`
    SELECT manager_id, COUNT(*)::int AS n FROM clients
    WHERE manager_id IN ${s(ids)} GROUP BY manager_id`;
  const load = new Map(counts.map((c) => [Number(c.manager_id), c.n]));
  const pick = [...ids].sort((a, b) => (load.get(a) ?? 0) - (load.get(b) ?? 0))[0];
  await s`UPDATE clients SET manager_id = ${pick} WHERE id = ${clientId} AND manager_id IS NULL`;
}
