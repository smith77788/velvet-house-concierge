import { sql } from "../db";
import { SOURCE_PREFIX, sourceName } from "../sources";
import { ensureMarketingSchema } from "./schema";
import { mktAudit, type MarketingActor } from "./audit";
import {
  bannedReason,
  COUNTRY_RE,
  isMarketingChannel,
  policyVerdict,
  type ChannelPolicy,
} from "./policy";
import { BUILTIN_SOURCES, ensureSource } from "./sources";

// Campaigns: a named placement with its own link, spend and results. The code
// is the link: t.me/<bot>?start=src_<code>, so the existing /sources links
// and reports keep working and a campaign can adopt a link already in use.

export type CampaignStatus = "draft" | "running" | "stopped";
export const CAMPAIGN_STATUSES: CampaignStatus[] = ["draft", "running", "stopped"];
const CURRENCY_RE = /^[A-Z]{3}$/;

export type Campaign = {
  id: string;
  code: string;
  name: string;
  channel: string;
  country: string;
  status: string;
  budget_minor: string | null;
  currency: string | null;
  starts_on: string | null;
  ends_on: string | null;
  link: string;
  created_at: string;
};

export class CampaignError extends Error {}

async function policyFor(channel: string, country: string): Promise<ChannelPolicy | null> {
  const [row] = await sql()<ChannelPolicy[]>`
    SELECT * FROM mkt_channel_policies WHERE channel = ${channel} AND country = ${country}`;
  return row ?? null;
}

export async function createCampaign(
  input: {
    code: string;
    name: string;
    channel: string;
    country: string;
    budgetMinor?: number | null;
    currency?: string | null;
    startsOn?: string | null;
    endsOn?: string | null;
  },
  actor: MarketingActor,
): Promise<string> {
  await ensureMarketingSchema();
  const banned = bannedReason(input.channel);
  if (banned) throw new CampaignError(banned);
  if (!isMarketingChannel(input.channel)) throw new CampaignError("Неизвестный канал");
  const country = input.country.trim().toUpperCase();
  if (!COUNTRY_RE.test(country))
    throw new CampaignError("Страна: две латинские буквы, например RU");
  const code = sourceName(input.code);
  if (!code) throw new CampaignError("Код: латиница, цифры, _ и -, до 40 символов");
  const name = input.name.trim().slice(0, 120);
  if (!name) throw new CampaignError("Укажите название");
  const currency = input.currency?.trim().toUpperCase() || null;
  if (currency && !CURRENCY_RE.test(currency))
    throw new CampaignError("Валюта: три буквы, например RUB");
  // Built-in codes ("unknown", "legacy_import"…) collect people from many
  // places; a campaign named after one would approve them all at once.
  if (BUILTIN_SOURCES[code]) throw new CampaignError("Этот код занят системой, выберите другой");
  const src = await ensureSource(code, "partner");
  const s = sql();
  // A campaign's own link is a deliberate source: approve it. Only a link
  // label (kind partner/unknown), never an uploaded batch: approving an
  // import source stays the owner's decision.
  await s`UPDATE mkt_sources SET status = 'approved', kind = CASE WHEN kind = 'unknown' THEN 'partner' ELSE kind END,
    updated_at = now() WHERE id = ${src.id} AND status = 'quarantined' AND kind IN ('unknown', 'partner')`;
  const [row] = await s<{ id: string }[]>`
    INSERT INTO mkt_campaigns (code, name, channel, country, source_id, budget_minor, currency, starts_on, ends_on)
    VALUES (${code}, ${name}, ${input.channel}, ${country}, ${src.id}, ${input.budgetMinor ?? null},
      ${currency}, ${input.startsOn || null}, ${input.endsOn || null})
    ON CONFLICT (code) DO NOTHING RETURNING id`;
  if (!row) throw new CampaignError("Кампания с таким кодом уже есть");
  await s`UPDATE mkt_source_touches SET campaign_id = ${row.id} WHERE source_id = ${src.id} AND campaign_id IS NULL`;
  await mktAudit({
    actor,
    action: "campaign_create",
    entity: "campaign",
    entityId: row.id,
    after: { code, channel: input.channel, country },
  });
  return row.id;
}

