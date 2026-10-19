import { dbAvailable, sql } from "../db";
import { SOURCE_PREFIX } from "../sources";
import { ensureMarketingSchema } from "./schema";
import { marketingEnabled } from "./module";
import { ensureSource, sourceCodeForClient } from "./sources";

// Live touches: every time a guest arrives through a link (bot /start, Mini
// App startapp, a website ?c= link that ends in a request), not only the
// first time. Best effort and only while the module is on: tracking must
// never slow down or break the bot, the app or a request.

export type TouchSurface = "bot" | "mini_app" | "site";

/** The same source from the same guest within this window counts once. */
const DEDUPE_HOURS = 24;

/**
 * Anyone can type `/start src_<anything>`, so the registry of link labels is
 * not allowed to grow without end: past this many sources a new label is
 * counted as "unknown" instead of getting a row of its own.
 */
export const MAX_SOURCES = 1000;

async function sourceFor(param: string | null): Promise<{ id: string; code: string } | null> {
  const p = (param ?? "").trim().toLowerCase();
  let code = sourceCodeForClient(p || null, p ? null : "бот");
  if (code !== "unknown") {
    const [known] = await sql()`SELECT 1 FROM mkt_sources WHERE code = ${code}`;
    if (!known) {
      const [{ n }] = await sql()<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM mkt_sources`;
      if (n >= MAX_SOURCES) code = "unknown";
    }
  }
  const src = await ensureSource(code, "unknown");
  // A src_ link is one the owner made with /sources or a campaign: approved.
  if (p.startsWith(SOURCE_PREFIX) && code !== "unknown" && src.status === "quarantined") {
    await sql()`UPDATE mkt_sources SET status = 'approved', kind = 'partner', updated_at = now()
      WHERE id = ${src.id} AND kind = 'unknown'`;
  }
  return src;
}

/**
 * Record that a client arrived through `param`. Without a parameter only the
 * very first touch is recorded (someone who found the bot on their own).
 */
export async function recordTouch(
  who: { tgUserId?: number | null; clientId?: string | null },
  param: string | null,
  surface: TouchSurface,
): Promise<boolean> {
  if (!dbAvailable()) return false;
  try {
    if (!(await marketingEnabled())) return false;
    await ensureMarketingSchema();
    const s = sql();
    let clientId = who.clientId ?? null;
    if (!clientId && who.tgUserId) {
      const [c] = await s<
        { id: string }[]
      >`SELECT id FROM clients WHERE tg_user_id = ${who.tgUserId}`;
      clientId = c?.id ?? null;
    }
    if (!clientId) return false;
    const hasParam = !!param?.trim();
    if (!hasParam) {
      const [any] = await s`SELECT 1 FROM mkt_source_touches WHERE client_id = ${clientId} LIMIT 1`;
      if (any) return false;
    }
    const src = await sourceFor(param);
    if (!src) return false;
    const rows = await s`
      INSERT INTO mkt_source_touches (client_id, source_id, campaign_id, surface)
      SELECT ${clientId}, ${src.id}, (SELECT id FROM mkt_campaigns WHERE code = ${src.code}), ${surface}
      WHERE NOT EXISTS (
        SELECT 1 FROM mkt_source_touches
        WHERE client_id = ${clientId} AND source_id = ${src.id}
          AND touched_at > now() - make_interval(hours => ${DEDUPE_HOURS}))
      RETURNING id`;
    return rows.length > 0;
  } catch (e) {
    console.error("[marketing] touch failed:", e);
    return false;
  }
}

/** A website request that arrived through a campaign link (?c=<code>). */
export async function recordLeadTouch(
  leadId: string,
  campaignCode: string | null,
): Promise<boolean> {
  const code = (campaignCode ?? "").trim().toLowerCase();
  if (!code || !dbAvailable()) return false;
  try {
    const [l] = await sql()<
      { client_id: string | null }[]
    >`SELECT client_id FROM leads WHERE id = ${leadId}`;
    if (!l?.client_id) return false;
    return await recordTouch({ clientId: l.client_id }, `${SOURCE_PREFIX}${code}`, "site");
  } catch (e) {
    console.error("[marketing] lead touch failed:", e);
    return false;
  }
}

/** The start parameter inside signed Mini App initData, if any. */
export function startParamOf(initData: string): string | null {
  try {
    const p = new URLSearchParams(initData).get("start_param");
    return p ? p.slice(0, 64) : null;
  } catch {
    return null;
  }
}
