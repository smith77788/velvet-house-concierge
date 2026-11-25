import { dbAvailable, getSettings, sql } from "./db";
import { ensureCrmSchema, updateClient, type DBClient } from "./crm";
import { ensurePresenceSchema } from "./app-presence";
import { ensureVaultSchema } from "./business-vault";

// Contacts toolkit, ideas from Infragram's contacts hub rebuilt on our base:
//  - smart tags: rules over what the CRM already knows, kept in auto_tags;
//  - duplicates across the base with a confidence score, and «не дубль»;
//  - card versions with «вернуть как было»;
//  - vCard export.

export const SMART_TAGS_SETTING = "smart_tags";

export async function smartTagsEnabled(): Promise<boolean> {
  const s = await getSettings().catch(() => ({}) as Record<string, string>);
  return (s[SMART_TAGS_SETTING] ?? "").trim() !== "0";
}

/** Built-in rules: tag and what earns it. Order is the order shown. */
export const SMART_RULES = [
  { tag: "горячий", hint: "3+ захода в приложение за 7 дней и нет открытой заявки" },
  { tag: "открывал заявку", hint: "дошёл до формы заявки за 7 дней, но не отправил" },
  { tag: "выбирает", hint: "смотрел 5+ разных анкет за 7 дней" },
  { tag: "постоянный", hint: "2+ состоявшиеся заявки" },
  { tag: "вернуть", hint: "были состоявшиеся заявки, но не заходит 30+ дней" },
  { tag: "личный чат", hint: "переписывается с менеджером в личном Telegram" },
] as const;

/**
 * Recompute auto_tags for clients active in the last 120 days. Returns how
 * many cards changed. One statement; only changed rows are written.
 */
export async function applySmartTags(): Promise<number> {
  if (!dbAvailable()) return 0;
  await ensureCrmSchema();
  await ensurePresenceSchema();
  await ensureVaultSchema();
  if (!(await smartTagsEnabled())) {
    const off = await sql()`UPDATE clients SET auto_tags = '{}' WHERE cardinality(auto_tags) > 0
      RETURNING id`;
    return off.length;
  }
  const rows = await sql()`
    WITH f AS (
      SELECT c.id, c.auto_tags,
        (SELECT COUNT(*) FROM app_sessions a WHERE a.client_id = c.id
          AND a.started_at > now() - interval '7 days') AS visits7,
        EXISTS (SELECT 1 FROM app_sessions a WHERE a.client_id = c.id AND a.booking
          AND a.started_at > now() - interval '7 days'
          AND NOT EXISTS (SELECT 1 FROM leads l WHERE (l.client_id = c.id OR l.tg_user_id = c.tg_user_id)
            AND l.created_at > a.started_at)) AS booking_left,
        (SELECT COUNT(DISTINCT v) FROM app_sessions a, unnest(a.views) v WHERE a.client_id = c.id
          AND a.started_at > now() - interval '7 days') AS profiles7,
        (SELECT COUNT(*) FROM leads l WHERE (l.client_id = c.id OR l.tg_user_id = c.tg_user_id)
          AND l.status <> 'closed') AS open_leads,
        (SELECT COUNT(*) FROM leads l WHERE (l.client_id = c.id OR l.tg_user_id = c.tg_user_id)
          AND l.status = 'closed' AND l.outcome = 'done') AS done_leads,
        c.last_seen_at < now() - interval '30 days' AS away,
        EXISTS (SELECT 1 FROM business_messages b WHERE b.client_id = c.id) AS personal
      FROM clients c
      WHERE c.status <> 'blocked'
        AND (c.last_seen_at > now() - interval '120 days' OR cardinality(c.auto_tags) > 0
          OR EXISTS (SELECT 1 FROM leads l WHERE l.client_id = c.id AND l.outcome = 'done'))
    ), t AS (
      SELECT id, auto_tags, ARRAY_REMOVE(ARRAY[
        CASE WHEN visits7 >= 3 AND open_leads = 0 THEN 'горячий' END,
        CASE WHEN booking_left THEN 'открывал заявку' END,
        CASE WHEN profiles7 >= 5 THEN 'выбирает' END,
        CASE WHEN done_leads >= 2 THEN 'постоянный' END,
        CASE WHEN done_leads >= 1 AND away THEN 'вернуть' END,
        CASE WHEN personal THEN 'личный чат' END
      ], NULL)::text[] AS next
      FROM f
    )
    UPDATE clients c SET auto_tags = t.next
    FROM t WHERE c.id = t.id AND c.auto_tags IS DISTINCT FROM t.next
    RETURNING c.id`;
  return rows.length;
}

