import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { isOwnerId, requireOwner, requirePerm } from "@/server/telegram-auth";
import { actorName } from "@/server/crm";

// Admin API of «Возврат из базы»: the manager's personal queue (leads
// permission), the bot path and its results (the bot path is owner only).

const init = z.string().max(8192).default("");

const managerOf = (u: { id: number; username?: string; first_name?: string }) => ({
  key: String(u.id),
  firstName: u.first_name ?? "",
});

export const baseReturnOverview = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ initData: init }).parse(d))
  .handler(async ({ data }) => {
    const user = requirePerm(data.initData, "leads");
    const m = await import("@/server/base-return");
    const { getBotStatus } = await import("@/bot/status");
    const bot = getBotStatus().username ?? null;
    const [queue, eligible, report] = await Promise.all([
      m.manualQueue(managerOf(user), bot),
      m.eligibleCounts(),
      m.returnReport(),
    ]);
    return {
      owner: isOwnerId(user.id),
      botReady: !!bot,
      botDaily: m.BOT_DAILY,
      queue,
      eligible,
      report,
    };
  });

export const baseReturnMark = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        initData: init,
        id: z.string().regex(/^\d{1,18}$/),
        mark: z.enum(["sent", "skip", "declined"]),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const user = requirePerm(data.initData, "leads");
    const { markInvite } = await import("@/server/base-return");
    return { ok: await markInvite(data.id, data.mark, actorName(user)) };
  });

export const baseReturnSendBot = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ initData: init }).parse(d))
  .handler(async ({ data }) => {
    const user = requireOwner(data.initData);
    const token = process.env.BOT_TOKEN?.trim();
    const { getBotStatus } = await import("@/bot/status");
    const bot = getBotStatus().username;
    if (!token || !bot) throw new Error("Бот не запущен: проверьте BOT_TOKEN и /status");
    const { Api } = await import("grammy");
    const { sendBotInvites } = await import("@/server/base-return");
    const { audit } = await import("@/server/crm");
    const res = await sendBotInvites(new Api(token), bot, actorName(user));
    await audit(user, "base_return_bot", `отправлено ${res.sent}, не доставлено ${res.failed}`);
    return res;
  });
