import { GrammyError, InlineKeyboard, type Bot, type Context } from "grammy";
import { dbAvailable, getProfileById, sql } from "@/server/db";
import { addTask, updateClient } from "@/server/crm";
import { claimUnassignedManager } from "@/server/crm-plus";
import { clientBrief } from "@/server/dialogs";
import { sendToGuest } from "@/server/guest-message";
import { newBotUserKeyboard, PROFILE_START_RE, startSourceLabel } from "@/server/inquiry";
import {
  CARDS_SHOWN,
  getNewcomer,
  getNewcomerDigest,
  newcomerCardText,
  newcomerDigestKeyboard,
  newcomerDigestText,
  type Newcomer,
} from "@/server/newcomer-digest";
import { storedGuestLang } from "./guest-lang";
import { viewedProfiles, warmSignalsEnabled } from "@/server/warm-signals";
import { welcomeEnabled } from "@/server/welcome";
import { deliveryFailureOf } from "@/lib/bot-reachability";
import { hasPublicUpdateDate } from "@/lib/freshness";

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

/** Help offered while the guest is choosing: names the last profile they looked at. */
export const WARM_HELP = {
  ru: {
    named: (name: string) =>
      `Вижу, вы смотрели анкету ${name}. Подсказать по ней или подобрать похожие?`,
    any: "Вижу, вы выбираете анкету. Подсказать или подобрать под ваш запрос?",
    tail: "Узнать стоимость бесплатно, я отвечу здесь, конфиденциально.",
  },
  en: {
    named: (name: string) =>
      `I see you looked at ${name}'s profile. Shall I tell you more or suggest similar ones?`,
    any: "I see you're choosing a profile. Can I help or suggest some that fit what you want?",
    tail: "Asking for rates is free; I'll reply here, confidentially.",
  },
  ar: {
    named: (name: string) =>
      `أرى أنك شاهدت ملف ${name}. هل أخبرك المزيد عنه أو أقترح ملفات مشابهة؟`,
    any: "أرى أنك تختار ملفًا. هل أساعدك أو أقترح ما يناسب طلبك؟",
    tail: "الاستفسار عن السعر مجاني، وسأرد هنا بسرية.",
  },
} as const;

export function warmHelp(lang: keyof typeof WARM_HELP, profileName?: string | null): string {
  const t = WARM_HELP[lang];
  return `${profileName ? t.named(profileName) : t.any} ${t.tail}`;
}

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
  return p && p.status === "published" && !p.private && hasPublicUpdateDate(p.updated_at)
    ? p.name
    : null;
}

/** A newcomer's card with the full set of management buttons. */
export async function newcomerCard(p: Newcomer, webAppUrl: string) {
  const source = startSourceLabel(p.startParam, await sharedProfileName(p.startParam));
  return {
    text: newcomerCardText(p, source),
    kb: newBotUserKeyboard(p.tgUserId, p.clientId, webAppUrl, p.username),
  };
}

