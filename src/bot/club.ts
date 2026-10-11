import { InlineKeyboard, type Bot } from "grammy";
import { dbAvailable } from "@/server/db";
import { escapeHtml as esc, notifyAdmins } from "@/server/inquiry";
import {
  CLUB_DESCRIPTION,
  CLUB_PLANS,
  clubPrices,
  encodePayload,
  findPayment,
  formatDate,
  getClubStats,
  getMembership,
  getPlan,
  grantMembership,
  accessRequestKeyboard,
  accessRequestText,
  markRefunded,
  parsePayload,
  recordPayment,
} from "@/server/club";
import { recordBotError } from "./status";

type ClubOptions = { isAdmin: (id?: number) => boolean; webAppUrl: string };

const PLAN_LABEL: Record<string, string> = { month: "30 дней", year: "12 месяцев" };

/** Benefits shown in the bot. Concierge service only — never a paid meeting. */
export const CLUB_BENEFITS = [
  "• закрытый каталог: ТОП-модели, медийные персоны и блогеры, которых нет в открытом доступе",
  "• приоритет: ваши запросы консьерж берёт в работу первыми",
  "• личный консьерж на всё время членства",
  "• помощь с логистикой: рестораны, трансферы, мероприятия",
  "• приглашения на закрытые светские события клуба",
];

const PAYSUPPORT_TEXT = [
  "<b>Поддержка по оплате</b>",
  "Если с оплатой членства что-то пошло не так, напишите сюда одним сообщением, " +
    "что случилось, и консьерж ответит лично.",
  "Возврат звёзд возможен, если клубом ещё не пользовались.",
].join("\n");

const TERMS_TEXT = [
  "<b>Условия клуба</b>",
  "1. Только для совершеннолетних (18+).",
  "2. Членство оплачивает доступ к закрытому каталогу и консьерж-сервис: приоритетную " +
    "обработку запросов, личного консьержа и организацию логистики. Оно не является оплатой встреч или каких-либо " +
    "интимных услуг и не гарантирует согласия какой-либо модели на встречу.",
  "3. Оплата в Telegram Stars. Срок членства продлевается с даты окончания текущего.",
  "4. Вопросы по оплате и возвратам: /paysupport.",
].join("\n");

async function clubText(userId: number | undefined): Promise<string> {
  const prices = await clubPrices();
  const lines = ["<b>💎 Клуб RASPUTIN</b>", "", ...CLUB_BENEFITS, ""];
  if (userId && dbAvailable()) {
    const m = await getMembership(userId);
    if (m.active && m.expiresAt) lines.push(`Вы в клубе до <b>${formatDate(m.expiresAt)}</b>.`, "");
  }
  for (const p of CLUB_PLANS) lines.push(`${PLAN_LABEL[p.id]} — ${prices[p.id]} ⭐`);
  lines.push("", "Оплата в Telegram Stars. Условия: /terms");
  return lines.join("\n");
}

async function clubKeyboard(webAppUrl: string): Promise<InlineKeyboard> {
  const prices = await clubPrices();
  const kb = new InlineKeyboard();
  for (const p of CLUB_PLANS) {
    kb.text(`${PLAN_LABEL[p.id]} · ${prices[p.id]} ⭐`, `club:buy:${p.id}`).row();
  }
  kb.text("🔑 Запросить доступ через менеджера", "club:ask").row();
  if (webAppUrl) kb.webApp("Открыть клуб в приложении", `${webAppUrl}/club`);
  return kb;
}

async function statsText(): Promise<string> {
  if (!dbAvailable()) return "БД не подключена: платежи клуба не сохраняются.";
  const s = await getClubStats();
  const recent = s.recent.map(
    (r) =>
      `${r.status === "refunded" ? "↩︎" : "✓"} ${formatDate(r.created_at)} · ` +
      `${r.tg_username ? "@" + esc(r.tg_username) : r.tg_user_id} · ` +
      `${PLAN_LABEL[r.plan] ?? esc(r.plan)} · ${r.stars} ⭐\n<code>${esc(r.charge_id)}</code>`,
  );
  return [
    "<b>💎 Клуб: статистика</b>",
    `Активных членов: ${s.activeMembers}`,
    `Оплат: ${s.payments}, получено: ${s.paidStars} ⭐`,
    "",
    recent.length ? "<b>Последние оплаты</b>\n" + recent.join("\n") : "Оплат пока нет.",
    "",
    "Цены: /set club_price_month 1500 · /set club_price_year 12000",
    "Возврат: /refund &lt;код оплаты&gt;",
  ].join("\n");
}

