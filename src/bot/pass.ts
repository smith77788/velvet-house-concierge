import type { Bot } from "grammy";
import { hasPerm, isOwnerId } from "@/server/telegram-auth";
import { InlineKeyboard } from "grammy";
import {
  DEFAULT_BASIS,
  addList,
  answerCity,
  applySetup,
  botMembershipChanged,
  type SetupAction,
  decideHeld,
  handleJoinRequest,
  noteLeft,
  passReport,
  reportText,
  setQuiet,
} from "@/server/pass";
import {
  ANCHOR_RE,
  EXIT_REASONS,
  anchor,
  anchorLink,
  exitReason,
  noteExit,
  noteJoin,
  type ExitReason,
} from "@/server/pass-return";
import { actorName, audit } from "@/server/crm";
import { recordBotError } from "./status";
import { notifyAudienceEvent } from "@/server/audience-alerts";

// «Пропуск по списку» in the bot: join requests to the agency's resources,
// people leaving them, «Не писать мне», the managers' decisions, and the owner
// sending a list as a file (caption /pass) or asking for the results (/pass);
// and bringing people back: the anchor (?start=pa_<city>), the soft-exit note
// when someone leaves, and their return through a personal seat.

const MAX_FILE = 5 * 1024 * 1024;
const CAPTION = /^\s*(?:\/pass\b|пропуск)/i;

const QUIET = {
  ru: "Хорошо, больше не напишем. Доступ в наши пространства у вас остаётся.",
  en: "Done, we won’t write again. Your access to our spaces stays.",
} as const;

