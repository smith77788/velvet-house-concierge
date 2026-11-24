import { promises as fs } from "node:fs";
import path from "node:path";
import { InlineKeyboard, InputFile, type Bot, type Context } from "grammy";
import type { InlineKeyboardButton } from "grammy/types";
import { getSettings, listPhotos, listProfiles } from "@/server/db";
import { channelChatId, channelPostUrl, channelUrl } from "@/server/channel";
import { hasPerm } from "@/server/telegram-auth";
import { UPLOAD_DIR } from "@/server/uploads";
import { PROMO_CARD_KEYS, PROMO_GEN_PROMPT, photoPoster, promoCardJpeg } from "@/server/promo-card";
import { generateBackground, imageGenAvailable } from "@/server/image-gen";
import { deleteSavedPost, getSavedPost, listSavedPosts, savePost } from "@/server/saved-posts";
import { cancelScheduledPost, listScheduledPosts, schedulePost } from "@/server/scheduled-posts";
import { formatMoscow, parseScheduleTime } from "@/lib/schedule-time";
import { AI_POST_KEY, AI_RUBRICS, generateAiPost, rubricById } from "@/server/ai-staff/content";
import {
  CHANNEL_POSTS,
  type ChannelPost as Post,
  type PostButton as Btn,
} from "@/lib/channel-post-copy";
import { keepMessage } from "./screen";
import { recordBotError } from "./status";

// Ready-made promo posts for the agency's channel. The owner opens
// «📣 Посты для канала» in the admin settings, picks a post, chooses how the
// background looks — a real photo they send, a cover from the catalogue, an
// AI-generated luxury scene, or the minimal branded card — previews it exactly
// as guests will see it, and publishes to the info channel. The posters and the
// photo branding live in src/server/promo-card.ts.
//
// Callback data: "cp:list" · "cp:p:<key>" · "cp:plain|gen|photo|prof:<key>" ·
// "cp:prof:<key>:<exclude>" · "cp:go:<key>".

// The posts themselves (copy + buttons) live in src/lib/channel-post-copy.ts so
// the Mini App catalogue (/send) can preview exactly what goes into a chat.

export { CHANNEL_POSTS };

const byKey = new Map(CHANNEL_POSTS.map((p) => [p.key, p]));

// The AI employee's latest draft per admin (key AI_POST_KEY): its post, the
// ready-made post it borrows the picture and buttons from, and what to redo.
type AiDraft = {
  post: Post;
  base: string;
  rubric: string;
  topic?: string;
  headline: string;
  at: number;
};
const aiDrafts = new Map<number, AiDraft>();
// Admins who chose «✍️ Своя тема» and whose next text is the topic.
const awaitingTopic = new Map<number, number>();
const TOPIC_WAIT_MS = 5 * 60_000;

/** A ready-made post by key, or this admin's AI draft. */
function postOf(uid: number | undefined, key: string): Post | undefined {
  if (key === AI_POST_KEY) return uid ? aiDrafts.get(uid)?.post : undefined;
  return byKey.get(key);
}

/** A guest-facing button → a URL into the bot (Mini App section or a start param). */
function postMarkup(
  botUsername: string,
  post: Post,
): { inline_keyboard: InlineKeyboardButton[][] } {
  const url = (b: Btn) =>
    "app" in b
      ? `https://t.me/${botUsername}?startapp=${b.app}`
      : `https://t.me/${botUsername}?start=${b.start}`;
  return {
    inline_keyboard: post.buttons.map((row) => row.map((b) => ({ text: b.text, url: url(b) }))),
  };
}

/** Read a photo's bytes, whether it is a remote URL or an uploaded file. */
async function loadPhotoBytes(fileName: string): Promise<Buffer | null> {
  try {
    if (/^https:\/\//i.test(fileName)) {
      const res = await fetch(fileName, { signal: AbortSignal.timeout(20_000) });
      return res.ok ? Buffer.from(await res.arrayBuffer()) : null;
    }
    return await fs.readFile(path.join(UPLOAD_DIR, path.basename(fileName)));
  } catch {
    return null;
  }
}

