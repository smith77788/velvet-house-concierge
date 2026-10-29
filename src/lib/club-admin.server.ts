import { Api, InlineKeyboard } from "grammy";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requirePerm } from "@/server/telegram-auth";
import { dbAvailable } from "@/server/db";
import { escapeHtml } from "@/server/inquiry";
import {
  approveManualOrder,
  formatDate,
  getClubFunnel,
  getClubStats,
  listPendingOrdersForAdmin,
  orderCode,
  receiptFileId,
  rejectManualOrder,
  scopeLabel,
  type AdminOrderRow,
  type ClubFunnel,
} from "@/server/club";
import { logClubHistory } from "@/server/club-history";
import { MANUAL_METHOD_LABEL } from "./payment-methods";

// Closed-catalogue payments in the web admin: orders waiting for a manager's
// check (with the receipt on demand), the 30-day funnel, and the same
// Confirm / Decline decision as the buttons on the bot's admin cards.

const auth = z.object({ initData: z.string().max(8192) });

export type ClubAdminOverview = {
  dbReady: boolean;
  activeMembers: number;
  paidStars: number;
  funnel: ClubFunnel | null;
  orders: (AdminOrderRow & { methodLabel: string; scopeName: string })[];
};

export const adminClubOverview = createServerFn({ method: "POST" })
  .validator((d: unknown) => auth.parse(d))
  .handler(async ({ data }): Promise<ClubAdminOverview> => {
    requirePerm(data.initData, "placement");
    if (!dbAvailable()) {
      return { dbReady: false, activeMembers: 0, paidStars: 0, funnel: null, orders: [] };
    }
    const [stats, funnel, orders] = await Promise.all([
      getClubStats(),
      getClubFunnel(),
      listPendingOrdersForAdmin(),
    ]);
    return {
      dbReady: true,
      activeMembers: stats.activeMembers,
      paidStars: stats.paidStars,
      funnel,
      orders: orders.map((o) => ({
        ...o,
        methodLabel: MANUAL_METHOD_LABEL[o.method],
        scopeName: scopeLabel(o.scope),
      })),
    };
  });

export const adminClubReceipt = createServerFn({ method: "POST" })
  .validator((d: unknown) => auth.extend({ id: z.string().guid() }).parse(d))
  .handler(async ({ data }): Promise<{ dataUrl: string | null }> => {
    requirePerm(data.initData, "placement");
    const token = process.env.BOT_TOKEN?.trim();
    const r = token ? await receiptFileId(data.id) : null;
    if (!r || !token) return { dataUrl: null };
    const meta = await fetch(
      `https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(r.fileId)}`,
      { signal: AbortSignal.timeout(10_000) },
    ).then((x) => x.json() as Promise<{ ok: boolean; result?: { file_path?: string } }>);
    const path = meta.ok ? meta.result?.file_path : undefined;
    if (!path) return { dataUrl: null };
    const res = await fetch(`https://api.telegram.org/file/bot${token}/${path}`, {
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return { dataUrl: null };
    const type = /\.pdf$/i.test(path)
      ? "application/pdf"
      : /\.png$/i.test(path)
        ? "image/png"
        : /\.webp$/i.test(path)
          ? "image/webp"
          : "image/jpeg";
    const buf = Buffer.from(await res.arrayBuffer());
    return { dataUrl: `data:${type};base64,${buf.toString("base64")}` };
  });

export const adminClubDecide = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    auth.extend({ id: z.string().guid(), action: z.enum(["approve", "deny"]) }).parse(d),
  )
  .handler(async ({ data }): Promise<{ ok: boolean; message: string }> => {
    const user = requirePerm(data.initData, "placement");
    const admin = user.username ? "@" + user.username : user.first_name || String(user.id);
    const decision =
      data.action === "approve"
        ? await approveManualOrder(data.id, user.id)
        : await rejectManualOrder(data.id, user.id);
    if (decision.kind !== "approved" && decision.kind !== "rejected") {
      const message =
        decision.kind === "not_found"
          ? "Заявка не найдена."
          : decision.kind === "expired"
            ? "Срок заявки истёк."
            : "Заявка уже обработана.";
      return { ok: false, message };
    }
    const order = decision.order;
    const what = `${scopeLabel(order.scope)} · ${order.plan.label}, ${order.amount} (${orderCode(order.id)})`;
    const token = process.env.BOT_TOKEN?.trim();
    const api = token ? new Api(token) : null;
    const webApp = process.env.WEBAPP_URL?.trim();
    if (decision.kind === "approved") {
      const until = formatDate(decision.expiresAt);
      await api
        ?.sendMessage(
          order.userId,
          `✦ <b>Оплата подтверждена. Закрытый каталог открыт</b> (${escapeHtml(scopeLabel(order.scope))}).\n` +
            `Доступ действует до <b>${until}</b>. Всё строго конфиденциально.`,
          {
            parse_mode: "HTML",
            reply_markup: webApp?.startsWith("https://")
              ? new InlineKeyboard().webApp("Открыть закрытый каталог", `${webApp}/premium`)
              : undefined,
          },
        )
        .catch((e) => console.warn("[club] guest not notified:", (e as Error).message));
      await logClubHistory(
        { id: order.userId, username: order.username ?? undefined },
        "club_paid",
        `Оплата закрытого каталога подтверждена: ${what}, доступ до ${until}`,
        admin,
      );
      return { ok: true, message: `Оплата подтверждена, доступ до ${until}.` };
    }
    await api
      ?.sendMessage(
        order.userId,
        "Спасибо за обращение. Менеджер не подтвердил этот перевод. Если это ошибка, напишите в поддержку.",
      )
      .catch((e) => console.warn("[club] guest not notified:", (e as Error).message));
    await logClubHistory(
      { id: order.userId, username: order.username ?? undefined },
      "club_rejected",
      `Оплата закрытого каталога не подтверждена: ${what}`,
      admin,
    );
    return { ok: true, message: "Заявка отклонена." };
  });