export function registerPass(bot: Bot): void {
  bot.on("chat_join_request", async (ctx) => {
    const req = ctx.chatJoinRequest;
    await handleJoinRequest(ctx.api, {
      chat: { id: req.chat.id },
      from: req.from,
      user_chat_id: req.user_chat_id,
    }).catch((e) => {
      console.error("[pass] join request failed:", e);
      recordBotError(e);
    });
  });

  // Zero setup: the bot made an admin of a channel or group offers the owner
  // a card there and then. Private chats go on to the bot's own handler.
  bot.on("my_chat_member", async (ctx, next) => {
    const u = ctx.myChatMember;
    if (u.chat.type === "private") return next();
    await botMembershipChanged(
      ctx.api,
      { id: u.chat.id, type: u.chat.type, title: "title" in u.chat ? u.chat.title : undefined },
      u.old_chat_member as { status: string; can_invite_users?: boolean },
      u.new_chat_member as { status: string; can_invite_users?: boolean },
      u.from,
    ).catch((e) => {
      console.error("[pass] membership change failed:", e);
      recordBotError(e);
    });
  });

  bot.callbackQuery(/^pass_setup:(res|wave|home|no):(-?\d{5,16})$/, async (ctx) => {
    if (!isOwnerId(ctx.from.id)) {
      await ctx.answerCallbackQuery({ text: "Это решает владелец." });
      return;
    }
    await ctx.answerCallbackQuery();
    const line = await applySetup(
      ctx.api,
      ctx.match[1] as SetupAction,
      Number(ctx.match[2]),
      actorName(ctx.from),
    );
    await ctx.editMessageText(line).catch(() => ctx.reply(line));
  });

  // Needs "chat_member" in allowed_updates (see launchPolling).
  bot.on("chat_member", async (ctx) => {
    const u = ctx.chatMember;
    const was = u.old_chat_member;
    const now = u.new_chat_member;
    const wasIn =
      ["member", "administrator", "creator"].includes(was.status) ||
      (was.status === "restricted" && was.is_member);
    const isOut = now.status === "left" || now.status === "kicked";
    const isIn =
      ["member", "administrator", "creator"].includes(now.status) ||
      (now.status === "restricted" && now.is_member);
    // A removal by an admin is not a goodbye: no note for someone kicked.
    if (wasIn && isOut) {
      await noteLeft(u.chat.id, now.user.id).catch(() => {});
      if (now.status === "left")
        await noteExit(ctx.api, u.chat, now.user).catch((e) => recordBotError(e));
    }
    if (!wasIn && isIn) {
      await noteJoin(u.chat.id, now.user.id, u.invite_link?.invite_link).catch(() => {});
      if (u.chat.type === "channel")
        await notifyAudienceEvent({
          kind: "join",
          user: now.user,
          channel: u.chat,
          date: u.date,
        }).catch(recordBotError);
    }
  });

  // Anchor: Start from the welcome subscribes to new profiles of that city.
  bot.command("start", async (ctx, next) => {
    const m = ANCHOR_RE.exec(String(ctx.match ?? ""));
    if (!m || !ctx.from) return next();
    try {
      const r = await anchor(ctx.from.id, m[1]);
      await ctx.reply(
        `✦ Готово. Новые анкеты${r.ruIn ? ` ${r.ruIn}` : ""} будут приходить сюда, не чаще раза в несколько дней, ` +
          "без звука и без лишнего. Отключить в любой момент: /news\n\n" +
          "Если захотите что-то обсудить, просто напишите здесь, менеджер ответит.",
      );
    } catch (e) {
      console.error("[pass] anchor failed:", e);
      recordBotError(e);
      return next();
    }
  });

  bot.callbackQuery(/^pass_why:(\d{1,18}):(noise|irrelevant|privacy|other)$/, async (ctx) => {
    const reason = ctx.match[2] as ExitReason;
    const reply = await exitReason(ctx.match[1], ctx.from.id, reason).catch(() => null);
    await ctx.answerCallbackQuery({ text: EXIT_REASONS[reason] });
    if (reply) await ctx.reply(reply);
  });

  bot.callbackQuery("pass_quiet", async (ctx) => {
    const ru = (ctx.from.language_code ?? "ru").startsWith("ru");
    await setQuiet(ctx.from.id).catch((e) => {
      console.error("[pass] quiet failed:", e);
      recordBotError(e);
    });
    await ctx.answerCallbackQuery();
    await ctx.editMessageReplyMarkup().catch(() => {});
    await ctx.reply(ru ? QUIET.ru : QUIET.en);
  });

  // Handshake: the city named in the welcome opens that city's catalogue.
  bot.callbackQuery(/^pass_city:(\d{1,18}):([a-z0-9-]{2,40})$/, async (ctx) => {
    const r = await answerCity(ctx.from.id, ctx.match[1], ctx.match[2]).catch((e) => {
      console.error("[pass] city failed:", e);
      recordBotError(e);
      return null;
    });
    await ctx.answerCallbackQuery(r ? { text: `Запомнили: ${r.city}` } : undefined);
    if (!r) return;
    const kb = new InlineKeyboard();
    if (r.catalogUrl) kb.webApp(`✦ Анкеты ${r.ruIn}`, r.catalogUrl).row();
    // The anchor: one tap and the bot may write to them for good.
    const sub = anchorLink(ctx.me.username, ctx.match[2]);
    if (sub) kb.url(`🔔 Присылать новые анкеты ${r.ruIn}`, sub).row();
    for (const o of r.others) kb.url(`✦ ${o.title}`, o.inviteLink).row();
    kb.text("Не писать мне", "pass_quiet");
    await ctx
      .editMessageText(
        `✦ Готово. Подборку ${r.ruIn} мы открыли для вас, она в один тап ниже. ` +
          "Всё строго конфиденциально, менеджер ответит прямо в этом чате.",
        { reply_markup: kb },
      )
      .catch(() => {});
  });

  bot.callbackQuery(/^pass_(ok|no):(\d{1,18}):(\d{1,18})$/, async (ctx) => {
    if (!hasPerm(ctx.from.id, "leads")) {
      await ctx.answerCallbackQuery({ text: "Нет прав на это действие." });
      return;
    }
    const ok = ctx.match[1] === "ok";
    const res = await decideHeld(
      ctx.api,
      ctx.match[2],
      Number(ctx.match[3]),
      ok,
      actorName(ctx.from),
    );
    await ctx.answerCallbackQuery({
      text: res === "gone" ? "Заявку уже рассмотрели или отозвали" : ok ? "Впустили" : "Отклонили",
    });
    await ctx.editMessageReplyMarkup().catch(() => {});
    if (res === "done")
      await ctx
        .reply(`${ok ? "✅ Впустил" : "✖️ Отклонил"}: ${actorName(ctx.from)}`, {
          reply_parameters: { message_id: ctx.callbackQuery.message?.message_id ?? 0 },
        })
        .catch(() => {});
  });

  bot.command("pass", async (ctx, next) => {
    if (ctx.chat.type !== "private" || !isOwnerId(ctx.from?.id)) return next();
    const r = await passReport();
    await ctx.reply(
      reportText(r) +
        "\n\nЧтобы добавить людей, пришлите сюда файл со списком (Telegram ID или @username) с подписью /pass.",
      { parse_mode: "HTML" },
    );
  });

  bot.on("message:document", async (ctx, next) => {
    if (ctx.chat.type !== "private" || !isOwnerId(ctx.from.id)) return next();
    if (!CAPTION.test(ctx.message.caption ?? "")) return next();
    const doc = ctx.message.document;
    if ((doc.file_size ?? 0) > MAX_FILE) {
      await ctx.reply("Файл больше 5 МБ. Пришлите только столбец с ID или @username.");
      return;
    }
    try {
      const file = await ctx.api.getFile(doc.file_id);
      const res = await fetch(
        `https://api.telegram.org/file/bot${process.env.BOT_TOKEN}/${file.file_path}`,
        // Bot updates are handled one at a time: a stalled download must not hold them.
        { signal: AbortSignal.timeout(30_000) },
      );
      if (!res.ok) throw new Error(`download ${res.status}`);
      const text = await res.text();
      const title = (doc.file_name ?? "Участники чата").replace(/\.[a-z0-9]+$/i, "");
      const r = await addList({ title, basis: DEFAULT_BASIS, text, actor: actorName(ctx.from) });
      await audit(ctx.from, "pass_list", `«${title}»: ${r.added}`);
      await ctx.reply(
        `✦ Список «${title}» принят: ${r.added} человек.\n` +
          (r.byPhoneOrEmail
            ? `Из них по телефону или почте нашли в базе: ${r.byPhoneOrEmail}.\n`
            : "") +
          (r.unmatched
            ? `Телефонов и почт без Telegram в базе: ${r.unmatched}, их бот узнать не сможет.\n`
            : "") +
          "\nТеперь им открыт мгновенный вход во все ваши ресурсы: каждый, кто нажмёт на ссылку в закреплённой витрине, войдёт без ожидания. " +
          "Записано основание: согласие при вступлении в чат.\n\nРезультат: /pass",
      );
    } catch (e) {
      const msg = (e as Error)?.message ?? "";
      await ctx.reply(
        /Telegram ID|согласие/.test(msg)
          ? msg
          : "Не удалось прочитать файл. Попробуйте .txt или .csv.",
      );
    }
  });
}
