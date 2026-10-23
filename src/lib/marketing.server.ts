import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { isOwnerId, requireOwner, requirePerm } from "@/server/telegram-auth";
import { actorName } from "@/server/crm";
import type { MarketingActor } from "@/server/marketing/audit";

// Admin API of the marketing module. Every call checks a permission:
//  marketing_view    – aggregated reports, no client contacts;
//  marketing_manage  – campaigns, links, spend;
//  marketing_consent – consent records and duplicate candidates;
//  owner only        – switching the module, sources, channel rules,
//                      import batches and booking revenue.

const init = z.string().max(8192).default("");
const uuid = z.string().uuid();

const actorOf = (u: { id: number; username?: string; first_name?: string }): MarketingActor => ({
  id: u.id,
  name: actorName(u),
});

function friendly(e: unknown): never {
  const msg = (e as Error)?.message ?? "";
  if (msg === "MKT_PII_KEYS_MISSING") {
    throw new Error(
      "Сначала добавьте в Railway секреты MKT_PII_KEYS и MKT_PII_PEPPER (не короче 32 символов)",
    );
  }
  if (msg === "BAD_SOURCE") throw new Error("Источник: латиница, цифры, _ и -");
  if (msg === "BASIS_REQUIRED")
    throw new Error("Укажите, откуда эти контакты и на каком основании");
  throw e;
}

export const mktOverview = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ initData: init }).parse(d))
  .handler(async ({ data }) => {
    const user = requirePerm(
      data.initData,
      "marketing_view",
      "marketing_manage",
      "marketing_consent",
    );
    const owner = isOwnerId(user.id);
    const [m, reports, campaigns, sources, policy, status] = await Promise.all([
      import("@/server/marketing/module"),
      import("@/server/marketing/reports"),
      import("@/server/marketing/campaigns"),
      import("@/server/marketing/sources"),
      import("@/server/marketing/policy"),
      import("@/bot/status"),
    ]);
    const { piiKeysReady } = await import("@/server/marketing/pii");
    const [enabled, counts, report, campaignList, sourceList, policies, noRevenue] =
      await Promise.all([
        m.marketingEnabled(),
        m.marketingCounts(),
        reports.campaignReport({ exact: owner }),
        campaigns.listCampaigns(status.getBotStatus().username ?? null),
        sources.listSources(),
        m.listChannelPolicies(),
        owner ? reports.bookingsWithoutRevenue() : Promise.resolve([]),
      ]);
    return {
      owner,
      enabled,
      keysReady: piiKeysReady(),
      counts,
      report,
      campaigns: campaignList,
      sources: sourceList.map((s) => ({
        ...s,
        people: owner || s.people >= reports.MIN_CELL ? s.people : null,
      })),
      policies: policies.map((p) => ({
        channel: p.channel,
        country: p.country,
        status: p.status,
        note: p.rule_ref,
      })),
      channels: policy.MARKETING_CHANNELS.map((c) => ({ id: c, label: policy.CHANNEL_LABEL[c] })),
      warnings: Object.values(policy.PLATFORM_WARNINGS),
      countries: [...policy.MARKETING_COUNTRIES],
      noRevenue,
    };
  });

export const mktSetEnabled = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ initData: init, on: z.boolean() }).parse(d))
  .handler(async ({ data }) => {
    const user = requireOwner(data.initData);
    const m = await import("@/server/marketing/module");
    await m.setMarketingEnabled(data.on, actorOf(user)).catch(friendly);
    if (data.on)
      await m.runMarketingPass().catch((e) => console.error("[marketing] first pass:", e));
    return { ok: true };
  });

export const mktRunNow = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ initData: init }).parse(d))
  .handler(async ({ data }) => {
    requireOwner(data.initData);
    const m = await import("@/server/marketing/module");
    await m.runMarketingPass().catch(friendly);
    return { ok: true };
  });

export const mktCreateCampaign = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        initData: init,
        code: z.string().max(64),
        name: z.string().max(120),
        channel: z.string().max(40),
        country: z.string().max(2),
        budgetMinor: z.number().int().min(0).max(1e13).nullable().optional(),
        currency: z.string().max(3).nullable().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const user = requirePerm(data.initData, "marketing_manage");
    const { createCampaign } = await import("@/server/marketing/campaigns");
    const id = await createCampaign(data, actorOf(user));
    return { id };
  });

export const mktCampaignStatus = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({ initData: init, id: uuid, status: z.enum(["draft", "running", "stopped"]) })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const user = requirePerm(data.initData, "marketing_manage");
    const { setCampaignStatus } = await import("@/server/marketing/campaigns");
    await setCampaignStatus(data.id, data.status, actorOf(user));
    return { ok: true };
  });

export const mktAddCost = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        initData: init,
        campaignId: uuid,
        spentOn: z.string().max(10),
        amountMinor: z.number().int().min(0).max(1e13),
        currency: z.string().max(3),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const user = requirePerm(data.initData, "marketing_manage");
    const { addCampaignCost } = await import("@/server/marketing/campaigns");
    await addCampaignCost(data, actorOf(user));
    return { ok: true };
  });

