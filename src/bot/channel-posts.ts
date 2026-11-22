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

type Btn = { text: string } & ({ app: string } | { start: string });

type Post = {
  /** Matches a poster key in promo-card.ts. */
  key: string;
  /** Short label for the admin list. */
  label: string;
  /** Channel caption (Telegram HTML, ≤ 1024). */
  caption: string;
  /** The guest-facing call-to-action buttons. */
  buttons: Btn[][];
};

const SEE: Btn = { text: "✦ Смотреть анкеты", app: "profiles" };
const CLUB: Btn = { text: "💎 Закрытый каталог", app: "premium" };

export const CHANNEL_POSTS: Post[] = [
  {
    key: "girls",
    label: "🔥 Живые анкеты",
    caption:
      "🔥 <b>Листай. Выбирай. Пиши.</b>\n\n" +
      "Анкеты с настоящими фото — без фильтров и сюрпризов.\n\n✓ видно, кто свободен сегодня\n✓ всё анонимно, прямо в Telegram\n✓ консьерж всегда на связи\n\nЖми кнопку и смотри 👇\n<i>Trump Curves · 18+</i>",
    buttons: [[SEE], [CLUB]],
  },
  {
    key: "premium",
    label: "💎 Закрытый каталог",
    caption:
      "💎 <b>Сюда попадают не все</b>\n\n" +
      "Закрытый каталог: ТОП-модели, медийные лица и блогеры, которых нет в открытом доступе.\n\n✓ только для своих\n✓ строгая конфиденциальность\n\nУзнай, как попасть 👇\n<i>Trump Curves · 18+</i>",
    buttons: [[{ text: "💎 Как попасть", app: "premium" }], [SEE]],
  },
  {
    key: "evening",
    label: "🥂 Вечер под ключ",
    caption:
      "🥂 <b>Опишите вечер одной фразой</b>\n\n" +
      "«Завтра в девять, ужин и продолжение» — этого достаточно. Спутницу, ресторан и детали консьерж соберёт сам.\n\n✓ без долгих переписок\n✓ без лишних вопросов\n\nПопробуйте 👇\n<i>Trump Curves · 18+</i>",
    buttons: [[{ text: "🌙 Описать вечер", start: "evening" }], [SEE]],
  },
  {
    key: "privacy",
    label: "🛡 Полная анонимность",
    caption:
      "🛡 <b>Никто не узнает</b>\n\n" +
      "Ни звонков, ни имён, ни следов в телефоне: всё общение — внутри Telegram.\n\n✓ исчезающий чат\n✓ тихие уведомления\n✓ проверка, что вы пишете именно нам\n\nСмотрите спокойно 👇\n<i>Trump Curves · 18+</i>",
    buttons: [[{ text: "🛡 Как отличить нас от подделок", app: "verify" }], [SEE]],
  },
  {
    key: "today",
    label: "✨ Свободны сегодня",
    caption:
      "✨ <b>Планы на вечер?</b>\n\n" +
      "В каталоге видно, кто свободен уже сегодня. Не нужно ждать выходных.\n\n✓ актуальная доступность\n✓ настоящие фото\n✓ всё решается в пару сообщений\n\nПосмотреть, кто свободен 👇\n<i>Trump Curves · 18+</i>",
    buttons: [[SEE], [CLUB]],
  },
  {
    key: "elite",
    label: "✨ Элитный эскорт",
    caption:
      "👑 <b>Спутница вашего уровня</b>\n\n" +
      "Для ужина, закрытого события или деловой поездки — с ней не стыдно появиться где угодно.\n\n✓ стиль и манеры\n✓ полная конфиденциальность\n\nВыберите свою 👇\n<i>Trump Curves · 18+</i>",
    buttons: [[SEE], [CLUB]],
  },
  {
    key: "travel",
    label: "✈️ Сопровождение в поездке",
    caption:
      "✈️ <b>Летите не один</b>\n\n" +
      "Дубай, Москва и другие города: спутница составит компанию в поездке, а детали возьмёт на себя консьерж.\n\n✓ анкеты с отметкой «выезд»\n✓ всё решается в Telegram\n\nОбсудить поездку 👇\n<i>Trump Curves · 18+</i>",
    buttons: [[{ text: "✈️ Обсудить поездку", start: "evening" }], [SEE]],
  },
  {
    key: "verified",
    label: "✅ Проверенные анкеты",
    caption:
      "✅ <b>На фото — она. И на встрече — она</b>\n\n" +
      "Анкеты с настоящими фото и подтверждением вживую. Без подделок и чужих снимков.\n\n✓ проверка анкет\n✓ защита от фейковых аккаунтов\n\nКак мы проверяем 👇\n<i>Trump Curves · 18+</i>",
    buttons: [[{ text: "🛡 Как мы проверяем", app: "verify" }], [SEE]],
  },
  {
    key: "concierge",
    label: "🛎 Личный консьерж",
    caption:
      "🛎 <b>Просто скажите, чего хочется</b>\n\n" +
      "Ресторан, трансфер, спутница, сюрприз — консьерж соберёт вечер под ключ и не задаст лишних вопросов.\n\nНапишите одной фразой 👇\n<i>Trump Curves · 18+</i>",
    buttons: [[{ text: "🌙 Собрать вечер", start: "evening" }], [SEE]],
  },
  {
    key: "gift",
    label: "🎁 Подарить доступ",
    caption:
      "🎁 <b>Подарок, который точно запомнят</b>\n\n" +
      "Доступ в закрытый каталог для друга. Анонимно: он не узнает, от кого.\n\nВыбрать подарок 👇\n<i>Trump Curves · 18+</i>",
    buttons: [[{ text: "🎁 Выбрать подарок", start: "gift" }], [SEE]],
  },
  {
    key: "vip",
    label: "🥂 VIP-вечер",
    caption:
      "🥂 <b>Вечер по высшему разряду</b>\n\n" +
      "Когда нужен не просто вечер, а впечатление. Первому запросу консьерж уделит особое внимание.\n\nЗаказать вечер 👇\n<i>Trump Curves · 18+</i>",
    buttons: [[{ text: "🥂 Заказать вечер", start: "evening" }], [CLUB]],
  },
];

