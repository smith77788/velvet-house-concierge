import type { Bot } from "grammy";
import { hasPerm, isOwnerId } from "@/server/telegram-auth";
import { InlineKeyboard } from "grammy";
import {
  DEFAULT_BASIS,
  addList,
  answerCity,
  decideHeld,
  handleJoinRequest,
  noteLeft,
  passReport,
  reportText,
  setQuiet,
} from "@/server/pass";
import { actorName, audit } from "@/server/crm";
import { recordBotError } from "./status";

// «Пропуск по списку» in the bot: join requests to the agency's resources,
// people leaving them, «Не писать мне», the managers' decisions, and the owner
// sending a list as a file (caption /pass) or asking for the results (/pass).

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

  // Needs "chat_member" in allowed_updates (see launchPolling).
  bot.on("chat_member", async (ctx) => {
    const u = ctx.chatMember;
    const was = u.old_chat_member;
    const now = u.new_chat_member;
    const wasIn =
      ["member", "administrator", "creator"].includes(was.status) ||
      (was.status === "restricted" && was.is_member);
    const isOut = now.status === "left" || now.status === "kicked";
    if (wasIn && isOut) await noteLeft(u.chat.id, now.user.id).catch(() => {});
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