/** What the new-user alert adds about the arrival: the profile and the day's flow. */
export async function newUserContext(
  startParam: string | null,
): Promise<{ profileName: string | null; newToday?: number; warmup?: boolean }> {
  const profileName = await sharedProfileName(startParam);
  if (!dbAvailable()) return { profileName };
  const warmup = (await welcomeEnabled()) && (await warmSignalsEnabled());
  const [row] = await sql()<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM clients WHERE bot_started_at > now() - interval '24 hours'`.catch(
    () => [] as { n: number }[],
  );
  return { profileName, newToday: row?.n, warmup };
}

const DAY_MS = 24 * 3600_000;
const BLOCKED_NOTE = "🚫 Клиент заблокировал бота";

/** Telegram callback alerts allow up to 200 characters. */
export const IN_APP_ALERT =
  "Telegram не пускает бота в личку (обычно клиент вошёл по кнопке из поста без «Старт»). " +
  "Сообщение сохранено у него в приложении: «Чаты» → менеджер.";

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

  /**
   * Sends a guest a message with a catalogue button; answers the tap on failure.
   * "app" when the guest has no private chat with the bot (came into the Mini
   * App from a post and never pressed «Start»): the text is then saved to their
   * in-app chat with the manager (sendToGuest logs it), where they see it.
   */
  const sendWithCatalogue = async (
    ctx: Context,
    tgId: number,
    text: string,
    lang: keyof typeof NEW_USER_HELLO,
  ): Promise<"sent" | "app" | false> => {
    const open = opts.webAppUrl
      ? new InlineKeyboard().webApp(NEW_USER_HELLO[lang].open, opts.webAppUrl)
      : undefined;
    try {
      await sendToGuest(ctx.api, tgId, text, { reply_markup: open }).catch((e) => {
        // Retry only when Telegram explicitly rejected the optional keyboard.
        // Lost responses and local recording failures do not prove non-delivery.
        const keyboardRejected =
          e instanceof GrammyError &&
          e.error_code === 400 &&
          /^(?:Bad Request:\s*)?(?:BUTTON_(?:TYPE|URL)_INVALID|WEB_APP_URL_INVALID)$/i.test(
            e.description.trim(),
          );
        if (!open || !keyboardRejected) throw e;
        return sendToGuest(ctx.api, tgId, text);
      });
      return "sent";
    } catch (e) {
      const kind = deliveryFailureOf(e);
      if (kind === "chat_not_found") {
        console.warn("[new-user] no private chat, saved in app");
        return "app";
      }
      const text = {
        blocked: "Подтверждена блокировка этого бота. Сообщение не отправлено.",
        deactivated: "Аккаунт клиента деактивирован. Сообщение не отправлено.",
        chat_not_found: "",
        temporary: "Доставка не подтверждена. Проверьте историю перед повторной отправкой.",
        other: "Telegram отклонил отправку. Блокировка не подтверждена.",
      }[kind];
      console.warn("[new-user] guest send not confirmed:", kind);
      await ctx.answerCallbackQuery({ text, show_alert: true }).catch(() => {});
      if (kind === "blocked" && !alreadyNoted(ctx, BLOCKED_NOTE))
        await note(ctx, `${BLOCKED_NOTE} · сообщение не доставлено`);
      return false;
    }
  };

  // Every action re-checks the right: the alert outlives a right taken away.
  bot.callbackQuery(/^nu:/, async (ctx, next) => {
    if (!opts.canAct(ctx.from?.id)) return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    if (!dbAvailable()) return ctx.answerCallbackQuery({ text: "БД не подключена." });
    await next();
  });

  // The newcomer summary on demand, not only in the evening.
  bot.command("newcomers", async (ctx) => {
    if (ctx.chat.type !== "private" || !opts.canAct(ctx.from?.id)) return;
    if (!dbAvailable()) return ctx.reply("БД не подключена.");
    const d = await getNewcomerDigest();
    const text = d && newcomerDigestText(d);
    if (!d || !text) return ctx.reply("За сутки новых пользователей нет, и никто не ждёт ответа.");
    await ctx.reply(text, { parse_mode: "HTML", reply_markup: newcomerDigestKeyboard(d) });
    for (const p of d.people.slice(0, CARDS_SHOWN)) {
      const card = await newcomerCard(p, opts.webAppUrl);
      await ctx.reply(card.text, { parse_mode: "HTML", reply_markup: card.kb });
    }
  });

  // A person from the evening summary: their card with every button.
  bot.callbackQuery(/^nu:open:([0-9a-f-]{36})$/, async (ctx) => {
    const p = await getNewcomer((ctx.match as RegExpMatchArray)[1]).catch(() => null);
    if (!p) return ctx.answerCallbackQuery({ text: "Клиент удалён." });
    await ctx.answerCallbackQuery();
    const card = await newcomerCard(p, opts.webAppUrl);
    await ctx.reply(card.text, { parse_mode: "HTML", reply_markup: card.kb });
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
    const who = whoOf(ctx.from);
    let outcome;
    try {
      outcome = await claimUnassignedManager(clientId, ctx.from.id, who);
    } catch {
      console.warn("[new-user] manager claim not confirmed");
      return ctx.answerCallbackQuery({
        text: "Не удалось подтвердить назначение. Обновите карточку.",
        show_alert: true,
      });
    }
    if (outcome === "missing") return ctx.answerCallbackQuery({ text: "Клиент удалён." });
    if (outcome === "unconfirmed")
      return ctx.answerCallbackQuery({
        text: "Не удалось подтвердить назначение. Обновите карточку.",
      });
    if (outcome === "other") {
      return ctx.answerCallbackQuery({
        text: "Этого клиента уже ведёт другой менеджер.",
        show_alert: true,
      });
    }
    if (outcome === "mine")
      return ctx.answerCallbackQuery({ text: "Клиент уже закреплён за вами." });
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
    const sent = await sendWithCatalogue(ctx, tgId, text, lang);
    if (!sent) return;
    if (sent === "app") {
      await ctx.answerCallbackQuery({ text: IN_APP_ALERT, show_alert: true });
      return note(ctx, `👋 Приветствие ждёт в приложении · ${whoOf(ctx.from)}`);
    }
    await ctx.answerCallbackQuery({ text: "Приветствие отправлено." });
    await note(ctx, `👋 Приветствие отправлено · ${whoOf(ctx.from)}`);
  });

  // While the guest is choosing: offer help about the profile they looked at.
  bot.callbackQuery(/^nu:help:([0-9a-f-]{36})$/, async (ctx) => {
    const clientId = (ctx.match as RegExpMatchArray)[1];
    if (alreadyNoted(ctx, "🤝 Помощь предложена"))
      return ctx.answerCallbackQuery({ text: "Уже предложено." });
    const c = await clientBrief(clientId).catch(() => null);
    if (!c?.tg_user_id) return ctx.answerCallbackQuery({ text: "У клиента нет Telegram." });
    const tgId = Number(c.tg_user_id);
    const lang = await storedGuestLang(tgId);
    const views = await sql()<{ summary: string }[]>`
      SELECT summary FROM client_events
      WHERE client_id = ${clientId} AND kind = 'profile_view'
      ORDER BY created_at DESC LIMIT 20`.catch(() => [] as { summary: string }[]);
    const text = warmHelp(lang, viewedProfiles(views.map((v) => v.summary))[0]);
    const sent = await sendWithCatalogue(ctx, tgId, text, lang);
    if (!sent) return;
    if (sent === "app") {
      await ctx.answerCallbackQuery({ text: IN_APP_ALERT, show_alert: true });
      return note(ctx, `🤝 Помощь предложена в приложении · ${whoOf(ctx.from)}`);
    }
    await ctx.answerCallbackQuery({ text: "Сообщение отправлено." });
    await note(ctx, `🤝 Помощь предложена · ${whoOf(ctx.from)}`);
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
