import { canonicalSharedAppUrl } from "@/lib/shared-app-url";
import { GrammyError, HttpError, InlineKeyboard, type Api } from "grammy";
import { dbAvailable } from "@/server/db";
import { channelChatId, channelPostUrl } from "@/server/channel";
import { getSettings } from "@/server/db";
import { withDistributedJobLock } from "@/server/distributed-job-lock";
import { noteJob } from "@/server/job-health";
import {
  claimDuePost,
  markFailed,
  markPublished,
  retryLater,
  type ScheduledPost,
} from "@/server/scheduled-posts";
import { recordBotError } from "./status";

// Publishes posts scheduled from «📣 Посты для канала» when their time comes.
// Runs on the leader only, every minute, under a distributed lock so a post is
// claimed only once even across server processes.

const TICK_MS = 60_000;

type ScheduledAppEntry = { botUsername: string; webAppUrl: string };
const NO_APP_ENTRY: ScheduledAppEntry = { botUsername: "", webAppUrl: "" };

function keyboardFor(post: ScheduledPost, entry: ScheduledAppEntry): InlineKeyboard | undefined {
  if (!post.buttons.length) return undefined;
  const kb = new InlineKeyboard();
  post.buttons.forEach((row, ri) => {
    if (ri > 0) kb.row();
    for (const b of row)
      if (b.url) kb.url(b.text, canonicalSharedAppUrl(b.url, entry.botUsername, entry.webAppUrl));
  });
  return kb;
}

/**
 * Seconds to wait before another try when the error is temporary (flood limit,
 * Telegram 5xx, network), or null when retrying cannot help (no rights, bad
 * channel, expired file).
 */
export function transientRetryDelay(e: unknown): number | null {
  if (e instanceof HttpError) return 60;
  if (e instanceof GrammyError) {
    if (e.error_code === 429) return (e.parameters?.retry_after ?? 30) + 5;
    if (e.error_code >= 500) return 60;
  }
  return null;
}

/** Tell the admin who scheduled the post that it could not be published. */
async function notifyAdminFailure(api: Api, post: ScheduledPost): Promise<void> {
  await api
    .sendMessage(
      post.adminId,
      `⚠️ Не удалось опубликовать отложенный пост «${post.label || "пост"}». ` +
        `Проверьте, что бот — администратор канала с правом публикации, и соберите пост заново.`,
    )
    .catch(() => {});
}

/** Process due posts; unsafe autopilot slots are skipped with an owner notice. */
export async function publishDueScheduledPosts(api: Api, entry = NO_APP_ENTRY): Promise<number> {
  if (!dbAvailable()) return 0;
  let published = 0;
  const settings = await getSettings();
  // Bound the batch so one tick can't run away if the clock jumped.
  for (let i = 0; i < 20; i++) {
    const post = await claimDuePost(settings.info_channel).catch((e) => {
      recordBotError(e);
      return null;
    });
    if (!post) break;
    if (post.status === "canceled") {
      const reason =
        post.skipReason === "spacing"
          ? "после предыдущей публикации прошло меньше 2 часов"
          : "запланированное время прошло больше часа назад";
      await api
        .sendMessage(
          post.adminId,
          `⏭ Автопост «${post.label || "пост"}» пропущен: ${reason}. ` +
            "Догонять расписание несколькими постами подряд не будем. Следующие посты — по расписанию.",
        )
        .catch(() => {});
      continue;
    }
    // Prefer the channel configured now; fall back to the one stored with the
    // post (the owner may have changed the setting since).
    const chatId = channelChatId(post.channel);
    if (!chatId) {
      await markFailed(post.id).catch(() => {});
      await notifyAdminFailure(api, post);
      continue;
    }
    try {
      const sent = await api.sendPhoto(chatId, post.photoFileId, {
        caption: post.caption,
        parse_mode: "HTML",
        ...(post.buttons.length ? { reply_markup: keyboardFor(post, entry) } : {}),
      });
      published++;
      // A bookkeeping error after a successful send must not send the post again.
      await markPublished(post.id).catch(recordBotError);
      const link = channelPostUrl(settings.info_channel, sent.message_id);
      await api
        .sendMessage(
          post.adminId,
          `✅ Отложенный пост «${post.label || "пост"}» опубликован${link ? `: ${link}` : "."}`,
          { link_preview_options: { is_disabled: true } },
        )
        .catch(() => {});
    } catch (e) {
      recordBotError(e);
      // A flood limit or a Telegram hiccup should not cost the post: queue it
      // again a little later, a few times, before giving up.
      const delay = transientRetryDelay(e);
      if (delay != null && (await retryLater(post.id, delay).catch(() => false))) continue;
      await markFailed(post.id).catch(() => {});
      await notifyAdminFailure(api, post);
    }
  }
  return published;
}

let timer: ReturnType<typeof setInterval> | undefined;

/** Start the once-a-minute publisher. Idempotent; no-op without a DB. */
export function startScheduledPosts(api: Api, username: () => string, webAppUrl: string): void {
  if (timer || !dbAvailable()) return;
  const tick = () => {
    const botUsername = username();
    if (!botUsername) return;
    void withDistributedJobLock("job:scheduled-posts", async () => {
      let failure: unknown;
      await publishDueScheduledPosts(api, { botUsername, webAppUrl }).catch((e) => {
        failure = e;
        console.error("[scheduled-posts] pass failed:", e);
      });
      noteJob("scheduled-posts", failure);
    }).catch((e) => {
      noteJob("scheduled-posts", e);
      console.error("[scheduled-posts] pass failed:", e);
    });
  };
  timer = setInterval(tick, TICK_MS);
  timer.unref?.();
  setTimeout(tick, 20_000).unref?.();
}
