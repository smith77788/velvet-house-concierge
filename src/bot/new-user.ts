import { InlineKeyboard, type Bot, type Context } from "grammy";
import { dbAvailable, getProfileById, sql } from "@/server/db";
import { addTask, updateClient } from "@/server/crm";
import { assignManager } from "@/server/crm-plus";
import { clientBrief } from "@/server/dialogs";
import { sendToGuest } from "@/server/guest-message";
import { newBotUserKeyboard, PROFILE_START_RE } from "@/server/inquiry";
import { storedGuestLang } from "./guest-lang";

/** A short hello from a person, not a sales pitch: the guest only opened the bot. */
export const NEW_USER_HELLO = {
  ru: {
    hello: "Здравствуйте! Я менеджер Trump Curves и на связи прямо в этом чате.",
    profile: (name: string) => `Вижу, вы смотрели анкету ${name}. Могу рассказать о ней подробнее.`,
    offer:
      "Помогу подобрать анкету и расскажу про доступ. Пишите в любое время, всё конфиденциально.",
    open: "✦ Открыть каталог",
  },
  en: {
    hello: "Hello! I'm a Trump Curves manager and I'm right here in this chat.",
    profile: (name: string) =>
      `I see you looked at ${name}'s profile. I can tell you more about it.`,
    offer:
      "I can help you choose a profile and explain how access works. Write any time, everything stays private.",
    open: "✦ Open the catalogue",
  },
  ar: {
    hello: "مرحبًا! أنا مدير في Trump Curves ومتواجد هنا في هذه المحادثة.",
    profile: (name: string) => `أرى أنك شاهدت ملف ${name}. يمكنني أن أخبرك المزيد عنه.`,
    offer: "سأساعدك في اختيار الملف وأشرح لك طريقة الوصول. اكتب في أي وقت، كل شيء سري.",
    open: "✦ افتح الكتالوج",
  },
} as const;

/** The hello in the guest's language, naming the profile they came for. */
export function newUserHello(
  lang: keyof typeof NEW_USER_HELLO,
  profileName?: string | null,
): string {
  const t = NEW_USER_HELLO[lang];
  return [t.hello, profileName ? t.profile(profileName) : null, t.offer].filter(Boolean).join(" ");
}

/** The name of the profile a shared link points to, if there is one. */
async function sharedProfileName(startParam: string | null | undefined): Promise<string | null> {
  const shared = PROFILE_START_RE.exec(startParam ?? "");
  if (!shared || !dbAvailable()) return null;
  const p = await getProfileById(shared[2].toLowerCase()).catch(() => null);
  return p?.name ?? null;
}