// ---------- duplicates ----------

/** Infragram's weights: how much one shared identifier says "same person". */
const WEIGHT = { phone: 0.3, username: 0.25, email: 0.25, name: 0.15 } as const;
export const MIN_CONFIDENCE = 0.25;

export function confidence(m: {
  phone: boolean;
  username: boolean;
  email: boolean;
  name: boolean;
  /** Both cards have different verified Telegram accounts. */
  twoAccounts: boolean;
}): number {
  let miss = 1;
  if (m.phone) miss *= 1 - WEIGHT.phone;
  if (m.username) miss *= 1 - WEIGHT.username;
  if (m.email) miss *= 1 - WEIGHT.email;
  if (m.name) miss *= 1 - WEIGHT.name;
  const c = 1 - miss;
  return Math.round((m.twoAccounts ? c / 2 : c) * 100) / 100;
}

export type DuplicatePair = {
  a: { id: string; name: string; username: string | null; lastSeenAt: string };
  b: { id: string; name: string; username: string | null; lastSeenAt: string };
  confidence: number;
  reasons: string[];
};

let _dupReady: Promise<void> | null = null;
function ensureDupSchema(): Promise<void> {
  _dupReady ??= (async () => {
    await ensureCrmSchema();
    await sql()`
      CREATE TABLE IF NOT EXISTS client_not_duplicates (
        a UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
        b UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
        actor TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (a, b)
      )
    `;
  })().catch((e) => {
    _dupReady = null;
    throw e;
  });
  return _dupReady;
}

/** Likely duplicate cards across the whole base, most certain first. */
export async function duplicatePairs(limit = 50): Promise<DuplicatePair[]> {
  if (!dbAvailable()) return [];
  await ensureDupSchema();
  const rows = await sql()<
    {
      a: string;
      b: string;
      a_name: string;
      b_name: string;
      a_user: string | null;
      b_user: string | null;
      a_seen: Date;
      b_seen: Date;
      phone: boolean;
      username: boolean;
      email: boolean;
      name: boolean;
      two_accounts: boolean;
    }[]
  >`
    WITH keys AS (
      SELECT id, 'u:' || lower(tg_username) AS k FROM clients WHERE tg_username IS NOT NULL AND tg_username <> ''
      UNION ALL SELECT id, 'p:' || p FROM clients, unnest(phones) p WHERE p <> ''
      UNION ALL SELECT id, 'e:' || lower(e) FROM clients, unnest(emails) e WHERE e <> ''
      UNION ALL SELECT id, 'n:' || lower(btrim(display_name)) FROM clients
        WHERE length(btrim(display_name)) >= 4
    ), groups AS (
      SELECT k, array_agg(id) AS ids FROM keys GROUP BY k HAVING COUNT(*) BETWEEN 2 AND 6
    ), pairs AS (
      SELECT DISTINCT LEAST(x, y) AS a, GREATEST(x, y) AS b
      FROM groups, unnest(ids) x, unnest(ids) y WHERE x < y
    )
    SELECT p.a, p.b, ca.display_name AS a_name, cb.display_name AS b_name,
      ca.tg_username AS a_user, cb.tg_username AS b_user,
      ca.last_seen_at AS a_seen, cb.last_seen_at AS b_seen,
      (ca.phones && cb.phones) AS phone,
      (ca.tg_username IS NOT NULL AND lower(ca.tg_username) = lower(cb.tg_username)) AS username,
      (ca.emails && cb.emails) AS email,
      (length(btrim(ca.display_name)) >= 4
        AND lower(btrim(ca.display_name)) = lower(btrim(cb.display_name))) AS name,
      (ca.tg_user_id IS NOT NULL AND cb.tg_user_id IS NOT NULL AND ca.tg_user_id <> cb.tg_user_id) AS two_accounts
    FROM pairs p
    JOIN clients ca ON ca.id = p.a
    JOIN clients cb ON cb.id = p.b
    WHERE NOT EXISTS (SELECT 1 FROM client_not_duplicates n WHERE n.a = p.a AND n.b = p.b)
    LIMIT 2000`;
  const label: [keyof typeof WEIGHT, string][] = [
    ["phone", "телефон"],
    ["username", "@username"],
    ["email", "e-mail"],
    ["name", "имя"],
  ];
  return rows
    .map((r) => {
      const score = confidence({
        phone: r.phone,
        username: r.username,
        email: r.email,
        name: r.name,
        twoAccounts: r.two_accounts,
      });
      const reasons = label.filter(([k]) => r[k]).map(([, l]) => l);
      if (r.two_accounts) reasons.push("но разные Telegram-аккаунты");
      return {
        a: {
          id: r.a,
          name: r.a_name,
          username: r.a_user,
          lastSeenAt: new Date(r.a_seen).toISOString(),
        },
        b: {
          id: r.b,
          name: r.b_name,
          username: r.b_user,
          lastSeenAt: new Date(r.b_seen).toISOString(),
        },
        confidence: score,
        reasons,
      };
    })
    .filter((p) => p.confidence >= MIN_CONFIDENCE)
    .sort((x, y) => y.confidence - x.confidence)
    .slice(0, limit);
}

