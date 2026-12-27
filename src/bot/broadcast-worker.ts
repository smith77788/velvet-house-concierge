import { InlineKeyboard, type Api } from "grammy";
import { dbAvailable } from "@/server/db";
import { escapeHtml } from "@/server/inquiry";
import { guestHoursNow } from "@/server/reminders";
import { isNoPrivateChatError, isUnreachableError, isBotBlockedError } from "./delivery-status";
import { recordBotError } from "./status";
import type { BroadcastButton, BroadcastRow, BroadcastSummary } from "@/server/broadcast";

// Sends the broadcasts queued from the admin «Рассылки» tab (see
// src/server/broadcast.ts). One process (the bot leader) works through the
// queue: ~15 messages a second, well under Telegram's limits; a 429 is waited
// out by flood-retry. Each person is marked sent / blocked / failed in the
// database as it goes, so a restart continues where it stopped and nobody gets
// the message twice. A person who blocked the bot is counted and skipped; the
// broadcast never stops because of them. A person who only opened the Mini App
// (no private chat with the bot) gets the text in their in-app chat instead. Sends only during the guests' day
// (11:00–21:00 Moscow); a broadcast queued at night waits for the morning.

export const OPT_OUT = "bc:optout";
const SEND_GAP_MS = 65;
const TICK_MS = 5_000;
const BATCH = 25;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const BUTTON_TEXT: Record<Exclude<BroadcastButton, "none">, { label: string; path: string }> = {
  catalog: { label: "✦ Открыть каталог", path: "/profiles" },
  premium: { label: "✦ Закрытый каталог", path: "/premium" },
};

/** The message as a guest sees it: the owner's text, one button and the way out. */
export function broadcastMessage(
  b: Pick<BroadcastRow, "text" | "button">,
  webAppUrl: string,
): { text: string; kb: InlineKeyboard } {
  const kb = new InlineKeyboard();
  const app = webAppUrl.startsWith("https://") ? webAppUrl.replace(/\/+$/, "") : "";
  if (b.button !== "none" && app) {
    const t = BUTTON_TEXT[b.button];
    kb.webApp(t.label, `${app}${t.path}`).row();
  }
  kb.text("🔕 Не присылать рассылки", OPT_OUT);
  return { text: escapeHtml(b.text), kb };
}

export function summaryText(b: BroadcastSummary): string {
  const lines = [
    b.status === "cancelled" ? "⏹ <b>Рассылка остановлена</b>" : "✅ <b>Рассылка завершена</b>",
    "",
    `Доставлено: <b>${b.sent}</b> из ${b.total}`,
    `Заблокировали бота: ${b.blocked}`,
  ];
  if (b.inApp) lines.splice(3, 0, `В приложение (не нажимали «Старт»): <b>${b.inApp}</b>`);
  if (b.skipped) lines.push(`Пропущено (стоп-лист): ${b.skipped}`);
  if (b.failed) lines.push(`Ошибок: ${b.failed}`);
  lines.push("", "Заявки и оплаты от получателей видны в админке, вкладка «Рассылки».");
  return lines.join("\n");
}

let timer: ReturnType<typeof setInterval> | null = null;
let busy = false;

/** One pass: send what is pending of the active broadcast. */
export async function workBroadcasts(api: Api, webAppUrl: string): Promise<void> {
  if (busy || !dbAvailable() || !guestHoursNow()) return;
  busy = true;
  try {
    const m = await import("@/server/broadcast");
    const { outreachBlocked } = await import("@/server/outreach-guard");
    const { logBotMessage } = await import("@/server/dialogs");
    const b = await m.activeBroadcast();
    if (!b) return;
    const msg = broadcastMessage(b, webAppUrl);
    for (;;) {
      if ((await m.broadcastStatus(b.id)) !== "running") break;
      if (!guestHoursNow()) return;
      const ids = await m.pendingRecipients(b.id, BATCH);
      if (!ids.length) {
        const done = await m.finishBroadcast(b.id);
        const owner = Number(b.created_by_id);
        if (done && owner > 0) {
          await api.sendMessage(owner, summaryText(done), { parse_mode: "HTML" }).catch(() => {});
        }
        break;
      }
      for (const id of ids) {
        if (await outreachBlocked(id, "unsolicited").catch(() => false)) {
          await m.markRecipient(b.id, id, "skipped");
          continue;
        }
        try {
          await api.sendMessage(id, msg.text, {
            parse_mode: "HTML",
            link_preview_options: { is_disabled: true },
            reply_markup: msg.kb,
          });
          await m.markRecipient(b.id, id, "sent");
          void logBotMessage(id, b.text).catch(() => {});
        } catch (e) {
          if (isNoPrivateChatError(e)) {
            // Never pressed «Start»: Telegram keeps the bot out of their chat.
            // The text waits in the app's manager chat, shown with a badge.
            await logBotMessage(id, b.text, false);
            await m.markRecipient(b.id, id, "in_app");
            await sleep(SEND_GAP_MS);
            continue;
          }
          // Blocked status itself is written by deliveryStatus on the bot's API.
          const outcome = isBotBlockedError(e) || isUnreachableError(e) ? "blocked" : "failed";
          await m.markRecipient(b.id, id, outcome, (e as Error).message);
          if (outcome === "failed") recordBotError(e);
        }
        await sleep(SEND_GAP_MS);
      }
    }
  } catch (e) {
    console.error("[broadcast] worker failed:", e);
  } finally {
    busy = false;
  }
}

export function startBroadcastWorker(api: Api, webAppUrl: string): void {
  if (timer || !dbAvailable()) return;
  timer = setInterval(() => void workBroadcasts(api, webAppUrl), TICK_MS);
  timer.unref?.();
}
