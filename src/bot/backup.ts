import type { Bot, Context } from "grammy";
import { dbAvailable } from "@/server/db";
import { escapeHtml as esc } from "@/server/inquiry";
import { backupPassword } from "@/server/backup-crypto";
import { formatDate } from "@/server/club";
import {
  lastBackupDate,
  makeAndSendBackup,
  photoBackupProblem,
  withBackupDeliveryLock,
} from "@/server/backup";
import { isOwnerId } from "@/server/telegram-auth";
import { recordBotError } from "./status";

// An owner makes the database backup on demand (/backup or the admin-menu
// button) and sees at once whether Telegram took the file, and if not, why.
// The daily backup keeps running on its own (src/server/backup.ts).

/** One manual run at a time, and not more often than this. */
const COOLDOWN_MS = 2 * 60 * 1000;
const PROGRESS_REPLY_TIMEOUT_MS = 5_000;
let lastRun = 0;
let running = false;

const time = (d: Date) =>
  `${formatDate(d)} ${d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" })}`;

/** "Последняя копия: …" for the bot status. */
export async function backupStatusLine(): Promise<string> {
  if (!dbAvailable()) return "Резервная копия: — (БД не подключена)";
  if (!backupPassword()) return "Резервная копия: отключена (нет BACKUP_PASSWORD)";
  try {
    const at = await lastBackupDate();
    return at
      ? `Последняя резервная копия: ${time(at)} (МСК)`
      : "Резервная копия: ещё не доставлялась (/backup)";
  } catch {
    return "Резервная копия: не удалось прочитать журнал";
  }
}

let inFlight: Promise<void> = Promise.resolve();

/** Resolves when the backup started last has finished (for tests). */
export function backupSettled(): Promise<void> {
  return inFlight;
}

export async function backupNow(ctx: Context): Promise<void> {
  if (!isOwnerId(ctx.from?.id)) return;
  if (!dbAvailable()) return void (await ctx.reply("База данных не подключена."));
  if (!backupPassword()) {
    await ctx.reply(
      "Резервные копии отключены: задайте в Railway переменную BACKUP_PASSWORD " +
        "(не короче 12 символов). Копия шифруется этим паролем.",
    );
    return;
  }
  if (running || Date.now() - lastRun < COOLDOWN_MS) {
    await ctx.reply("Копия уже делается или только что сделана. Попробуйте через пару минут.");
    return;
  }
  running = true;
  const progress = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error("Не получено подтверждение стартового сообщения резервной копии"));
        progress.abort();
      }, PROGRESS_REPLY_TIMEOUT_MS);
    });
    // Stop waiting even if the transport ignores the signal. A late reply
    // cannot admit a backup; this command does not retry the notification.
    // grammY's Node declarations use the AbortSignal polyfill, but its
    // runtime accepts either signal through the same event methods.
    const signal = progress.signal as unknown as Parameters<Context["reply"]>[2];
    await Promise.race([
      ctx.reply("💾 Запрашиваю резервную копию базы…", undefined, signal),
      timeout,
    ]);
  } catch (error) {
    // No backup has started. Allow a deliberate retry, not an automatic send.
    running = false;
    throw error;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
  lastRun = Date.now();
  // In the background: the bot handles one update at a time, and a dump plus
  // upload would keep every guest waiting until it is done.
  inFlight = finishBackup(ctx).catch((e) => recordBotError(e));
}

async function finishBackup(ctx: Context): Promise<void> {
  try {
    const delivery = await withBackupDeliveryLock(makeAndSendBackup);
    if (!delivery.acquired) {
      await ctx.reply("Сейчас другая резервная копия уже выполняется или блокировка недоступна.");
      return;
    }
    const { sent, failed, bytes, photos } = delivery.value;
    const size = `${Math.max(1, Math.round(bytes / 1024))} КБ`;
    const lines = sent
      ? [`✅ Копия отправлена (${size}). Файл выше: сохраните его.`]
      : ["❌ Telegram не принял файл."];
    if (failed.length) {
      lines.push("", "Не доставлено:", ...failed.map((f) => `• <code>${esc(f)}</code>`));
    }
    if (photos && !("error" in photos) && photos.filesSent)
      lines.push(`📷 Новых фото скопировано: ${photos.filesSent} (архивов: ${photos.partsSent}).`);
    if (photos && !("error" in photos) && photos.deferred)
      lines.push(`Ещё ${photos.deferred} фото уйдут со следующей копией.`);
    const photoProblem = photoBackupProblem(photos);
    if (photoProblem) lines.push(`⚠️ <code>${esc(photoProblem)}</code>`);
    await ctx.reply(lines.join("\n"), { parse_mode: "HTML" });
  } catch (e) {
    recordBotError(e);
    await ctx.reply(`❌ Копию сделать не удалось:\n<code>${esc((e as Error).message)}</code>`, {
      parse_mode: "HTML",
    });
  } finally {
    running = false;
  }
}

export function registerBackup(bot: Bot): void {
  bot.command("backup", async (ctx, next) => {
    if (!isOwnerId(ctx.from?.id)) return next();
    await backupNow(ctx);
  });
  bot.callbackQuery("bk:now", async (ctx) => {
    await ctx.answerCallbackQuery();
    await backupNow(ctx);
  });
}
