import { createServerFn } from "@tanstack/react-start";
import type { ReplyContext } from "@/lib/reply-templates";
import { z } from "zod";
import { OPERATOR_CLIENT_ACCESS } from "@/lib/client-access";
import { requireOwner, requirePerm } from "@/server/telegram-auth";
import { answeringAll, answeringNow, clearAnswering, markAnswering } from "@/server/answering";
import { suggestReplies, translateText } from "@/server/concierge-ai";
import { dbAvailable, getSettings, setSetting } from "@/server/db";
import {
  actorName,
  addNote,
  audit,
  clientStats,
  countClientAccess,
  clientTgUserId,
  deleteNote,
  eraseClient,
  exportClients,
  clientsMatching,
  getClientCard,
  importClients,
  listAudit,
  listClients,
  updateClient,
  CLIENT_RETENTION_KEY,
  DEFAULT_TEMPLATES,
  TEMPLATES_KEY,
  addTask,
  bulkUpdate,
  deleteTask,
  mergeClients,
  parseTemplates,
  setTaskDone,
  type AuditRow,
  type ClientCard,
  type ClientRow,
} from "@/server/crm";
import { parseTable, toCsv, toXlsx } from "@/server/sheets";
import { eraseGuest } from "@/server/guest-erase";
import { allowDirect, markRead, replyContext, sendToClient } from "@/server/dialogs";
import { bansChanged, setBanByClient } from "@/server/client-ban";
import {
  addDate,
  assignManager,
  crmSettings,
  datesOf,
  deleteDate,
  listAdmins,
  recommendFor,
  selectionsOf,
  sendSelection,
  touchAdmin,
  CRM_SETTING_KEYS,
  type ClientDate,
  type CrmSettings,
  type Recommendation,
  type SelectionRow,
  type Taste,
} from "@/server/crm-plus";

// Admin side of the client base. Every call checks the signed Telegram
// initData against ADMIN_IDS; exports, imports and erasures are written to
// the CRM audit log with who did them.

export const CRM_INIT_DATA_MAX_LENGTH = 16_384;
export const crmAuthInput = z.object({
  initData: z.string().max(CRM_INIT_DATA_MAX_LENGTH),
});

const statusEnum = z.enum(["new", "active", "regular", "vip", "paused", "blocked"]);

const filterSchema = z.object({
  q: z.string().max(200).optional(),
  status: z.union([statusEnum, z.literal("")]).optional(),
  tag: z.string().max(60).optional(),
  leads: z.enum(["open", "any", "none", ""]).optional(),
  unread: z.boolean().optional(),
  tasksDue: z.boolean().optional(),
  temperature: z.enum(["hot", "warm", "cold", ""]).optional(),
  paid: z.enum(["paid", "member", ""]).optional(),
  source: z.string().max(60).optional(),
  activeDays: z.number().int().min(0).max(3650).optional(),
  silentDays: z.number().int().min(0).max(3650).optional(),
  /** Only clients the signed-in admin is responsible for. */
  mine: z.boolean().optional(),
  createdDays: z.number().int().min(0).max(3650).optional(),
  bot: z.enum(["active", "blocked", "never", ""]).optional(),
  access: z.enum([...OPERATOR_CLIENT_ACCESS, ""]).optional(),
  priority: z.enum(["urgent", "high", "normal", "low", ""]).optional(),
  sla: z.enum(["overdue", "at_risk", "all", ""]).optional(),
  sort: z
    .enum(["activity", "priority", "tasks", "messages", "created", "leads", "paid", "name"])
    .optional(),
  limit: z.number().int().min(1).max(200).optional(),
  offset: z.number().int().min(0).optional(),
});

export type CrmFilter = z.infer<typeof filterSchema>;
export type { ClientRow, ClientCard, AuditRow };

function needDb() {
  if (!dbAvailable()) throw new Error("База данных не подключена (DATABASE_URL)");
}

export const crmList = createServerFn({ method: "POST" })
  .validator((d: unknown) => crmAuthInput.extend({ filter: filterSchema }).parse(d))
  .handler(async ({ data }): Promise<{ rows: ClientRow[]; total: number }> => {
    const admin = requirePerm(data.initData, "leads");
    if (!dbAvailable()) return { rows: [], total: 0 };
    const { mine, ...filter } = data.filter;
    return await listClients(mine ? { ...filter, managerId: admin.id } : filter, {
      primaryBotStatus: true,
    });
  });