const byKey = new Map(CHANNEL_POSTS.map((p) => [p.key, p]));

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

const listScreen = () => {
  const kb = new InlineKeyboard();
  for (const p of CHANNEL_POSTS) kb.text(p.label, `cp:p:${p.key}`).row();
  kb.text("« Настройки", "m:more");
  return {
    text:
      "<b>📣 Посты для канала</b>\n\n" +
      "Готовые брендовые посты. Выберите пост, затем — какой под ним фон: " +
      "ваше фото, обложка из каталога, ИИ-фон или готовая картинка. Посмотрите превью и опубликуйте.",
    kb,
  };
};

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
    if (channelChatId(settings.info_channel))
      bar.row().text("📣 Опубликовать в канал", `cp:go:${post.key}`);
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
    const s = listScreen();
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
    const post = byKey.get(wait.key);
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
      const jpg = bytes && (await brandedFromPhoto(post.key, Buffer.from(bytes)));
      if (!jpg) return void (await ctx.reply("Не удалось обработать фото. Пришлите другое."));
      await preview(ctx, post, jpg);
    } catch (e) {
      recordBotError(e);
      await ctx.reply("Не удалось обработать фото. Попробуйте ещё раз.").catch(() => {});
    }
  });

  // Publish the previewed poster, exactly as built, to the channel.
  bot.callbackQuery(/^cp:go:([a-z]{3,20})$/, async (ctx) => {
    if (!mayPost(ctx)) return void (await ctx.answerCallbackQuery({ text: "Недостаточно прав." }));
    const post = byKey.get(ctx.match[1]);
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
    const post = byKey.get(ctx.match[1]);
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