/** The cover bytes of a published profile, skipping one id (for «другая анкета»). */
async function catalogueCover(
  excludeId?: string,
): Promise<{ bytes: Buffer; name: string; id: string } | null> {
  const published = (await listProfiles({ onlyPublished: true }).catch(() => [])).filter(
    (p) => !p.private && p.id !== excludeId,
  );
  // Deterministic rotation so «другая анкета» keeps moving through the catalogue.
  for (const p of published) {
    const [cover] = await listPhotos(p.id).catch(() => []);
    if (!cover) continue;
    const bytes = await loadPhotoBytes(cover.file_name);
    if (bytes) return { bytes, name: p.name, id: p.id };
  }
  return null;
}

// What the admin last built, reused verbatim on publish (so an AI image or a
// sent photo is not regenerated). Per admin; short-lived.
const lastBuilt = new Map<number, { key: string; jpg: Buffer; at: number }>();
// The Telegram file_id of the last previewed picture, per admin — so «Сохранить
// как код» can store a post that any chat can re-send without a public URL.
const lastFileId = new Map<number, { key: string; fileId: string; at: number }>();
// Admins who tapped «Своё фото» and whose next photo becomes the poster.
const awaitingPhoto = new Map<number, { key: string; until: number }>();
const PHOTO_WAIT_MS = 5 * 60_000;
// Admins who tapped «⏰ Запланировать» and whose next text is the time. The post
// to schedule (picture file_id, caption, buttons, channel) is captured here so
// it is published later exactly as previewed.
type PendingSchedule = {
  key: string;
  fileId: string;
  caption: string;
  label: string;
  buttons: { text: string; url: string }[][];
  channel: string;
  until: number;
};
const awaitingSchedule = new Map<number, PendingSchedule>();
const SCHEDULE_WAIT_MS = 5 * 60_000;

async function brandedFromPhoto(key: string, photo: Buffer): Promise<Buffer | null> {
  return PROMO_CARD_KEYS.includes(key) ? photoPoster(photo) : null;
}