export type CrmOverview = Awaited<ReturnType<typeof clientStats>> & { retentionDays: number };

export const crmOverview = createServerFn({ method: "POST" })
  .validator((d: unknown) => crmAuthInput.parse(d))
  .handler(async ({ data }): Promise<CrmOverview> => {
    const admin = requirePerm(data.initData, "leads");
    if (!dbAvailable())
      return {
        total: 0,
        newWeek: 0,
        activeMonth: 0,
        withOpenLeads: 0,
        unreadClients: 0,
        tags: [],
        sources: [],
        retentionDays: 0,
      };
    void touchAdmin(admin);
    const [stats, settings] = await Promise.all([clientStats(), getSettings()]);
    return { ...stats, retentionDays: Math.floor(Number(settings[CLIENT_RETENTION_KEY] || 0)) };
  });

export const crmCard = createServerFn({ method: "POST" })
  .validator((d: unknown) => crmAuthInput.extend({ id: z.string().guid() }).parse(d))
  .handler(async ({ data }): Promise<ClientCard | null> => {
    requirePerm(data.initData, "leads");
    needDb();
    return await getClientCard(data.id, { primaryBotStatus: true });
  });

export const crmUpdate = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    crmAuthInput
      .extend({
        id: z.string().guid(),
        patch: z.object({
          display_name: z.string().trim().max(120).optional(),
          tg_username: z.string().trim().max(64).nullable().optional(),
          phones: z.array(z.string().max(40)).max(20).optional(),
          emails: z.array(z.string().max(200)).max(20).optional(),
          city: z.string().trim().max(120).optional(),
          status: statusEnum.optional(),
          tags: z.array(z.string().max(60)).max(50).optional(),
          manager: z.string().trim().max(120).optional(),
          source: z.string().trim().max(120).optional(),
          preferred_contact: z.string().trim().max(40).optional(),
          about: z.string().trim().max(2000).optional(),
          birthday: z.string().max(10).nullable().optional(),
        }),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const admin = requirePerm(data.initData, "leads");
    needDb();
    await updateClient(data.id, data.patch, actorName(admin));
    // «Чёрный список» is the full block: it holds in every process at once.
    if (data.patch.status) await bansChanged();
    return { ok: true as const };
  });

/**
 * Block a guest completely (or lift the block): no bot, no Mini App, no
 * requests. The same as the status «Чёрный список», with a reason in history.
 */
export const crmBan = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    crmAuthInput
      .extend({
        id: z.string().guid(),
        banned: z.boolean(),
        reason: z.string().trim().max(300).default(""),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const admin = requirePerm(data.initData, "leads");
    needDb();
    const res = await setBanByClient(data.id, data.banned, admin, data.reason);
    if (!res.ok && res.reason === "staff")
      throw new Error("Это сотрудник агентства: его нельзя заблокировать.");
    if (!res.ok) throw new Error("Карточка клиента не найдена.");
    return { ok: true as const };
  });

export const crmAddNote = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    crmAuthInput
      .extend({ id: z.string().guid(), text: z.string().trim().min(1).max(5000) })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const admin = requirePerm(data.initData, "leads");
    needDb();
    await addNote(data.id, data.text, actorName(admin));
    return { ok: true as const };
  });

export const crmDeleteNote = createServerFn({ method: "POST" })
  .validator((d: unknown) => crmAuthInput.extend({ noteId: z.string().guid() }).parse(d))
  .handler(async ({ data }) => {
    requirePerm(data.initData, "leads");
    needDb();
    await deleteNote(data.noteId);
    return { ok: true as const };
  });

export const crmErase = createServerFn({ method: "POST" })
  .validator((d: unknown) => crmAuthInput.extend({ id: z.string().guid() }).parse(d))
  .handler(async ({ data }) => {
    const admin = requireOwner(data.initData);
    needDb();
    // A guest with a Telegram id is erased everywhere (chats, memory,
    // settings), as on a request "delete my data" written to the manager.
    const tg = await clientTgUserId(data.id);
    const leads = tg ? (await eraseGuest(tg)).leads : await eraseClient(data.id);
    await audit(admin, "erase", `клиент ${data.id}, заявок удалено: ${leads}`);
    return { ok: true as const, leads };
  });

// ---------- export ----------