/** «Не дубль»: the pair stops showing up. */
export async function dismissDuplicate(a: string, b: string, actor: string): Promise<void> {
  await ensureDupSchema();
  const [x, y] = a < b ? [a, b] : [b, a];
  await sql()`INSERT INTO client_not_duplicates (a, b, actor) VALUES (${x}, ${y}, ${actor})
    ON CONFLICT DO NOTHING`;
}

// ---------- versions ----------

type FieldValue = string | number | boolean | null | string[];

export type ClientVersion = {
  id: number;
  before: Record<string, FieldValue>;
  after: Record<string, FieldValue>;
  actor: string | null;
  at: string;
};

export async function versionsOf(clientId: string, limit = 30): Promise<ClientVersion[]> {
  if (!dbAvailable()) return [];
  await ensureCrmSchema();
  const rows = await sql()<
    {
      id: string;
      before: Record<string, FieldValue>;
      after: Record<string, FieldValue>;
      actor: string | null;
      created_at: Date;
    }[]
  >`SELECT id, before, after, actor, created_at FROM client_versions
    WHERE client_id = ${clientId} ORDER BY created_at DESC, id DESC LIMIT ${limit}`;
  return rows.map((r) => ({
    id: Number(r.id),
    before: r.before,
    after: r.after,
    actor: r.actor,
    at: new Date(r.created_at).toISOString(),
  }));
}

/** Put back the values one edit replaced (itself recorded as a new version). */
export async function rollbackVersion(
  clientId: string,
  versionId: number,
  actor: string,
): Promise<boolean> {
  await ensureCrmSchema();
  const [v] = await sql()<{ before: Record<string, unknown> }[]>`
    SELECT before FROM client_versions WHERE id = ${versionId} AND client_id = ${clientId}`;
  if (!v) return false;
  await updateClient(clientId, v.before as never, `${actor} (откат)`);
  return true;
}

// ---------- vCard ----------

function vEsc(v: string): string {
  return v
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/([,;])/g, "\\$1");
}

/** vCard 3.0 for a list of cards (phones, e-mails, Telegram, tags, notes). */
export function toVcf(
  list: Pick<
    DBClient,
    | "id"
    | "display_name"
    | "first_name"
    | "last_name"
    | "phones"
    | "emails"
    | "tg_username"
    | "city"
    | "tags"
    | "about"
  >[],
): string {
  const out: string[] = [];
  for (const c of list) {
    const name =
      c.display_name || [c.first_name, c.last_name].filter(Boolean).join(" ") || "Клиент";
    out.push("BEGIN:VCARD", "VERSION:3.0");
    out.push(`FN:${vEsc(name)}`);
    out.push(`N:${vEsc(c.last_name ?? "")};${vEsc(c.first_name ?? name)};;;`);
    for (const p of c.phones) out.push(`TEL;TYPE=CELL:${vEsc(p)}`);
    for (const e of c.emails) out.push(`EMAIL:${vEsc(e)}`);
    if (c.tg_username) out.push(`URL:https://t.me/${vEsc(c.tg_username)}`);
    if (c.city) out.push(`ADR;TYPE=HOME:;;;${vEsc(c.city)};;;`);
    if (c.tags.length) out.push(`CATEGORIES:${c.tags.map(vEsc).join(",")}`);
    if (c.about) out.push(`NOTE:${vEsc(c.about.slice(0, 2000))}`);
    out.push(`UID:${c.id}`, "END:VCARD");
  }
  return out.join("\r\n") + (out.length ? "\r\n" : "");
}