/** What the new-user alert adds about the arrival: the profile and the day's flow. */
export async function newUserContext(
  startParam: string | null,
): Promise<{ profileName: string | null; newToday?: number }> {
  const profileName = await sharedProfileName(startParam);
  if (!dbAvailable()) return { profileName };
  const [row] = await sql()<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM clients WHERE bot_started_at > now() - interval '24 hours'`.catch(
    () => [] as { n: number }[],
  );
  return { profileName, newToday: row?.n };
}

const DAY_MS = 24 * 3600_000;

type Options = { canAct: (id?: number) => boolean; webAppUrl: string };

export function registerNewUserActions(bot: Bot, opts: Options): void {
  const whoOf = (from: { username?: string; first_name?: string }) =>
    from.username ? "@" + from.username : from.first_name || "админ";

  /** Adds a line under the alert and keeps its formatting and buttons. */
  const note = async (ctx: Context, line: string) => {
    const msg = ctx.callbackQuery?.message;
    const base = (msg && "text" in msg ? msg.text : "") || "";
    await ctx
      .editMessageText(`${base}\n${line}`, {
        entities: msg && "entities" in msg ? msg.entities : undefined,
        reply_markup: msg && "reply_markup" in msg ? msg.reply_markup : undefined,
      })
      .catch(() => {});
  };
  const alreadyNoted = (ctx: Context, mark: string) => {
    const msg = ctx.callbackQuery?.message;
    return ((msg && "text" in msg ? msg.text : "") || "").includes(mark);
  };

  // Every action re-checks the right: the alert outlives a right taken away.
  bot.callbackQuery(/^nu:/, async (ctx, next) => {
    if (!opts.canAct(ctx.from?.id)) return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    if (!dbAvailable()) return ctx.answerCallbackQuery({ text: "БД не подключена." });
    await next();
  });

  // Black list: the first tap asks, the second confirms.
  bot.callbackQuery(/^nu:(block|menu):(\d{1,15}):([0-9a-f-]{36})$/, async (ctx) => {
    const [, action, tgId, clientId] = ctx.match as RegExpMatchArray;
    await ctx.answerCallbackQuery();
    const c = await clientBrief(clientId).catch(() => null);
    await ctx
      .editMessageReplyMarkup({
        reply_markup: newBotUserKeyboard(
          Number(tgId),
          clientId,
          opts.webAppUrl,
          c?.tg_username,
          action === "block",
        ),
      })
      .catch(() => {});
  });

  bot.callbackQuery(/^nu:blk:([0-9a-f-]{36})$/, async (ctx) => {
    const clientId = (ctx.match as RegExpMatchArray)[1];
    const who = whoOf(ctx.from);
    try {
      await updateClient(clientId, { status: "blocked" }, who);
    } catch (e) {
      console.warn("[new-user] black list failed:", (e as Error).message);
      return ctx.answerCallbackQuery({ text: "Не удалось: клиент удалён?", show_alert: true });
    }
    await ctx.answerCallbackQuery({ text: "Клиент в чёрном списке." });
    const card = opts.webAppUrl
      ? new InlineKeyboard().webApp(
          "Карточка клиента",
          `${opts.webAppUrl}/admin?client=${clientId}`,
        )
      : undefined;
    const msg = ctx.callbackQuery.message;
    const base = (msg && "text" in msg ? msg.text : "") || "";
    await ctx
      .editMessageText(`${base}\n⛔ В чёрном списке · ${who}`, {
        entities: msg && "entities" in msg ? msg.entities : undefined,
        reply_markup: card,
      })
      .catch(() => {});
  });

  // The manager claims the client, so colleagues don't write to them twice.
  bot.callbackQuery(/^nu:take:([0-9a-f-]{36})$/, async (ctx) => {
    const clientId = (ctx.match as RegExpMatchArray)[1];
    const c = await clientBrief(clientId).catch(() => null);
    if (!c) return ctx.answerCallbackQuery({ text: "Клиент удалён." });
    if (c.manager_id && Number(c.manager_id) !== ctx.from.id) {
      return ctx.answerCallbackQuery({
        text: "Этого клиента уже ведёт другой менеджер.",
        show_alert: true,
      });
    }
    const who = whoOf(ctx.from);
    if (!c.manager_id) await assignManager(clientId, ctx.from.id, who);
    await ctx.answerCallbackQuery({ text: "Клиент закреплён за вами." });
    if (!alreadyNoted(ctx, "🙋 Ведёт:")) await note(ctx, `🙋 Ведёт: ${who}`);
  });

  // A personal hello in the guest's language, once per client.
  bot.callbackQuery(/^nu:hi:([0-9a-f-]{36})$/, async (ctx) => {
    const clientId = (ctx.match as RegExpMatchArray)[1];
    if (alreadyNoted(ctx, "👋 Приветствие отправлено"))
      return ctx.answerCallbackQuery({ text: "Приветствие уже отправлено." });
    const c = await clientBrief(clientId).catch(() => null);
    if (!c?.tg_user_id) return ctx.answerCallbackQuery({ text: "У клиента нет Telegram." });
    const tgId = Number(c.tg_user_id);
    const lang = await storedGuestLang(tgId);
    const [row] = await sql()<{ start_param: string | null }[]>`
      SELECT start_param FROM clients WHERE id = ${clientId}`.catch(() => []);
    const text = newUserHello(lang, await sharedProfileName(row?.start_param));
    const open = opts.webAppUrl
      ? new InlineKeyboard().webApp(NEW_USER_HELLO[lang].open, opts.webAppUrl)
      : undefined;
    try {
      // A rejected Web App button must not cost the hello itself.
      await sendToGuest(ctx.api, tgId, text, { reply_markup: open }).catch((e) =>
        open ? sendToGuest(ctx.api, tgId, text) : Promise.reject(e),
      );
    } catch (e) {
      console.warn("[new-user] hello failed:", (e as Error).message);
      return ctx.answerCallbackQuery({
        text: "Не удалось написать клиенту (остановил бота?).",
        show_alert: true,
      });
    }
    await ctx.answerCallbackQuery({ text: "Приветствие отправлено." });
    await note(ctx, `👋 Приветствие отправлено · ${whoOf(ctx.from)}`);
  });

  // A task for tomorrow: the reminder arrives with the client card button.
  bot.callbackQuery(/^nu:rem:([0-9a-f-]{36})$/, async (ctx) => {
    const clientId = (ctx.match as RegExpMatchArray)[1];
    if (alreadyNoted(ctx, "⏰ Напомню"))
      return ctx.answerCallbackQuery({ text: "Напоминание уже стоит." });
    try {
      await addTask(clientId, {
        text: "Новый пользователь бота: узнать, нашёл ли то, что искал, и предложить доступ",
        dueAt: new Date(Date.now() + DAY_MS),
        author: whoOf(ctx.from),
        assigneeId: ctx.from.id,
      });
    } catch (e) {
      console.warn("[new-user] reminder failed:", (e as Error).message);
      return ctx.answerCallbackQuery({ text: "Не удалось: клиент удалён?", show_alert: true });
    }
    await ctx.answerCallbackQuery({ text: "Напомню завтра в это же время." });
    await note(ctx, `⏰ Напомню завтра · ${whoOf(ctx.from)}`);
  });
}