const exportSchema = crmAuthInput.extend({
  filter: filterSchema,
  format: z.enum(["xlsx", "csv", "vcf"]),
  /** "download" returns the file; "telegram" sends it to the admin's bot chat. */
  delivery: z.enum(["download", "telegram"]),
});

function describeFilter(f: CrmFilter): string {
  const parts = Object.entries(f)
    .filter(([k, v]) => v !== undefined && v !== "" && k !== "limit" && k !== "offset")
    .map(([k, v]) => `${k}=${v}`);
  return parts.length ? parts.join(", ") : "все";
}

async function sendDocument(
  chatId: number,
  name: string,
  bytes: Uint8Array,
  mime: string,
  caption: string,
) {
  const token = process.env.BOT_TOKEN?.trim();
  if (!token) throw new Error("BOT_TOKEN не задан — отправить файл в Telegram нельзя");
  const form = new FormData();
  form.set("chat_id", String(chatId));
  form.set("caption", caption);
  form.set("protect_content", "true");
  form.set("document", new Blob([new Uint8Array(bytes)], { type: mime }), name);
  const res = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`Telegram не принял файл (HTTP ${res.status})`);
}

export const crmExportAccessCounts = createServerFn({ method: "POST" })
  .validator((d: unknown) => crmAuthInput.extend({ filter: filterSchema }).parse(d))
  .handler(async ({ data }) => {
    const admin = requireOwner(data.initData);
    needDb();
    const { mine, ...filters } = data.filter;
    return countClientAccess(mine ? { ...filters, managerId: admin.id } : filters);
  });

export const crmExport = createServerFn({ method: "POST" })
  .validator((d: unknown) => exportSchema.parse(d))
  .handler(
    async ({
      data,
    }): Promise<{ fileName: string; mime: string; base64: string | null; count: number }> => {
      const admin = requireOwner(data.initData);
      needDb();
      // Like crmList, resolve the UI's "mine" against the signed identity.
      const { mine, ...filters } = data.filter;
      const filter = mine ? { ...filters, managerId: admin.id } : filters;
      const stamp = new Date().toISOString().slice(0, 10);
      const fileName = `clients-${stamp}.${data.format}`;
      let table: { rows: unknown[] };
      let bytes: Uint8Array;
      let mime: string;
      if (data.format === "vcf") {
        const { toVcf } = await import("@/server/smart-contacts");
        const list = await clientsMatching(filter, { primaryBotStatus: true });
        table = { rows: list };
        bytes = new TextEncoder().encode(toVcf(list));
        mime = "text/vcard;charset=utf-8";
      } else {
        const t = await exportClients(filter, { primaryBotStatus: true });
        table = t;
        mime =
          data.format === "xlsx"
            ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            : "text/csv;charset=utf-8";
        bytes = data.format === "xlsx" ? toXlsx(t) : new TextEncoder().encode(toCsv(t));
      }
      await audit(
        admin,
        data.delivery === "telegram" ? "export_telegram" : "export",
        `${data.format.toUpperCase()}, клиентов: ${table.rows.length}, фильтр: ${describeFilter(data.filter)}`,
      );
      if (data.delivery === "telegram") {
        await sendDocument(
          admin.id,
          fileName,
          bytes,
          mime,
          `База клиентов: ${table.rows.length}. Файл с личными данными, не пересылайте его.`,
        );
        return { fileName, mime, base64: null, count: table.rows.length };
      }
      return {
        fileName,
        mime,
        base64: Buffer.from(bytes).toString("base64"),
        count: table.rows.length,
      };
    },
  );

// ---------- import ----------

export const crmImport = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    crmAuthInput
      .extend({
        fileName: z.string().max(200),
        // ~5 MB file as base64.
        base64: z.string().max(7_000_000),
        dryRun: z.boolean(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const admin = requireOwner(data.initData);
    needDb();
    let table;
    try {
      table = parseTable(data.fileName, new Uint8Array(Buffer.from(data.base64, "base64")));
    } catch (e) {
      throw new Error(`Не удалось прочитать файл: ${(e as Error).message}`);
    }
    const res = await importClients(table.header, table.rows, {
      dryRun: data.dryRun,
      actor: actorName(admin),
    });
    if (!data.dryRun) await bansChanged();
    if (!data.dryRun)
      await audit(
        admin,
        "import",
        `${data.fileName}: добавлено ${res.created}, обновлено ${res.updated}, ошибок ${res.errors.length}`,
      );
    return res;
  });

// ---------- audit & retention ----------

export const crmAudit = createServerFn({ method: "POST" })
  .validator((d: unknown) => crmAuthInput.parse(d))
  .handler(async ({ data }): Promise<AuditRow[]> => {
    requireOwner(data.initData);
    if (!dbAvailable()) return [];
    return await listAudit(100);
  });

export const crmSetRetention = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    crmAuthInput.extend({ days: z.number().int().min(0).max(3650) }).parse(d),
  )
  .handler(async ({ data }) => {
    const admin = requireOwner(data.initData);
    needDb();
    await setSetting(CLIENT_RETENTION_KEY, String(data.days));
    await audit(
      admin,
      "retention",
      data.days ? `удалять неактивных через ${data.days} дн.` : "хранить без срока",
    );
    return { ok: true as const };
  });

