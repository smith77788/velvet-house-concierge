import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireOwner } from "@/server/telegram-auth";
import { isExplicit } from "@/lib/explicit-terms";

// Admin API of «Рассылки»: one message to bot users, owner only. The message
// is queued and the bot sends it slowly (src/bot/broadcast-worker.ts).

const init = z.string().max(8192).default("");
const SEGMENTS = ["all", "news", "members", "no_access", "no_request", "silent"] as const;
const BUTTONS = ["none", "catalog", "premium"] as const;
const audience = z.object({
  segment: z.enum(SEGMENTS),
  city: z.string().max(60).optional(),
});
const message = z.object({
  text: z.string().trim().min(1, "Напишите текст").max(3500, "Не длиннее 3500 знаков"),
  button: z.enum(BUTTONS),
});

function checkText(text: string) {
  if (isExplicit(text))
    throw new Error(
      "В тексте есть слова, которые нельзя отправлять клиентам (откровенные услуги). Перепишите нейтрально.",
    );
}

export const broadcastOverview = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ initData: init }).parse(d))
  .handler(async ({ data }) => {
    requireOwner(data.initData);
    const m = await import("@/server/broadcast");
    const { dbAvailable } = await import("@/server/db");
    const { getBotStatus } = await import("@/bot/status");
    const { guestHoursNow } = await import("@/server/reminders");
    if (!dbAvailable()) throw new Error("База данных не подключена (DATABASE_URL)");
    const [base, cities, list, ...counts] = await Promise.all([
      m.botBaseCounts(),
      m.audienceCities(),
      m.listBroadcasts(20),
      ...m.SEGMENTS.map((segment) => m.audienceIds({ segment }).then((ids) => ids.length)),
    ]);
    return {
      botReady: !!getBotStatus().username,
      daytime: guestHoursNow(),
      base,
      cities,
      list,
      segments: m.SEGMENTS.map((id, i) => ({ id, label: m.SEGMENT_LABEL[id], n: counts[i] })),
    };
  });

export const broadcastCount = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ initData: init, audience }).parse(d))
  .handler(async ({ data }) => {
    requireOwner(data.initData);
    const { audienceIds } = await import("@/server/broadcast");
    return { n: (await audienceIds(data.audience)).length };
  });

/** The message exactly as guests will get it, to the owner's own chat. */
export const broadcastTest = createServerFn({ method: "POST" })
  .validator((d: unknown) => message.extend({ initData: init }).parse(d))
  .handler(async ({ data }) => {
    const user = requireOwner(data.initData);
    checkText(data.text);
    const token = process.env.BOT_TOKEN?.trim();
    if (!token) throw new Error("Бот не запущен: проверьте BOT_TOKEN");
    const { Api } = await import("grammy");
    const { broadcastMessage } = await import("@/bot/broadcast-worker");
    const { webAppUrl } = await import("@/server/webapp-url");
    const msg = broadcastMessage(data, webAppUrl());
    try {
      await new Api(token).sendMessage(user.id, msg.text, {
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
        reply_markup: msg.kb,
      });
    } catch (e) {
      throw new Error(
        `Не удалось отправить вам пробное сообщение: откройте бота и нажмите «Старт». (${(e as Error).message})`,
      );
    }
    return { ok: true };
  });

export const broadcastCreate = createServerFn({ method: "POST" })
  .validator((d: unknown) => message.extend({ initData: init, audience }).parse(d))
  .handler(async ({ data }) => {
    const user = requireOwner(data.initData);
    checkText(data.text);
    const { createBroadcast } = await import("@/server/broadcast");
    const { actorName, audit } = await import("@/server/crm");
    const res = await createBroadcast({
      text: data.text,
      button: data.button,
      audience: data.audience,
      createdBy: actorName(user),
      createdById: user.id,
    });
    await audit(user, "broadcast_create", `рассылка #${res.id}: ${res.total} получателей`);
    return res;
  });

export const broadcastCancel = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z.object({ initData: init, id: z.string().regex(/^\d{1,18}$/) }).parse(d),
  )
  .handler(async ({ data }) => {
    const user = requireOwner(data.initData);
    const { cancelBroadcast } = await import("@/server/broadcast");
    const { audit } = await import("@/server/crm");
    const ok = await cancelBroadcast(data.id);
    if (ok) await audit(user, "broadcast_cancel", `рассылка #${data.id}`);
    return { ok };
  });