export const mktSetRevenue = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        initData: init,
        leadId: uuid,
        amountMinor: z.number().int().min(0).max(1e13),
        currency: z.string().max(3),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const user = requireOwner(data.initData);
    const { setBookingRevenue } = await import("@/server/marketing/campaigns");
    await setBookingRevenue(data, actorOf(user));
    return { ok: true };
  });

export const mktSetSourceStatus = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        initData: init,
        id: uuid,
        status: z.enum(["approved", "quarantined", "forbidden"]),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const user = requireOwner(data.initData);
    const { setSourceStatus } = await import("@/server/marketing/sources");
    return { ok: await setSourceStatus(data.id, data.status, actorOf(user)) };
  });

export const mktSetPolicy = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        initData: init,
        channel: z.string().max(40),
        country: z.string().max(2),
        status: z.enum(["allowed", "blocked"]),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const user = requireOwner(data.initData);
    const { setChannelPolicy } = await import("@/server/marketing/module");
    await setChannelPolicy(data, actorOf(user));
    return { ok: true };
  });

export const mktCandidates = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ initData: init }).parse(d))
  .handler(async ({ data }) => {
    requirePerm(data.initData, "marketing_consent");
    const { listMergeCandidates } = await import("@/server/marketing/identity");
    return listMergeCandidates();
  });

export const mktDecideCandidate = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z.object({ initData: init, id: uuid, status: z.enum(["merged", "rejected"]) }).parse(d),
  )
  .handler(async ({ data }) => {
    const user = requirePerm(data.initData, "marketing_consent");
    const { decideMergeCandidate } = await import("@/server/marketing/identity");
    return { ok: await decideMergeCandidate(data.id, data.status, actorOf(user)) };
  });

export const mktRecordConsent = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        initData: init,
        clientId: uuid,
        channel: z.enum(["tg_bot", "email", "sms"]),
        action: z.enum(["granted", "withdrawn"]),
        evidence: z.string().max(500),
        suppress: z.boolean().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const user = requirePerm(data.initData, "marketing_consent");
    const c = await import("@/server/marketing/consent");
    const actor = actorOf(user);
    await c.recordConsent({ ...data, actor }).catch(friendly);
    if (data.action === "withdrawn" && data.suppress)
      await c.suppressClient(data.clientId, "withdrawn", actor);
    return { ok: true };
  });

export const mktBatches = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ initData: init }).parse(d))
  .handler(async ({ data }) => {
    requireOwner(data.initData);
    const { listImportBatches } = await import("@/server/marketing/quarantine");
    return listImportBatches();
  });

export const mktDecideBatch = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z.object({ initData: init, id: uuid, status: z.enum(["approved", "rejected"]) }).parse(d),
  )
  .handler(async ({ data }) => {
    const user = requireOwner(data.initData);
    const { decideImportBatch } = await import("@/server/marketing/quarantine");
    return await decideImportBatch(data.id, data.status, actorOf(user)).catch(friendly);
  });

/** Upload a contact list into quarantine (CSV or XLSX, the CRM export's columns). */
export const mktUploadBatch = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        initData: init,
        fileName: z.string().max(200),
        base64: z.string().max(7_000_000),
        source: z.string().min(1).max(64),
        basis: z.string().min(3).max(500),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const user = requireOwner(data.initData);
    const [{ parseTable }, { parseImportRows }, q] = await Promise.all([
      import("@/server/sheets"),
      import("@/server/crm"),
      import("@/server/marketing/quarantine"),
    ]);
    let table;
    try {
      table = parseTable(data.fileName, new Uint8Array(Buffer.from(data.base64, "base64")));
    } catch (e) {
      throw new Error(`Не удалось прочитать файл: ${(e as Error).message}`);
    }
    const { records, errors } = parseImportRows(table.header, table.rows.slice(0, 20000));
    if (!records.length) throw new Error(errors[0]?.error ?? "В файле нет строк с контактами");
    const res = await q
      .createImportBatch({
        source: data.source,
        basis: data.basis,
        actor: actorOf(user),
        rows: records.map((r) => ({
          name:
            r.display_name ?? ([r.first_name, r.last_name].filter(Boolean).join(" ") || undefined),
          city: r.city,
          phones: r.phones,
          emails: r.emails,
          tg_user_id: r.tg_user_id,
          username: r.tg_username,
        })),
      })
      .catch(friendly);
    return { ...res, unreadable: errors.length };
  });

/** Where requests get lost, per source: works with the module off too. */
export const mktFunnel = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({ initData: init, days: z.union([z.literal(7), z.literal(30), z.literal(90)]) })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const user = requirePerm(
      data.initData,
      "marketing_view",
      "marketing_manage",
      "marketing_consent",
    );
    const { sourceFunnel, WAITING_MINUTES } = await import("@/server/marketing/funnel");
    return {
      rows: await sourceFunnel({ days: data.days, exact: isOwnerId(user.id) }),
      waitingMinutes: WAITING_MINUTES,
    };
  });