// ---------- conversation ----------

export const crmSendMessage = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    crmAuthInput
      .extend({ id: z.string().guid(), text: z.string().trim().min(1).max(4000) })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const admin = requirePerm(data.initData, "leads");
    needDb();
    const sent = await sendToClient(data.id, data.text, actorName(admin), {
      operatorChoices: true,
    });
    clearAnswering(data.id, admin.id);
    return sent;
  });

/** The manager is typing to this client: others see «… отвечает». */
export const crmAnswering = createServerFn({ method: "POST" })
  .validator((d: unknown) => crmAuthInput.extend({ id: z.string().guid() }).parse(d))
  .handler(async ({ data }) => {
    const admin = requirePerm(data.initData, "leads");
    const busy = answeringNow(data.id, admin.id);
    markAnswering(data.id, admin.id, actorName(admin));
    return { busy: busy?.name ?? null };
  });

/** Every client someone is answering right now, and who the viewer is. */
export const crmAnsweringAll = createServerFn({ method: "POST" })
  .validator((d: unknown) => crmAuthInput.parse(d))
  .handler(async ({ data }) => {
    const admin = requirePerm(data.initData, "leads");
    return { me: admin.id, answering: answeringAll() };
  });

/** AI reply suggestions for the open conversation (empty when no AI is set). */
export const crmSuggestReplies = createServerFn({ method: "POST" })
  .validator((d: unknown) => crmAuthInput.extend({ id: z.string().guid() }).parse(d))
  .handler(async ({ data }): Promise<{ replies: string[] }> => {
    requirePerm(data.initData, "leads");
    if (!dbAvailable()) return { replies: [] };
    return { replies: await suggestReplies(data.id) };
  });

/** Translate text to ru/en/ar (null when no AI is set). */
export const crmTranslate = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    crmAuthInput
      .extend({ text: z.string().trim().min(1).max(2000), to: z.enum(["ru", "en", "ar"]) })
      .parse(d),
  )
  .handler(async ({ data }): Promise<{ text: string | null }> => {
    requirePerm(data.initData, "leads");
    return { text: await translateText(data.text, data.to) };
  });

export const crmMarkRead = createServerFn({ method: "POST" })
  .validator((d: unknown) => crmAuthInput.extend({ id: z.string().guid() }).parse(d))
  .handler(async ({ data }) => {
    requirePerm(data.initData, "leads");
    needDb();
    await markRead(data.id);
    return { ok: true as const };
  });

export const crmAllowDirect = createServerFn({ method: "POST" })
  .validator((d: unknown) => crmAuthInput.extend({ id: z.string().guid() }).parse(d))
  .handler(async ({ data }) => {
    const admin = requirePerm(data.initData, "leads");
    needDb();
    const link = admin.username ? `https://t.me/${admin.username}` : `tg://user?id=${admin.id}`;
    const text = `✦ Консьерж готов продолжить с вами в личном чате: ${link}`;
    const res = await sendToClient(data.id, text, actorName(admin));
    if (res.ok) await allowDirect(data.id, actorName(admin));
    return res;
  });

// ---------- tasks ----------

export const crmAddTask = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    crmAuthInput
      .extend({
        id: z.string().guid(),
        // Stable task ids make retries safe: the same request can be sent
        // again after a network timeout without creating a second follow-up.
        taskId: z.string().guid().optional(),
        text: z.string().trim().min(1).max(1000),
        dueAt: z.string().datetime(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const admin = requirePerm(data.initData, "leads");
    needDb();
    const taskId = await addTask(data.id, {
      id: data.taskId,
      text: data.text,
      dueAt: new Date(data.dueAt),
      author: actorName(admin),
      assigneeId: admin.id,
    });
    return { ok: true as const, taskId, duplicate: taskId === null };
  });

export const crmTaskDone = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    crmAuthInput.extend({ taskId: z.string().guid(), done: z.boolean() }).parse(d),
  )
  .handler(async ({ data }) => {
    const admin = requirePerm(data.initData, "leads");
    needDb();
    await setTaskDone(data.taskId, data.done, actorName(admin));
    return { ok: true as const };
  });

