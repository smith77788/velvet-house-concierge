import { sql } from "../db";
import { SOURCE_PREFIX, sourceName } from "../sources";
import { ensureMarketingSchema } from "./schema";
import { mktAudit, type MarketingActor } from "./audit";

// Where every contact came from. The registry is filled from what the CRM
// already records (the /start parameter, the card's "source", the priced ad
// links) and each client gets touches with the source and, when the link
// belongs to a campaign, the campaign. Reading the CRM only: nothing here
// writes to clients or leads.
//
// Unknown sources start in quarantine: their people are counted in reports
// but cannot receive marketing messages until the owner approves the source.

export type SourceKind =
  | "own_channel"
  | "bot_link"
  | "site_organic"
  | "referral"
  | "partner"
  | "import"
  | "manual"
  | "unknown";
export type SourceStatus = "approved" | "quarantined" | "forbidden";

export const sourceCodeOf = (raw: string): string | null => sourceName(raw);

/** Built-in /start parameters and card sources → registry code, kind and status. */
export const BUILTIN_SOURCES: Record<
  string,
  { kind: SourceKind; status: SourceStatus; note: string }
> = {
  tg_organic: { kind: "bot_link", status: "approved", note: "Сами нашли бота" },
  site: { kind: "site_organic", status: "approved", note: "Заявка с сайта" },
  referral: { kind: "referral", status: "approved", note: "Приглашения гостей" },
  gift: { kind: "referral", status: "approved", note: "Подарки и пропуска" },
  shared_profile: { kind: "referral", status: "approved", note: "Пересланные анкеты" },
  own_channel: { kind: "own_channel", status: "approved", note: "Наш канал" },
  premium_link: { kind: "bot_link", status: "approved", note: "Ссылка на закрытый каталог" },
  payment_link: { kind: "bot_link", status: "approved", note: "Ссылка на оплату" },
  legacy_import: {
    kind: "import",
    status: "quarantined",
    note: "Импорт до модуля, источник не указан",
  },
  manual: { kind: "manual", status: "approved", note: "Добавлен менеджером" },
  base_return: { kind: "bot_link", status: "approved", note: "Личный вход клиенту из базы" },
  unknown: { kind: "unknown", status: "quarantined", note: "Неизвестная метка" },
};

/** Map a client's start parameter and card source to a registry code. */
export function sourceCodeForClient(startParam: string | null, cardSource: string | null): string {
  const p = (startParam ?? "").trim().toLowerCase();
  if (p) {
    if (p.startsWith(SOURCE_PREFIX)) return sourceName(p.slice(SOURCE_PREFIX.length)) ?? "unknown";
    if (p.startsWith("ref_")) return "referral";
    if (p.startsWith("g_") || p === "gift") return "gift";
    if (p.startsWith("p_")) return "shared_profile";
    if (p.startsWith("c_")) return "own_channel";
    if (p.startsWith("premium")) return "premium_link";
    if (p.startsWith("manual_")) return "payment_link";
    if (p.startsWith("hi_")) return "base_return";
    return "unknown";
  }
  const src = (cardSource ?? "").trim().toLowerCase();
  if (src === "сайт") return "site";
  if (src === "импорт") return "legacy_import";
  if (src === "бот" || src === "приложение" || src === "заявка" || !src) return "tg_organic";
  // Anything else was typed into a card or a spreadsheet: unknown until reviewed.
  return "unknown";
}

export type SourceRef = { id: string; code: string; status: SourceStatus };

/** Find or register a source. New non-built-in codes start in quarantine. */
export async function ensureSource(code: string, kind: SourceKind): Promise<SourceRef> {
  await ensureMarketingSchema();
  const builtin = BUILTIN_SOURCES[code];
  const [row] = await sql()<SourceRef[]>`
    INSERT INTO mkt_sources (code, kind, status, note)
    VALUES (${code}, ${builtin?.kind ?? kind}, ${builtin?.status ?? "quarantined"}, ${builtin?.note ?? ""})
    ON CONFLICT (code) DO UPDATE SET code = EXCLUDED.code
    RETURNING id, code, status`;
  return row;
}