export function registerClub(bot: Bot, opts: ClubOptions): void {
  bot.command("club", async (ctx) => {
    if (opts.isAdmin(ctx.from?.id)) {
      await ctx.reply(await statsText(), { parse_mode: "HTML" });
    }
    await ctx.reply(await clubText(ctx.from?.id), {
      parse_mode: "HTML",
      reply_markup: await clubKeyboard(opts.webAppUrl),
    });
  });

  // Telegram requires bots that take payments to answer /paysupport and /terms.
  bot.command("paysupport", (ctx) => ctx.reply(PAYSUPPORT_TEXT, { parse_mode: "HTML" }));
  bot.command("terms", (ctx) => ctx.reply(TERMS_TEXT, { parse_mode: "HTML" }));

  bot.callbackQuery(/^club:buy:([a-z]+)$/, async (ctx) => {
    const plan = getPlan((ctx.match as RegExpMatchArray)[1]);
    if (!plan || !ctx.from) return ctx.answerCallbackQuery({ text: "Тариф не найден." });
    if (!dbAvailable()) {
      return ctx.answerCallbackQuery({ text: "Оплата временно недоступна.", show_alert: true });
    }
    await ctx.answerCallbackQuery();
    const stars = (await clubPrices())[plan.id];
    await ctx.replyWithInvoice(
      plan.title,
      CLUB_DESCRIPTION,
      encodePayload(plan, ctx.from.id, stars),
      "XTR",
      [{ label: plan.title, amount: stars }],
    );
  });

  // A guest asks for access; every admin gets approve/decline buttons.
  bot.callbackQuery("club:ask", async (ctx) => {
    const sent = await notifyAdmins(
      accessRequestText(ctx.from, "бот"),
      accessRequestKeyboard(ctx.from.id),
    );
    await ctx.answerCallbackQuery({
      text: sent
        ? "Запрос отправлен менеджеру. Ответ придёт сюда."
        : "Не удалось связаться с менеджером. Попробуйте позже.",
      show_alert: true,
    });
  });

  bot.callbackQuery(/^club:(grant|deny):(\d{1,20})(?::(\d{1,4}))?$/, async (ctx) => {
    if (!opts.isAdmin(ctx.from?.id)) {
      return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    }
    const [, action, rawId, rawDays] = ctx.match as RegExpMatchArray;
    const userId = Number(rawId);
    const who = ctx.from.username ? "@" + ctx.from.username : ctx.from.first_name;
    const base =
      (ctx.callbackQuery.message && "text" in ctx.callbackQuery.message
        ? ctx.callbackQuery.message.text
        : "") || "";
    let outcome: string;
    if (action === "grant") {
      if (!dbAvailable()) {
        return ctx.answerCallbackQuery({ text: "БД не подключена.", show_alert: true });
      }
      const days = Math.min(Math.max(Number(rawDays) || 30, 1), 3660);
      const until = formatDate(await grantMembership(userId, days));
      outcome = `✅ Доступ выдан до ${until} · ${who}`;
      await ctx.api
        .sendMessage(
          userId,
          `✦ <b>Доступ в клуб RASPUTIN открыт</b> до <b>${until}</b>.\n` +
            "Закрытый каталог — в приложении, раздел «Клуб».",
          {
            parse_mode: "HTML",
            reply_markup: opts.webAppUrl
              ? new InlineKeyboard().webApp("Открыть закрытый каталог", `${opts.webAppUrl}/club`)
              : undefined,
          },
        )
        .catch((e) => console.warn("[club] could not notify member:", (e as Error).message));
    } else {
      outcome = `✖ Отказано · ${who}`;
      await ctx.api
        .sendMessage(userId, "Спасибо за интерес к клубу. Сейчас менеджер не может открыть доступ.")
        .catch((e) => console.warn("[club] could not notify guest:", (e as Error).message));
    }
    await ctx.answerCallbackQuery({ text: outcome });
    await ctx
      .editMessageText(`${base.replace(/\n\n(✅|✖) .*$/s, "")}\n\n${outcome}`, {
        reply_markup: action === "grant" ? undefined : accessRequestKeyboard(userId),
      })
      .catch(() => {});
  });

  bot.callbackQuery("club:stats", async (ctx) => {
    if (!opts.isAdmin(ctx.from?.id)) {
      return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    }
    await ctx.answerCallbackQuery();
    await ctx.reply(await statsText(), { parse_mode: "HTML" });
  });

  // Last check before Telegram charges the user. Rejecting here costs nothing.
  bot.on("pre_checkout_query", async (ctx) => {
    const q = ctx.preCheckoutQuery;
    const payload = parsePayload(q.invoice_payload);
    let error: string | null = null;
    if (!payload) error = "Этот счёт устарел. Откройте клуб заново.";
    else if (!dbAvailable()) error = "Оплата временно недоступна. Попробуйте позже.";
    else if (q.currency !== "XTR" || q.total_amount !== payload.stars) error = "Неверная сумма.";
    else if (payload.userId !== q.from.id) error = "Этот счёт выписан на другой аккаунт.";
    else if ((await clubPrices())[payload.plan.id] !== payload.stars) {
      error = "Цена изменилась. Откройте клуб заново, чтобы увидеть новую.";
    }
    try {
      await (error
        ? ctx.answerPreCheckoutQuery(false, { error_message: error })
        : ctx.answerPreCheckoutQuery(true));
    } catch (e) {
      console.error("[club] answerPreCheckoutQuery failed:", e);
      recordBotError(e);
    }
  });

  bot.on("message:successful_payment", async (ctx) => {
    const sp = ctx.message.successful_payment;
    const payload = parsePayload(sp.invoice_payload);
    const from = ctx.from;
    if (!payload || sp.currency !== "XTR") {
      console.error("[club] successful_payment with unknown payload:", sp.invoice_payload);
      await notifyAdmins(
        `⚠️ Оплата с неизвестным счётом от <code>${from.id}</code>: ${sp.total_amount} ` +
          `${esc(sp.currency)}\n<code>${esc(sp.telegram_payment_charge_id)}</code>`,
      );
      return;
    }
    try {
      const res = await recordPayment({
        userId: from.id,
        username: from.username ?? null,
        plan: payload.plan,
        stars: sp.total_amount,
        chargeId: sp.telegram_payment_charge_id,
      });
      if (res.duplicate) return;
      const until = res.expiresAt ? formatDate(res.expiresAt) : "—";
      await ctx.reply(
        [
          "✦ <b>Добро пожаловать в клуб RASPUTIN.</b>",
          `Членство действует до <b>${until}</b>.`,
          "Ваши запросы теперь идут консьержу в приоритете. Всё строго конфиденциально.",
        ].join("\n"),
        { parse_mode: "HTML" },
      );
      await notifyAdmins(
        [
          "💎 <b>Новая оплата клуба</b>",
          `От: ${from.username ? "@" + esc(from.username) : esc(from.first_name)} (<code>${from.id}</code>)`,
          `Тариф: ${PLAN_LABEL[payload.plan.id]} · ${sp.total_amount} ⭐`,
          `Членство до: ${until}`,
          `Код оплаты: <code>${esc(sp.telegram_payment_charge_id)}</code>`,
        ].join("\n"),
      );
    } catch (e) {
      // The money is taken: never stay silent. Admins get the charge id to fix it by hand.
      console.error("[club] recordPayment failed:", e);
      recordBotError(e);
      await notifyAdmins(
        `❗️ Оплата клуба получена, но НЕ сохранена. Пользователь <code>${from.id}</code>, ` +
          `${sp.total_amount} ⭐, код <code>${esc(sp.telegram_payment_charge_id)}</code>. ` +
          "Проверьте БД; при необходимости верните оплату командой /refund.",
      );
      await ctx.reply("Оплата получена. Консьерж подтвердит членство лично в ближайшее время.");
    }
  });

  bot.command("refund", async (ctx) => {
    if (!opts.isAdmin(ctx.from?.id)) return;
    if (!dbAvailable()) return ctx.reply("БД не подключена (DATABASE_URL).");
    const chargeId = ctx.match?.toString().trim();
    if (!chargeId) return ctx.reply("Формат: /refund <код оплаты> (код есть в /club).");
    const pay = await findPayment(chargeId);
    if (!pay) return ctx.reply("Оплата с таким кодом не найдена.");
    if (pay.status === "refunded") return ctx.reply("Эта оплата уже возвращена.");
    try {
      await ctx.api.refundStarPayment(Number(pay.tg_user_id), chargeId);
    } catch (e) {
      console.error("[club] refundStarPayment failed:", e);
      return ctx.reply(`Telegram отклонил возврат: ${(e as Error).message}`);
    }
    await markRefunded(chargeId);
    await ctx.reply(`↩︎ Возвращено ${pay.stars} ⭐, срок членства уменьшен на ${pay.days} дн.`);
  });
}