export const crmDeleteTask = createServerFn({ method: "POST" })
  .validator((d: unknown) => crmAuthInput.extend({ taskId: z.string().guid() }).parse(d))
  .handler(async ({ data }) => {
    requirePerm(data.initData, "leads");
    needDb();
    await deleteTask(data.taskId);
    return { ok: true as const };
  });

// ---------- merge & bulk ----------

export const crmMerge = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    crmAuthInput.extend({ targetId: z.string().guid(), sourceId: z.string().guid() }).parse(d),
  )
  .handler(async ({ data }) => {
    const admin = requireOwner(data.initData);
    needDb();
    await mergeClients(data.targetId, data.sourceId, actorName(admin));
    await audit(admin, "merge", `${data.sourceId} → ${data.targetId}`);
    return { ok: true as const };
  });

export const crmBulk = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    crmAuthInput
      .extend({
        ids: z.array(z.string().guid()).min(1).max(500),
        op: z.discriminatedUnion("kind", [
          z.object({ kind: z.literal("status"), status: statusEnum }),
          z.object({ kind: z.literal("addTag"), tag: z.string().trim().min(1).max(60) }),
          z.object({ kind: z.literal("removeTag"), tag: z.string().trim().min(1).max(60) }),
          z.object({ kind: z.literal("manager"), manager: z.string().trim().max(120) }),
          z.object({ kind: z.literal("message"), text: z.string().trim().min(1).max(4000) }),
        ]),
      })
      .parse(d),
  )
  .handler(async ({ data }): Promise<{ done: number; failed: number }> => {
    const admin = requirePerm(data.initData, "leads");
    needDb();
    const who = actorName(admin);
    const op = data.op;
    if (op.kind === "message") {
      let done = 0;
      let failed = 0;
      for (const id of data.ids) {
        const r = await sendToClient(id, op.text, who);
        if (r.ok) done++;
        else failed++;
        // Stay well under Telegram's ~30 messages/second limit.
        await new Promise((res) => setTimeout(res, 60));
      }
      await audit(admin, "broadcast", `получателей: ${data.ids.length}, доставлено: ${done}`);
      return { done, failed };
    }
    const n = await bulkUpdate(
      data.ids,
      op.kind === "status"
        ? { status: op.status }
        : op.kind === "addTag"
          ? { addTag: op.tag }
          : op.kind === "removeTag"
            ? { removeTag: op.tag }
            : { manager: op.manager },
      who,
    );
    if (op.kind === "status") await bansChanged();
    return { done: n, failed: 0 };
  });

// ---------- quick replies ----------

export const crmTemplates = createServerFn({ method: "POST" })
  .validator((d: unknown) => crmAuthInput.parse(d))
  .handler(async ({ data }): Promise<string[]> => {
    requirePerm(data.initData, "leads");
    if (!dbAvailable()) return DEFAULT_TEMPLATES;
    const raw = (await getSettings())[TEMPLATES_KEY];
    return raw === undefined ? DEFAULT_TEMPLATES : parseTemplates(raw);
  });

/** The client's details for filling reply templates ({имя}, {анкета}, …). */
export const crmReplyContext = createServerFn({ method: "POST" })
  .validator((d: unknown) => crmAuthInput.extend({ id: z.string().guid() }).parse(d))
  .handler(async ({ data }): Promise<ReplyContext> => {
    requirePerm(data.initData, "leads");
    needDb();
    return await replyContext(data.id);
  });

export const crmSetTemplates = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    crmAuthInput
      .extend({ templates: z.array(z.string().trim().min(1).max(1000)).max(50) })
      .parse(d),
  )
  .handler(async ({ data }) => {
    requirePerm(data.initData, "leads");
    needDb();
    await setSetting(TEMPLATES_KEY, JSON.stringify(data.templates));
    return { ok: true as const };
  });

// ---------- taste, selections, manager, dates, settings ----------

export type { ClientDate, CrmSettings, Recommendation, SelectionRow, Taste };