/** Register every source the CRM already knows about. Idempotent. */
export async function syncSources(): Promise<number> {
  await ensureMarketingSchema();
  const s = sql();
  let added = 0;
  for (const [code, b] of Object.entries(BUILTIN_SOURCES)) {
    added += (
      await s`INSERT INTO mkt_sources (code, kind, status, note)
        VALUES (${code}, ${b.kind}, ${b.status}, ${b.note}) ON CONFLICT (code) DO NOTHING RETURNING id`
    ).length;
  }
  // The owner's own ad links (/sources new …) were created deliberately: approved.
  const [costs] = await s<{ t: string | null }[]>`SELECT to_regclass('source_costs')::text AS t`;
  const own = await s<{ name: string }[]>`
    SELECT DISTINCT lower(substr(start_param, ${SOURCE_PREFIX.length + 1})) AS name FROM clients
    WHERE lower(start_param) LIKE ${SOURCE_PREFIX + "%"}
    ${costs?.t ? s`UNION SELECT name FROM source_costs` : s``}`;
  for (const r of own) {
    const code = sourceName(r.name);
    if (!code || BUILTIN_SOURCES[code]) continue;
    added += (
      await s`INSERT INTO mkt_sources (code, kind, status, note)
        VALUES (${code}, 'partner', 'approved', 'Рекламная ссылка из /sources')
        ON CONFLICT (code) DO NOTHING RETURNING id`
    ).length;
  }
  return added;
}

/**
 * One touch per client for the way they first arrived (bot start or first
 * visit), linked to a campaign whose code equals the source code.
 */
export async function syncTouches(): Promise<number> {
  await ensureMarketingSchema();
  const s = sql();
  const clients = await s<
    { id: string; start_param: string | null; source: string; at: Date; bot: boolean }[]
  >`
    SELECT c.id, c.start_param, c.source,
      COALESCE(c.bot_started_at, c.first_seen_at) AS at, c.bot_started_at IS NOT NULL AS bot
    FROM clients c
    WHERE NOT EXISTS (SELECT 1 FROM mkt_source_touches t WHERE t.client_id = c.id)
    LIMIT 2000`;
  // A card whose source is a registered code (an approved import batch sets
  // it) keeps that source instead of falling into "unknown".
  const known = new Map(
    (await s<{ code: string; kind: SourceKind }[]>`SELECT code, kind FROM mkt_sources`).map((r) => [
      r.code,
      r.kind,
    ]),
  );
  let n = 0;
  for (const c of clients) {
    const card = (c.source ?? "").trim().toLowerCase();
    const registered = !c.start_param && known.has(card) && !BUILTIN_SOURCES[card];
    const code = registered ? card : sourceCodeForClient(c.start_param, c.source);
    const src = await ensureSource(code, "unknown");
    const surface =
      code === "site"
        ? "site"
        : !c.bot && (code === "legacy_import" || code === "unknown" || known.get(code) === "import")
          ? "import"
          : "bot";
    n += (
      await s`
        INSERT INTO mkt_source_touches (client_id, source_id, campaign_id, surface, touched_at)
        VALUES (${c.id}, ${src.id}, (SELECT id FROM mkt_campaigns WHERE code = ${code}), ${surface}, ${c.at})
        ON CONFLICT DO NOTHING RETURNING id`
    ).length;
  }
  // A campaign created after its link was already in use picks up those touches.
  await s`
    UPDATE mkt_source_touches t SET campaign_id = c.id
    FROM mkt_sources src, mkt_campaigns c
    WHERE t.campaign_id IS NULL AND src.id = t.source_id AND c.code = src.code`;
  return n;
}

export type SourceListRow = {
  id: string;
  code: string;
  kind: SourceKind;
  status: SourceStatus;
  note: string;
  people: number;
};

export async function listSources(): Promise<SourceListRow[]> {
  await ensureMarketingSchema();
  return await sql()<SourceListRow[]>`
    SELECT s.id, s.code, s.kind, s.status, s.note,
      (SELECT COUNT(DISTINCT t.client_id)::int FROM mkt_source_touches t WHERE t.source_id = s.id) AS people
    FROM mkt_sources s ORDER BY people DESC, s.code`;
}

export async function setSourceStatus(
  id: string,
  status: SourceStatus,
  actor: MarketingActor,
): Promise<boolean> {
  await ensureMarketingSchema();
  return await sql().begin(async (tx) => {
    const [before] = await tx<
      { status: string }[]
    >`SELECT status FROM mkt_sources WHERE id = ${id} FOR UPDATE`;
    if (!before) return false;
    await tx`UPDATE mkt_sources SET status = ${status}, updated_at = now() WHERE id = ${id}`;
    await mktAudit(
      { actor, action: "source_status", entity: "source", entityId: id, before, after: { status } },
      tx,
    );
    return true;
  });
}