/** The static inline poster for a key, fetched from the site; null on any failure. */
async function readyPicture(webAppUrl: string, key: string): Promise<Buffer | null> {
  if (!/^https:\/\//.test(webAppUrl)) return null;
  try {
    const res = await fetch(`${webAppUrl.replace(/\/+$/, "")}/promo/${key}.jpg`, {
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok || !(res.headers.get("content-type") ?? "").startsWith("image/")) return null;
    return Buffer.from(await res.arrayBuffer());
  } catch {
    return null;
  }
}

const listScreen = (reach?: Map<string, { shares: number; opens: number }>) => {
  const kb = new InlineKeyboard().text("🤖 Пост от ИИ", "cp:ai").row();
  for (const p of CHANNEL_POSTS) {
    const r = reach?.get(p.key);
    // Show how each post performed (last 30 days) right on its button, so the
    // owner publishes the posts that actually bring people in: 📤 sent into a
    // chat · 👁 opened the app from it.
    const stat = r && (r.shares || r.opens) ? `  · 📤${r.shares} 👁${r.opens}` : "";
    kb.text(`${p.label}${stat}`, `cp:p:${p.key}`).row();
  }
  kb.text("« Настройки", "m:more");
  const hasReach = reach && [...reach.values()].some((r) => r.shares || r.opens);
  return {
    text:
      "<b>📣 Посты для канала</b>\n\n" +
      "«🤖 Пост от ИИ» — новый текст по рубрике, его можно сохранить кодом или запланировать.\n" +
      "Ниже — готовые брендовые посты. Выберите пост, затем — какой под ним фон: " +
      "ваше фото, обложка из каталога, ИИ-фон или готовая картинка. Посмотрите превью и опубликуйте." +
      (hasReach ? "\n\n<i>📤 — отправлено в чаты · 👁 — открытий приложения (30 дней).</i>" : ""),
    kb,
  };
};

/** Per-post reach keyed for the list screen; never throws. */
async function reachMap(): Promise<Map<string, { shares: number; opens: number }>> {
  try {
    const { postReachStats } = await import("@/server/post-reach");
    const rows = await postReachStats(30);
    return new Map(rows.map((r) => [r.postKey, { shares: r.shares, opens: r.opens }]));
  } catch {
    return new Map();
  }
}

function sourceScreen(key: string) {
  const kb = new InlineKeyboard();
  if (imageGenAvailable()) kb.text("✨ Сгенерировать фон (ИИ)", `cp:gen:${key}`).row();
  kb.text("📷 Своё фото", `cp:photo:${key}`).row();
  kb.text("🖼 Обложка из анкеты", `cp:prof:${key}`).row();
  kb.text("🖼 Готовая картинка (как в inline)", `cp:plain:${key}`).row();
  kb.text("« К постам", "cp:list");
  const note = imageGenAvailable()
    ? ""
    : "\n\n<i>ИИ-генерация выключена. Чтобы включить, добавьте ключ IMAGE_GEN_API_KEY в переменные Railway.</i>";
  return {
    text: `<b>${byKey.get(key)?.label ?? "Пост"}</b>\n\nВыберите фон для постера:` + note,
    kb,
  };
}

export function registerChannelPosts(
  bot: Bot,
  opts: { isAdmin: (id?: number) => boolean; webAppUrl: string },
): void {
  const mayPost = (ctx: Context) => opts.isAdmin(ctx.from?.id) && hasPerm(ctx.from?.id, "settings");

  /** Send the poster as a preview (exact guest view) + a publish/close bar. */
  async function preview(
    ctx: Context,
    post: Post,
    jpg: Buffer,
    extra?: InlineKeyboard,
  ): Promise<void> {
    if (!ctx.from || !ctx.chat || !ctx.me) return;
    lastBuilt.set(ctx.from.id, { key: post.key, jpg, at: Date.now() });
    const sent = await ctx.api
      .sendPhoto(ctx.chat.id, new InputFile(jpg, `${post.key}.jpg`), {
        caption: post.caption,
        parse_mode: "HTML",
        reply_markup: postMarkup(ctx.me.username, post),
        ...keepMessage(),
      })
      .catch((e) => {
        recordBotError(e);
        return null;
      });
    // The file_id of the sent picture lets the post be re-sent from any chat by
    // its saved code (see cp:save), with no public URL.
    const fileId = sent?.photo?.at(-1)?.file_id;
    if (fileId) lastFileId.set(ctx.from.id, { key: post.key, fileId, at: Date.now() });
    const settings = await getSettings().catch(() => ({}) as Record<string, string>);
    const where = channelUrl(settings.info_channel) ?? channelChatId(settings.info_channel) ?? "";
    const bar = new InlineKeyboard();
    if (extra) for (const row of extra.inline_keyboard) bar.row(...row);
    if (fileId) bar.row().text("💾 Сохранить как код", `cp:save:${post.key}`);
    if (channelChatId(settings.info_channel)) {
      bar.row().text("📣 Опубликовать в канал", `cp:go:${post.key}`);
      if (fileId) bar.row().text("⏰ Запланировать", `cp:sched:${post.key}`);
    }
    bar.row().text("« К постам", "cp:list");
    await ctx.reply(
      channelChatId(settings.info_channel)
        ? `Опубликовать в канал${where ? ` ${where}` : ""}?`
        : "⚠️ Канал не настроен: «Настройки → 📢 Канал анкет».",
      { ...keepMessage(), reply_markup: bar },
    );
  }

  bot.callbackQuery("cp:list", async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!mayPost(ctx)) return;
    const s = listScreen(await reachMap());
    await ctx
      .editMessageText(s.text, { parse_mode: "HTML", reply_markup: s.kb })
      .catch(() => ctx.reply(s.text, { parse_mode: "HTML", reply_markup: s.kb }));
  });

  bot.callbackQuery(/^cp:p:([a-z]{3,20})$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!mayPost(ctx) || !byKey.has(ctx.match[1])) return;
    const s = sourceScreen(ctx.match[1]);
    await ctx
      .editMessageText(s.text, { parse_mode: "HTML", reply_markup: s.kb })
      .catch(() => ctx.reply(s.text, { parse_mode: "HTML", reply_markup: s.kb }));
  });

  // The ready-made picture guests see in inline (public/promo/<key>.jpg: a
  // photograph with the headline, no logo); the old drawn card only if the
  // site can't be reached.
  bot.callbackQuery(/^cp:plain:([a-z]{3,20})$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!mayPost(ctx)) return;
    const post = byKey.get(ctx.match[1]);
    if (!post) return;
    const jpg = (await readyPicture(opts.webAppUrl, post.key)) ?? (await promoCardJpeg(post.key));
    if (!jpg) return void (await ctx.reply("Не удалось подготовить изображение."));
    await preview(ctx, post, jpg);
  });

  // AI-generated luxury background.
  bot.callbackQuery(/^cp:gen:([a-z]{3,20})$/, async (ctx) => {
    if (!mayPost(ctx)) return void (await ctx.answerCallbackQuery());
    const post = byKey.get(ctx.match[1]);
    if (!post) return void (await ctx.answerCallbackQuery());
    if (!imageGenAvailable())
      return void (await ctx.answerCallbackQuery({
        text: "ИИ-генерация выключена.",
        show_alert: true,
      }));
    await ctx.answerCallbackQuery({ text: "Генерирую фон…" });
    await ctx.replyWithChatAction?.("upload_photo").catch(() => {});
    const bg = await generateBackground(PROMO_GEN_PROMPT[post.key] ?? "");
    const jpg = bg && (await brandedFromPhoto(post.key, bg));
    if (!jpg)
      return void (await ctx.reply(
        "Не удалось сгенерировать фон. Попробуйте ещё раз или выберите другой источник.",
      ));
    await preview(ctx, post, jpg, new InlineKeyboard().text("↻ Другой фон", `cp:gen:${post.key}`));
  });

  // Cover from the catalogue (a real profile photo).
  bot.callbackQuery(/^cp:prof:([a-z]{3,20})(?::([0-9a-f-]{36}))?$/, async (ctx) => {
    if (!mayPost(ctx)) return void (await ctx.answerCallbackQuery());
    const post = byKey.get(ctx.match[1]);
    if (!post) return void (await ctx.answerCallbackQuery());
    await ctx.answerCallbackQuery({ text: "Готовлю…" });
    const cover = await catalogueCover(ctx.match[2]);
    if (!cover)
      return void (await ctx.reply("Нет опубликованных анкет с фото. Выберите другой источник."));
    const jpg = await brandedFromPhoto(post.key, cover.bytes);
    if (!jpg) return void (await ctx.reply("Не удалось подготовить изображение."));
    await preview(
      ctx,
      post,
      jpg,
      new InlineKeyboard().text("↻ Другая анкета", `cp:prof:${post.key}:${cover.id}`),
    );
  });

  // The admin's own photo: wait for the next photo they send.
  bot.callbackQuery(/^cp:photo:([a-z]{3,20})$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!mayPost(ctx)) return;
    awaitingPhoto.set(ctx.from.id, { key: ctx.match[1], until: Date.now() + PHOTO_WAIT_MS });
    await ctx.reply(
      "Пришлите фото для постера (девушка, вид города, роскошь) — я наложу бренд и покажу превью.",
      keepMessage(),
    );
  });

  bot.on("message:photo", async (ctx, next) => {
    const uid = ctx.from?.id;
    const wait = uid ? awaitingPhoto.get(uid) : undefined;
    if (!wait || ctx.chat.type !== "private") return next();
    if (wait.until < Date.now() || !mayPost(ctx)) {
      awaitingPhoto.delete(uid!);
      return next();
    }
    awaitingPhoto.delete(uid!);
    const post = postOf(uid, wait.key);
    if (!post) return;
    const photo = ctx.message.photo.at(-1);
    if (!photo) return;
    try {
      const file = await ctx.api.getFile(photo.file_id);
      const token = process.env.BOT_TOKEN?.trim();
      const bytes =
        file.file_path && token
          ? await fetch(`https://api.telegram.org/file/bot${token}/${file.file_path}`, {
              signal: AbortSignal.timeout(20_000),
            }).then((r) => (r.ok ? r.arrayBuffer() : null))
          : null;
      const jpg =
        bytes &&
        (post.key === AI_POST_KEY
          ? await photoPoster(Buffer.from(bytes))
          : await brandedFromPhoto(post.key, Buffer.from(bytes)));
      if (!jpg) return void (await ctx.reply("Не удалось обработать фото. Пришлите другое."));
      await preview(ctx, post, jpg);
    } catch (e) {
      recordBotError(e);
      await ctx.reply("Не удалось обработать фото. Попробуйте ещё раз.").catch(() => {});
    }
  });

  // ---------- 🤖 posts written by the AI employee ----------

  const rubricScreen = () => {
    const kb = new InlineKeyboard();
    AI_RUBRICS.forEach((r, i) => {
      kb.text(r.label, `cp:ai:${r.id}`);
      if (i % 2 === 1) kb.row();
    });
    kb.row().text("⚙️ ИИ-сотрудник", "as:menu").text("« К постам", "cp:list");
    return {
      text:
        "<b>🤖 Пост от ИИ</b>\n\n" +
        "Выберите рубрику — ИИ-сотрудник напишет текст в стиле бренда, подберёт картинку и кнопки. " +
        "Вы увидите превью и решите: опубликовать, сохранить кодом или запланировать.",
      kb,
    };
  };

  async function writeAiPost(
    ctx: Context,
    rubric: string,
    topic?: string,
    avoid?: string,
  ): Promise<void> {
    if (!ctx.from) return;
    await ctx.replyWithChatAction?.("typing").catch(() => {});
    const res = await generateAiPost({ rubricId: rubric, topic, avoid });
    if (!res.ok)
      return void (await ctx.reply(res.message, keepMessage({ parse_mode: "HTML" as const })));
    aiDrafts.set(ctx.from.id, {
      post: res.post,
      base: res.base,
      rubric,
      topic,
      headline: res.headline,
      at: Date.now(),
    });
    const jpg = (await readyPicture(opts.webAppUrl, res.base)) ?? (await promoCardJpeg(res.base));
    if (!jpg) return void (await ctx.reply("Не удалось подготовить изображение."));
    await ctx.reply(
      `🤖 Черновик от ИИ (${res.provider} · ${res.model}). Проверьте текст перед публикацией.`,
      keepMessage(),
    );
    await preview(
      ctx,
      res.post,
      jpg,
      new InlineKeyboard()
        .text("↻ Другой текст", "cp:air")
        .text("🖼 Фото из анкеты", "cp:aiph")
        .row()
        .text("📷 Своё фото", `cp:photo:${AI_POST_KEY}`),
    );
  }

  bot.callbackQuery("cp:ai", async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!mayPost(ctx)) return;
    const s = rubricScreen();
    await ctx
      .editMessageText(s.text, { parse_mode: "HTML", reply_markup: s.kb })
      .catch(() => ctx.reply(s.text, { parse_mode: "HTML", reply_markup: s.kb }));
  });

  bot.callbackQuery(/^cp:ai:([a-z]{2,12})$/, async (ctx) => {
    if (!mayPost(ctx) || !ctx.from) return void (await ctx.answerCallbackQuery());
    const rubric = rubricById(ctx.match[1]);
    if (!rubric) return void (await ctx.answerCallbackQuery());
    if (rubric.id === "own") {
      await ctx.answerCallbackQuery();
      awaitingTopic.set(ctx.from.id, Date.now() + TOPIC_WAIT_MS);
      return void (await ctx.reply(
        "✍️ О чём написать пост? Одной-двумя фразами, например: «приглашение на выходные в Дубае».",
        keepMessage(),
      ));
    }
    await ctx.answerCallbackQuery({ text: "Пишу пост…" });
    await writeAiPost(ctx, rubric.id);
  });

  // «↻ Другой текст»: the same rubric again, away from the last headline.
  bot.callbackQuery("cp:air", async (ctx) => {
    if (!mayPost(ctx) || !ctx.from) return void (await ctx.answerCallbackQuery());
    const d = aiDrafts.get(ctx.from.id);
    if (!d)
      return void (await ctx.answerCallbackQuery({
        text: "Черновик устарел — выберите рубрику заново.",
        show_alert: true,
      }));
    await ctx.answerCallbackQuery({ text: "Пишу другой вариант…" });
    await writeAiPost(ctx, d.rubric, d.topic, d.headline);
  });

  // The AI text over a real profile cover from the catalogue.
  bot.callbackQuery("cp:aiph", async (ctx) => {
    if (!mayPost(ctx) || !ctx.from) return void (await ctx.answerCallbackQuery());
    const d = aiDrafts.get(ctx.from.id);
    if (!d)
      return void (await ctx.answerCallbackQuery({
        text: "Черновик устарел — выберите рубрику заново.",
        show_alert: true,
      }));
    await ctx.answerCallbackQuery({ text: "Готовлю…" });
    const cover = await catalogueCover();
    const jpg = cover && (await photoPoster(cover.bytes));
    if (!jpg) return void (await ctx.reply("Нет опубликованных анкет с фото."));
    await preview(ctx, d.post, jpg, new InlineKeyboard().text("↻ Другой текст", "cp:air"));
  });

  // The topic for «✍️ Своя тема».
  bot.on("message:text", async (ctx, next) => {
    const uid = ctx.from?.id;
    const until = uid ? awaitingTopic.get(uid) : undefined;
    if (!until || ctx.chat.type !== "private" || ctx.message.text.startsWith("/")) return next();
    awaitingTopic.delete(uid!);
    if (until < Date.now() || !mayPost(ctx)) return next();
    await writeAiPost(ctx, "own", ctx.message.text.trim().slice(0, 400));
  });

  // Publish the previewed poster, exactly as built, to the channel.
  bot.callbackQuery(/^cp:go:([a-z]{3,20})$/, async (ctx) => {
    if (!mayPost(ctx)) return void (await ctx.answerCallbackQuery({ text: "Недостаточно прав." }));
    const post = postOf(ctx.from?.id, ctx.match[1]);
    const built = ctx.from ? lastBuilt.get(ctx.from.id) : undefined;
    if (!post || !ctx.me) return void (await ctx.answerCallbackQuery());
    if (!built || built.key !== post.key)
      return void (await ctx.answerCallbackQuery({
        text: "Превью устарело — откройте пост заново.",
        show_alert: true,
      }));
    const settings = await getSettings().catch(() => ({}) as Record<string, string>);
    const chatId = channelChatId(settings.info_channel);
    if (!chatId)
      return void (await ctx.answerCallbackQuery({ text: "Канал не настроен.", show_alert: true }));
    await ctx.answerCallbackQuery({ text: "Публикую…" });
    try {
      const sent = await ctx.api.sendPhoto(chatId, new InputFile(built.jpg, `${post.key}.jpg`), {
        caption: post.caption,
        parse_mode: "HTML",
        reply_markup: postMarkup(ctx.me.username, post),
      });
      const link = channelPostUrl(settings.info_channel, sent.message_id);
      await ctx.editMessageReplyMarkup().catch(() => {});
      await ctx.reply(
        `✅ Опубликовано в канале${link ? `: ${link}` : "."}`,
        keepMessage({ link_preview_options: { is_disabled: true } }),
      );
    } catch (e) {
      recordBotError(e);
      await ctx.reply(
        "❌ Не удалось опубликовать. Проверьте, что бот — администратор канала с правом публикации, " +
          "и что канал указан верно в «Настройки → 📢 Канал анкет».",
        keepMessage(),
      );
    }
  });

  // Save the previewed post as a code: sending «@<bot> <code>» in any chat then
  // offers this exact post to send on (like @PostBot). Admins only; the code is
  // kept under the admin who made it.
  bot.callbackQuery(/^cp:save:([a-z]{3,20})$/, async (ctx) => {
    if (!mayPost(ctx) || !ctx.from || !ctx.me)
      return void (await ctx.answerCallbackQuery({ text: "Недостаточно прав." }));
    const post = postOf(ctx.from.id, ctx.match[1]);
    const shot = lastFileId.get(ctx.from.id);
    if (!post || !shot || shot.key !== post.key)
      return void (await ctx.answerCallbackQuery({
        text: "Превью устарело — откройте пост заново.",
        show_alert: true,
      }));
    await ctx.answerCallbackQuery({ text: "Сохраняю…" });
    try {
      const buttons = postMarkup(ctx.me.username, post).inline_keyboard.map((row) =>
        row.flatMap((b) => ("url" in b && b.url ? [{ text: b.text, url: b.url }] : [])),
      );
      const code = await savePost(ctx.from.id, {
        photoFileId: shot.fileId,
        caption: post.caption,
        buttons,
        label: post.label,
      });
      await ctx.reply(
        `💾 Пост сохранён.\n\nКод: <code>${code}</code>\n\n` +
          `Чтобы отправить его в любом чате, наберите в поле ввода:\n` +
          `<code>@${ctx.me.username} ${code}</code>\nи выберите пост из списка.\n\n` +
          `Свои сохранённые посты: /posts`,
        keepMessage({ parse_mode: "HTML" as const }),
      );
    } catch (e) {
      recordBotError(e);
      await ctx.reply("❌ Не удалось сохранить пост. Попробуйте ещё раз.", keepMessage());
    }
  });

  // Schedule the previewed post: ask for a time, then store it for the
  // background publisher (src/bot/scheduled-posts-run.ts).
  bot.callbackQuery(/^cp:sched:([a-z]{3,20})$/, async (ctx) => {
    if (!mayPost(ctx) || !ctx.from || !ctx.me)
      return void (await ctx.answerCallbackQuery({ text: "Недостаточно прав." }));
    const post = postOf(ctx.from.id, ctx.match[1]);
    const shot = lastFileId.get(ctx.from.id);
    if (!post || !shot || shot.key !== post.key)
      return void (await ctx.answerCallbackQuery({
        text: "Превью устарело — откройте пост заново.",
        show_alert: true,
      }));
    const settings = await getSettings().catch(() => ({}) as Record<string, string>);
    if (!channelChatId(settings.info_channel))
      return void (await ctx.answerCallbackQuery({ text: "Канал не настроен.", show_alert: true }));
    await ctx.answerCallbackQuery();
    const buttons = postMarkup(ctx.me.username, post).inline_keyboard.map((row) =>
      row.flatMap((b) => ("url" in b && b.url ? [{ text: b.text, url: b.url }] : [])),
    );
    awaitingSchedule.set(ctx.from.id, {
      key: post.key,
      fileId: shot.fileId,
      caption: post.caption,
      label: post.label,
      buttons,
      channel: settings.info_channel ?? "",
      until: Date.now() + SCHEDULE_WAIT_MS,
    });
    await ctx.reply(
      "⏰ Во сколько опубликовать? Напишите время по Москве:\n" +
        "• <code>19:00</code> — сегодня (или завтра, если уже прошло)\n" +
        "• <code>завтра 19:00</code>\n" +
        "• <code>25.11 19:00</code> или <code>25.11.2026 19:00</code>",
      keepMessage({ parse_mode: "HTML" as const }),
    );
  });

  // The admin's reply with the time for a post they are scheduling.
  bot.on("message:text", async (ctx, next) => {
    const uid = ctx.from?.id;
    const pend = uid ? awaitingSchedule.get(uid) : undefined;
    if (!pend || ctx.chat.type !== "private") return next();
    const text = ctx.message.text.trim();
    // Let commands and saved-post codes fall through to their own handlers.
    if (text.startsWith("/")) return next();
    if (pend.until < Date.now() || !mayPost(ctx)) {
      awaitingSchedule.delete(uid!);
      return next();
    }
    const parsed = parseScheduleTime(text);
    if ("error" in parsed) {
      return void (await ctx.reply(parsed.error, keepMessage()));
    }
    awaitingSchedule.delete(uid!);
    try {
      await schedulePost(uid!, {
        channel: pend.channel,
        photoFileId: pend.fileId,
        caption: pend.caption,
        buttons: pend.buttons,
        label: pend.label,
        publishAt: parsed.at,
      });
      await ctx.reply(
        `✅ Запланировано: «${pend.label || "пост"}» выйдет ${formatMoscow(parsed.at)}.\n\n` +
          `Список отложенных: /scheduled`,
        keepMessage(),
      );
    } catch (e) {
      recordBotError(e);
      await ctx.reply("❌ Не удалось запланировать пост. Попробуйте ещё раз.", keepMessage());
    }
  });

  // Pending scheduled posts: when each goes out, and how to cancel.
  bot.command("scheduled", async (ctx) => {
    if (!mayPost(ctx) || !ctx.from) return;
    const posts = await listScheduledPosts(ctx.from.id).catch(() => []);
    if (!posts.length)
      return void (await ctx.reply(
        "Отложенных постов нет. Соберите пост в «📣 Посты для канала» и нажмите «⏰ Запланировать».",
        keepMessage(),
      ));
    const lines = posts.map(
      (p) =>
        `• ${formatMoscow(new Date(p.publishAt))} — ${p.label || "пост"}  ·  отменить: /unschedule_${p.id}`,
    );
    await ctx.reply(
      `<b>Отложенные посты</b>\n\n${lines.join("\n")}`,
      keepMessage({ parse_mode: "HTML" as const }),
    );
  });

  bot.hears(/^\/unschedule_(\d{1,18})$/, async (ctx) => {
    if (!mayPost(ctx) || !ctx.from) return;
    const ok = await cancelScheduledPost(ctx.from.id, Number(ctx.match[1])).catch(() => false);
    await ctx.reply(
      ok ? "Отложенный пост отменён." : "Пост не найден среди ваших отложенных.",
      keepMessage(),
    );
  });

  // An admin's saved posts: codes, labels and how to delete.
  bot.command("posts", async (ctx) => {
    if (!mayPost(ctx) || !ctx.from) return;
    const posts = await listSavedPosts(ctx.from.id).catch(() => []);
    if (!posts.length)
      return void (await ctx.reply(
        "Сохранённых постов нет. Откройте «📣 Посты для канала», соберите пост и нажмите «💾 Сохранить как код».",
        keepMessage(),
      ));
    const lines = posts.map(
      (p) => `• <code>${p.code}</code> — ${p.label || "пост"}  ·  удалить: /delpost_${p.code}`,
    );
    await ctx.reply(
      `<b>Ваши сохранённые посты</b>\n\n${lines.join("\n")}\n\n` +
        `Отправить пост в любом чате: <code>@${ctx.me?.username} КОД</code>`,
      keepMessage({ parse_mode: "HTML" as const }),
    );
  });

  bot.hears(/^\/delpost_([a-hjkmnp-z2-9]{7})$/, async (ctx) => {
    if (!mayPost(ctx) || !ctx.from) return;
    const ok = await deleteSavedPost(ctx.from.id, ctx.match[1]).catch(() => false);
    await ctx.reply(ok ? "Пост удалён." : "Код не найден среди ваших постов.", keepMessage());
  });

  // An admin sending just a code to the bot gets that post back (picture +
  // caption + buttons), ready to forward anywhere — like @PostBot. Non-admins
  // and unknown codes fall through to the normal handlers.
  bot.hears(/^([a-hjkmnp-z2-9]{7})$/, async (ctx, next) => {
    if (!ctx.from || !mayPost(ctx)) return next();
    const saved = await getSavedPost(ctx.match[1]).catch(() => null);
    if (!saved || saved.adminId !== ctx.from.id) return next();
    const kb = new InlineKeyboard();
    saved.buttons.forEach((row, ri) => {
      if (ri > 0) kb.row();
      for (const b of row) kb.url(b.text, b.url);
    });
    await ctx.api
      .sendPhoto(ctx.chat.id, saved.photoFileId, {
        caption: saved.caption,
        parse_mode: "HTML",
        ...(saved.buttons.length ? { reply_markup: kb } : {}),
      })
      .catch((e) => recordBotError(e));
    await ctx.reply(
      "☝️ Готовый пост. Перешлите его в любой чат, или в поле ввода наберите " +
        `<code>@${ctx.me?.username} ${saved.code}</code>, чтобы отправить сразу.`,
      keepMessage({ parse_mode: "HTML" as const }),
    );
  });
}
