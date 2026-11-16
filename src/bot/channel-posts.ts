import { InlineKeyboard, InputFile, type Bot, type Context } from "grammy";
import type { InlineKeyboardButton } from "grammy/types";
import { getSettings } from "@/server/db";
import { channelChatId, channelPostUrl, channelUrl } from "@/server/channel";
import { hasPerm } from "@/server/telegram-auth";
import { PROMO_CARD_KEYS, promoCardJpeg } from "@/server/promo-card";
import { keepMessage } from "./screen";
import { recordBotError } from "./status";

// Ready-made promo posts for the agency's channel. The owner opens
// «📣 Посты для канала» in the admin settings, previews a post exactly as guests
// will see it (a branded poster + caption + buttons), and publishes it to the
// info channel with one tap. The posters live in src/server/promo-card.ts; here
// we hold the caption and the call-to-action buttons for each, and the flow.
//
// Callback data: "cp:list" · "cp:p:<key>" · "cp:go:<key>".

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
      "🔥 <b>Посмотри, какие тут девушки</b>\n\n" +
      "Настоящие фото, свободные сегодня, всё анонимно и прямо в Telegram. Жми 👇\n<i>18+</i>",
    buttons: [[SEE], [CLUB]],
  },
  {
    key: "premium",
    label: "💎 Закрытый каталог",
    caption:
      "💎 <b>Закрытый каталог</b>\n\n" +
      "ТОП-модели, медийные личности и блогеры, которых нет в открытом доступе. " +
      "Только для своих, строго конфиденциально.\n<i>18+</i>",
    buttons: [[{ text: "💎 Как попасть", app: "premium" }], [SEE]],
  },
  {
    key: "evening",
    label: "🥂 Вечер под ключ",
    caption:
      "🥂 <b>Вечер под ключ</b>\n\n" +
      "Спутница, ресторан, поездка, событие: консьерж соберёт всё сам и не задаст лишних вопросов. " +
      "Опишите вечер одной фразой.\n<i>18+</i>",
    buttons: [[{ text: "🌙 Описать вечер", start: "evening" }], [SEE]],
  },
  {
    key: "privacy",
    label: "🛡 Полная анонимность",
    caption:
      "🛡 <b>Полная анонимность</b>\n\n" +
      "Без звонков и лишних вопросов, всё в Telegram. Конфиденциальность прежде всего.\n<i>18+</i>",
    buttons: [[{ text: "🛡 Как отличить нас от подделок", app: "verify" }], [SEE]],
  },
  {
    key: "today",
    label: "✨ Свободны сегодня",
    caption:
      "✨ <b>Свободны сегодня</b>\n\n" +
      "Выберите спутницу на вечер за минуту, прямо в Telegram. Живые фото и актуальная доступность.\n<i>18+</i>",
    buttons: [[SEE], [CLUB]],
  },
];

const byKey = new Map(CHANNEL_POSTS.map((p) => [p.key, p]));

// Every post must map to a real poster, or the preview would 404.
if (process.env.NODE_ENV !== "production") {
  for (const p of CHANNEL_POSTS)
    if (!PROMO_CARD_KEYS.includes(p.key)) throw new Error(`channel post «${p.key}» has no poster`);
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

/** The poster for a post: the public URL when we have one, else freshly rendered bytes. */
async function poster(key: string, webAppUrl: string): Promise<string | InputFile | null> {
  if (webAppUrl.startsWith("https://")) return `${webAppUrl}/share/promo/${key}.jpg`;
  const jpg = await promoCardJpeg(key);
  return jpg ? new InputFile(jpg, `${key}.jpg`) : null;
}

const listScreen = () => {
  const kb = new InlineKeyboard();
  for (const p of CHANNEL_POSTS) kb.text(p.label, `cp:p:${p.key}`).row();
  kb.text("« Настройки", "m:more");
  return {
    text:
      "<b>📣 Посты для канала</b>\n\n" +
      "Готовые брендовые посты с нашим фирменным изображением. Откройте пост, " +
      "посмотрите, как он будет выглядеть, и опубликуйте в канал одной кнопкой.",
    kb,
  };
};

export function registerChannelPosts(
  bot: Bot,
  opts: { isAdmin: (id?: number) => boolean; webAppUrl: string },
): void {
  const mayPost = (ctx: Context) => opts.isAdmin(ctx.from?.id) && hasPerm(ctx.from?.id, "settings");

  bot.callbackQuery("cp:list", async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!mayPost(ctx)) return;
    const s = listScreen();
    await ctx
      .editMessageText(s.text, { parse_mode: "HTML", reply_markup: s.kb })
      .catch(() => ctx.reply(s.text, { parse_mode: "HTML", reply_markup: s.kb }));
  });

  // Preview: the poster, the real caption and buttons, then a publish/close bar.
  bot.callbackQuery(/^cp:p:([a-z]{3,20})$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!mayPost(ctx)) return;
    const post = byKey.get(ctx.match[1]);
    if (!post || !ctx.me) return;
    const img = await poster(post.key, opts.webAppUrl);
    if (!img) {
      await ctx.reply("Не удалось подготовить изображение. Попробуйте ещё раз.").catch(() => {});
      return;
    }
    // keepMessage: the preview is a real message, not the live menu screen.
    await ctx.api
      .sendPhoto(ctx.chat!.id, img, {
        caption: post.caption,
        parse_mode: "HTML",
        reply_markup: postMarkup(ctx.me.username, post),
        ...keepMessage(),
      })
      .catch((e) => {
        recordBotError(e);
        return ctx.reply("Не удалось показать превью. Попробуйте ещё раз.").catch(() => {});
      });
    const settings = await getSettings().catch(() => ({}) as Record<string, string>);
    const channel = channelChatId(settings.info_channel);
    const where = channelUrl(settings.info_channel) ?? channel ?? "";
    const bar = new InlineKeyboard()
      .text("📣 Опубликовать в канал", `cp:go:${post.key}`)
      .row()
      .text("« К постам", "cp:list");
    await ctx.reply(
      channel
        ? `Опубликовать этот пост в канал${where ? ` ${where}` : ""}?`
        : "⚠️ Канал не настроен. Укажите его в «Настройки → 📢 Канал анкет», затем вернитесь сюда.",
      { ...keepMessage(), reply_markup: channel ? bar : undefined },
    );
  });

  bot.callbackQuery(/^cp:go:([a-z]{3,20})$/, async (ctx) => {
    if (!mayPost(ctx)) return void (await ctx.answerCallbackQuery({ text: "Недостаточно прав." }));
    const post = byKey.get(ctx.match[1]);
    if (!post || !ctx.me) return void (await ctx.answerCallbackQuery());
    const settings = await getSettings().catch(() => ({}) as Record<string, string>);
    const chatId = channelChatId(settings.info_channel);
    if (!chatId) {
      await ctx.answerCallbackQuery({ text: "Канал не настроен.", show_alert: true });
      return;
    }
    await ctx.answerCallbackQuery({ text: "Публикую…" });
    const img = await poster(post.key, opts.webAppUrl);
    if (!img) {
      await ctx.reply("Не удалось подготовить изображение. Попробуйте ещё раз.").catch(() => {});
      return;
    }
    try {
      const sent = await ctx.api.sendPhoto(chatId, img, {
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
}
