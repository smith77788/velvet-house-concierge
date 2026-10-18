import { dbAvailable, sql } from "./db";
import { ensureClubSchema } from "./club";

// Where new people come from: every /start link carries a parameter, and the
// first one a person arrives with is kept on their client card (start_param).
// For paid placements the owner hands each channel its own link
// t.me/<bot>?start=src_<name>, and this report shows, per link, how many people
// came, how many sent a request and how many paid, so money goes only to the
// channels that bring guests.

export const SOURCE_PREFIX = "src_";
/** Telegram allows A-Z a-z 0-9 _ - and 64 characters in a start parameter. */
export const SOURCE_NAME_RE = /^[a-z0-9_-]{1,40}$/;

/** "@Lux_Moscow " → "lux_moscow"; null when nothing usable is left. */
export function sourceName(raw: string): string | null {
  const name = raw
    .trim()
    .replace(/^@/, "")
    .replace(/^https?:\/\/t\.me\//i, "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  return SOURCE_NAME_RE.test(name) ? name : null;
}

export function sourceLink(bot: string, name: string): string {
  return `https://t.me/${bot}?start=${SOURCE_PREFIX}${name}`;
}

/** Human label for a start parameter: the owner's own links by name, built-in links by kind. */
export function sourceLabel(param: string | null): string {
  const p = (param ?? "").trim();
  if (!p) return "без метки (сами нашли бота)";
  if (p.toLowerCase().startsWith(SOURCE_PREFIX)) return p.slice(SOURCE_PREFIX.length).toLowerCase();
  if (p.startsWith("ref_")) return "приглашения гостей";
  if (p.startsWith("g_") || p === "gift") return "подарки и пропуска";
  if (p.startsWith("p_")) return "пересланные анкеты";
  if (p.startsWith("c_")) return "наш канал";
  if (p.startsWith("premium")) return "ссылка на закрытый каталог";
  if (p.startsWith("manual_")) return "оплата";
  return p.slice(0, 40);
}

export type SourceRow = {
  label: string;
  own: boolean;
  people: number;
  requested: number;
  paid: number;
};

/** Merge per-parameter counts into per-label rows, most people first. */
export function groupSources(
  rows: { start_param: string | null; people: number; requested: number; paid: number }[],
): SourceRow[] {
  const by = new Map<string, SourceRow>();
  for (const r of rows) {
    const label = sourceLabel(r.start_param);
    const own = !!r.start_param?.toLowerCase().startsWith(SOURCE_PREFIX);
    const row = by.get(label) ?? { label, own, people: 0, requested: 0, paid: 0 };
    row.people += Number(r.people);
    row.requested += Number(r.requested);
    row.paid += Number(r.paid);
    by.set(label, row);
  }
  return [...by.values()].sort((a, b) => b.people - a.people || b.paid - a.paid);
}

/** People who first opened the bot in the last `days` days, by the link they came with. */
export async function sourceReport(days = 30): Promise<SourceRow[]> {
  if (!dbAvailable()) return [];
  await ensureClubSchema();
  const rows = await sql()<
    { start_param: string | null; people: number; requested: number; paid: number }[]
  >`
    SELECT c.start_param,
      COUNT(*)::int AS people,
      COUNT(*) FILTER (WHERE EXISTS (
        SELECT 1 FROM leads l WHERE l.tg_user_id = c.tg_user_id))::int AS requested,
      COUNT(*) FILTER (WHERE EXISTS (
          SELECT 1 FROM club_payments p WHERE p.tg_user_id = c.tg_user_id AND p.status = 'paid')
        OR EXISTS (
          SELECT 1 FROM club_manual_orders o WHERE o.tg_user_id = c.tg_user_id AND o.status = 'paid')
      )::int AS paid
    FROM clients c
    WHERE c.tg_user_id IS NOT NULL
      AND c.bot_started_at > now() - make_interval(days => ${days})
    GROUP BY c.start_param`;
  return groupSources(rows);
}

// What each ad link cost: the owner enters the total paid for a placement
// (/sources cost lux 5000), and the report divides it by everyone that link
// has ever brought, so it is clear which channel is worth paying again.

let _costReady: Promise<void> | null = null;

function ensureCostSchema(): Promise<void> {
  _costReady ??= (async () => {
    await sql()`
      CREATE TABLE IF NOT EXISTS source_costs (
        name TEXT PRIMARY KEY,
        rub INT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;
  })().catch((e) => {
    _costReady = null;
    throw e;
  });
  return _costReady;
}

/** "5000", "5 000", "5000₽", "5к" → roubles; null when unreadable. */
export function parseRub(raw: string): number | null {
  const s = raw
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/(₽|руб\.?|р\.?)$/, "")
    .replace(",", ".");
  const m = /^(\d+(?:\.\d+)?)(к|k)?$/.exec(s);
  if (!m) return null;
  const n = Math.round(Number(m[1]) * (m[2] ? 1000 : 1));
  return Number.isSafeInteger(n) && n >= 0 && n <= 1_000_000_000 ? n : null;
}

/** Set the total spent on a link; 0 removes it. */
export async function setSourceCost(name: string, rub: number): Promise<void> {
  await ensureCostSchema();
  if (rub === 0) {
    await sql()`DELETE FROM source_costs WHERE name = ${name}`;
    return;
  }
  await sql()`
    INSERT INTO source_costs (name, rub) VALUES (${name}, ${rub})
    ON CONFLICT (name) DO UPDATE SET rub = EXCLUDED.rub, updated_at = now()`;
}

export type SourceCostRow = {
  name: string;
  rub: number;
  people: number;
  requested: number;
  paid: number;
};

/** Every priced link with all-time results; cost per head is computed by the caller. */
export async function sourceCosts(): Promise<SourceCostRow[]> {
  if (!dbAvailable()) return [];
  await ensureClubSchema();
  await ensureCostSchema();
  const rows = await sql()<SourceCostRow[]>`
    SELECT s.name, s.rub,
      COUNT(c.tg_user_id)::int AS people,
      COUNT(c.tg_user_id) FILTER (WHERE EXISTS (
        SELECT 1 FROM leads l WHERE l.tg_user_id = c.tg_user_id))::int AS requested,
      COUNT(c.tg_user_id) FILTER (WHERE EXISTS (
          SELECT 1 FROM club_payments p WHERE p.tg_user_id = c.tg_user_id AND p.status = 'paid')
        OR EXISTS (
          SELECT 1 FROM club_manual_orders o WHERE o.tg_user_id = c.tg_user_id AND o.status = 'paid')
      )::int AS paid
    FROM source_costs s
    LEFT JOIN clients c
      ON lower(c.start_param) = ${SOURCE_PREFIX} || s.name AND c.tg_user_id IS NOT NULL
    GROUP BY s.name, s.rub
    ORDER BY s.rub DESC`;
  return rows.map((r) => ({ ...r, rub: Number(r.rub) }));
}

const rubFmt = new Intl.NumberFormat("ru-RU");

/** "1 250 ₽" per unit, or "—" when there is nothing to divide by. */
export function perHead(rub: number, n: number): string {
  return n > 0 ? `${rubFmt.format(Math.round(rub / n))} ₽` : "—";
}