export const crmRecommend = createServerFn({ method: "POST" })
  .validator((d: unknown) => crmAuthInput.extend({ id: z.string().guid() }).parse(d))
  .handler(
    async ({
      data,
    }): Promise<{ taste: Taste; items: Recommendation[]; selections: SelectionRow[] }> => {
      requirePerm(data.initData, "leads");
      needDb();
      const [rec, selections] = await Promise.all([
        recommendFor(data.id, 16),
        selectionsOf(data.id),
      ]);
      return { ...rec, selections };
    },
  );

export const crmSendSelection = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    crmAuthInput
      .extend({
        id: z.string().guid(),
        profileIds: z.array(z.string().guid()).min(1).max(10),
        note: z.string().trim().max(1000),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const admin = requirePerm(data.initData, "leads");
    needDb();
    return await sendSelection(data.id, data.profileIds, data.note, actorName(admin));
  });

export const crmCardExtras = createServerFn({ method: "POST" })
  .validator((d: unknown) => crmAuthInput.extend({ id: z.string().guid() }).parse(d))
  .handler(
    async ({
      data,
    }): Promise<{ dates: ClientDate[]; admins: { id: number; name: string }[]; me: number }> => {
      const admin = requirePerm(data.initData, "leads");
      needDb();
      const [dates, admins] = await Promise.all([datesOf(data.id), listAdmins()]);
      return { dates, admins, me: admin.id };
    },
  );

export const crmAdmins = createServerFn({ method: "POST" })
  .validator((d: unknown) => crmAuthInput.parse(d))
  .handler(async ({ data }): Promise<{ admins: { id: number; name: string }[]; me: number }> => {
    const admin = requirePerm(data.initData, "leads");
    if (!dbAvailable()) return { admins: [], me: admin.id };
    return { admins: await listAdmins(), me: admin.id };
  });

export const crmAssign = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    crmAuthInput
      .extend({
        ids: z.array(z.string().guid()).min(1).max(500),
        managerId: z.number().int().nullable(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const admin = requirePerm(data.initData, "leads");
    needDb();
    for (const id of data.ids) await assignManager(id, data.managerId, actorName(admin));
    return { ok: true as const, done: data.ids.length };
  });

export const crmAddDate = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    crmAuthInput
      .extend({
        id: z.string().guid(),
        label: z.string().trim().min(1).max(120),
        month: z.number().int().min(1).max(12),
        day: z.number().int().min(1).max(31),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const admin = requirePerm(data.initData, "leads");
    needDb();
    await addDate(data.id, data.label, data.month, data.day, actorName(admin));
    return { ok: true as const };
  });

export const crmDeleteDate = createServerFn({ method: "POST" })
  .validator((d: unknown) => crmAuthInput.extend({ dateId: z.string().guid() }).parse(d))
  .handler(async ({ data }) => {
    requirePerm(data.initData, "leads");
    needDb();
    await deleteDate(data.dateId);
    return { ok: true as const };
  });

export const crmGetSettings = createServerFn({ method: "POST" })
  .validator((d: unknown) => crmAuthInput.parse(d))
  .handler(async ({ data }): Promise<CrmSettings> => {
    requirePerm(data.initData, "leads");
    return crmSettings(dbAvailable() ? await getSettings() : {});
  });

export const crmSaveSettings = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    crmAuthInput
      .extend({
        slaMinutes: z.number().int().min(0).max(1440),
        hours: z
          .string()
          .trim()
          .max(20)
          .regex(/^$|^\d{1,2}(:\d{2})?\s*[-–]\s*\d{1,2}(:\d{2})?$/),
        tzOffset: z.number().min(-12).max(14),
        offText: z.string().trim().max(1000),
        revisitDays: z.number().int().min(0).max(365),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const admin = requirePerm(data.initData, "leads");
    needDb();
    await setSetting(CRM_SETTING_KEYS.sla, String(data.slaMinutes));
    await setSetting(CRM_SETTING_KEYS.hours, data.hours);
    await setSetting(CRM_SETTING_KEYS.tz, String(data.tzOffset));
    await setSetting(CRM_SETTING_KEYS.offText, data.offText);
    await setSetting(CRM_SETTING_KEYS.revisit, String(data.revisitDays));
    await audit(admin, "crm_settings", JSON.stringify({ ...data, initData: undefined }));
    return { ok: true as const };
  });