export async function setCampaignStatus(
  id: string,
  status: CampaignStatus,
  actor: MarketingActor,
): Promise<void> {
  await ensureMarketingSchema();
  if (!CAMPAIGN_STATUSES.includes(status)) throw new CampaignError("Неизвестный статус");
  const s = sql();
  const [c] = await s<{ channel: string; country: string; status: string }[]>`
    SELECT channel, country, status FROM mkt_campaigns WHERE id = ${id}`;
  if (!c) throw new CampaignError("Кампания не найдена");
  if (status === "running") {
    const v = policyVerdict(c.channel, c.country, await policyFor(c.channel, c.country));
    if (!v.ok) throw new CampaignError(v.reason);
  }
  await s`UPDATE mkt_campaigns SET status = ${status}, updated_at = now() WHERE id = ${id}`;
  await mktAudit({
    actor,
    action: "campaign_status",
    entity: "campaign",
    entityId: id,
    before: { status: c.status },
    after: { status },
  });
}

export async function addCampaignCost(
  input: { campaignId: string; spentOn: string; amountMinor: number; currency: string },
  actor: MarketingActor,
): Promise<void> {
  await ensureMarketingSchema();
  const currency = input.currency.trim().toUpperCase();
  if (!CURRENCY_RE.test(currency)) throw new CampaignError("Валюта: три буквы, например RUB");
  if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor < 0) {
    throw new CampaignError("Сумма должна быть неотрицательной");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.spentOn))
    throw new CampaignError("Дата в формате ГГГГ-ММ-ДД");
  const s = sql();
  const rows = await s`
    INSERT INTO mkt_campaign_costs (campaign_id, spent_on, amount_minor, currency, actor)
    SELECT id, ${input.spentOn}::date, ${input.amountMinor}, ${currency}, ${actor.name}
    FROM mkt_campaigns WHERE id = ${input.campaignId} RETURNING id`;
  if (!rows.length) throw new CampaignError("Кампания не найдена");
  await mktAudit({
    actor,
    action: "campaign_cost",
    entity: "campaign",
    entityId: input.campaignId,
    after: { amount: input.amountMinor, currency, on: input.spentOn },
  });
}

/** Owner enters what the agency earned on a completed booking (for margin). */
export async function setBookingRevenue(
  input: { leadId: string; amountMinor: number; currency: string },
  actor: MarketingActor,
): Promise<void> {
  await ensureMarketingSchema();
  const currency = input.currency.trim().toUpperCase();
  if (!CURRENCY_RE.test(currency)) throw new CampaignError("Валюта: три буквы, например RUB");
  if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor < 0) {
    throw new CampaignError("Сумма должна быть неотрицательной");
  }
  const s = sql();
  const rows = await s`
    INSERT INTO mkt_booking_financials (lead_id, agency_revenue_minor, currency, actor)
    SELECT id, ${input.amountMinor}, ${currency}, ${actor.name} FROM leads WHERE id = ${input.leadId}
    ON CONFLICT (lead_id) DO UPDATE SET agency_revenue_minor = EXCLUDED.agency_revenue_minor,
      currency = EXCLUDED.currency, actor = EXCLUDED.actor, updated_at = now()
    RETURNING lead_id`;
  if (!rows.length) throw new CampaignError("Заявка не найдена");
  await mktAudit({
    actor,
    action: "booking_revenue",
    entity: "lead",
    entityId: input.leadId,
    after: { amount: input.amountMinor, currency },
  });
}

export async function listCampaigns(bot: string | null): Promise<Campaign[]> {
  await ensureMarketingSchema();
  const rows = await sql()<Omit<Campaign, "link">[]>`
    SELECT id, code, name, channel, country, status, budget_minor, currency,
      starts_on::text, ends_on::text, created_at
    FROM mkt_campaigns ORDER BY created_at DESC`;
  return rows.map((r) => ({
    ...r,
    created_at: new Date(r.created_at).toISOString(),
    link: bot ? `https://t.me/${bot}?start=${SOURCE_PREFIX}${r.code}` : `${SOURCE_PREFIX}${r.code}`,
  }));
}
