import { InlineKeyboard, type Api, type Bot, type Context } from "grammy";
import { dbAvailable } from "@/server/db";
import { escapeHtml as esc, notifyAdmins } from "@/server/inquiry";
import {
  ALL_CITIES,
  CLUB_DESCRIPTION,
  CLUB_PLANS,
  clubPrices,
  describeGrants,
  encodePayload,
  findPayment,
  formatDate,
  getAccess,
  getClubStats,
  getPlan,
  grantAccess,
  invoiceTitle,
  isValidScope,
  priceFor,
  scopeLabel,
  accessRequestKeyboard,
  accessRequestText,
  markRefunded,
  parsePayload,
  recordPayment,
  revokeAccess,
  listActiveGrants,
  takeDueReminders,
  type Reminder,
} from "@/server/club";
import { CITIES } from "@/lib/cities";
import { adminIds } from "@/server/telegram-auth";
import {
  createBill,
  decideReceipt,
  formatRub,
  getManualPayment,
  logClientHistory,
  manualSettings,
  manualStats,
  openBillFor,
  paymentCode,
  submitReceipt,
  REQUISITES_KEY,
  type ManualPayment,
} from "@/server/club-manual";
import { recordBotError } from "./status";

type ClubOptions = { isAdmin: (id?: number) => boolean; webAppUrl: string };

const PLAN_LABEL: Record<string, string> = { month: "30 дней", year: "12 месяцев" };

const PAYSUPPORT_TEXT = [
  "<b>Поддержка по оплате</b>",
  "Если с оплатой доступа что-то пошло не так, напишите сюда одним сообщением, " +
    "что случилось, и менеджер ответит лично.",
  "Возврат звёзд возможен, если закрытым каталогом ещё не пользовались.",
].join("\n");

const TERMS_TEXT = [
  "<b>Условия закрытого каталога</b>",
  "1. Только для совершеннолетних (18+).",
  "2. Оплата открывает просмотр анкет закрытого каталога на выбранный срок. Это не " +
    "оплата встреч или каких-либо услуг моделей и не гарантия согласия модели на встречу. " +
    "Условия встречи согласовываются с консьержем отдельно.",
  "3. Оплата в Telegram Stars. Срок доступа продлевается с даты окончания текущего.",
  "4. Доступ также может выдать менеджер.",
  "5. Вопросы по оплате и возвратам: /paysupport.",
].join("\n");

async function clubText(userId: number | undefined): Promise<string> {
  const prices = await clubPrices();
  const lines = [
    "<b>🔒 Закрытый каталог RASPUTIN</b>",
    "",
    "ТОП-модели, медийные личности, блогеры и другие известные люди, которых нет в " +
      "открытом каталоге. Анкеты видны только после оплаты доступа или по решению менеджера.",
    "",
  ];
  if (userId && dbAvailable()) {
    const grants = await getAccess(userId);
    if (grants.length) lines.push(`Ваш доступ: ${esc(describeGrants(grants))}.`, "");
  }
  lines.push("<b>Все города</b>");
  for (const p of CLUB_PLANS) lines.push(`${p.label} — ${prices.all[p.id]} ⭐`);
  lines.push("", "<b>Один город на выбор</b>");
  for (const p of CLUB_PLANS) lines.push(`${p.label} — ${prices.city[p.id]} ⭐`);
  lines.push("", "Оплата в Telegram Stars. Условия: /terms");
  return lines.join("\n");
}

async function clubKeyboard(webAppUrl: string): Promise<InlineKeyboard> {
  const prices = await clubPrices();
  const kb = new InlineKeyboard();
  for (const p of CLUB_PLANS) {
    kb.text(`Все города · ${p.label} · ${prices.all[p.id]} ⭐`, `club:buy:${p.id}:all`).row();
  }
  kb.text("🏙 Выбрать один город", "club:cities").row();
  kb.text("🔑 Получить доступ через менеджера", "club:ask:all").row();
  if (webAppUrl) kb.webApp("Открыть закрытый каталог", `${webAppUrl}/premium`);
  return kb;
}

function citiesKeyboard(): InlineKeyboard {
  const kb = new InlineKeyboard();
  CITIES.forEach((c, i) => {
    kb.text(c.ru, `club:city:${c.slug}`);
    if (i % 2 === 1) kb.row();
  });
  return kb.row().text("« Все города", "club:home");
}

async function cityKeyboard(slug: string): Promise<InlineKeyboard> {
  const prices = await clubPrices();
  const kb = new InlineKeyboard();
  for (const p of CLUB_PLANS) {
    kb.text(`${p.label} · ${prices.city[p.id]} ⭐`, `club:buy:${p.id}:${slug}`).row();
  }
  kb.text("🔑 Доступ через менеджера", `club:ask:${slug}`).row();
  return kb.text("« Другой город", "club:cities");
}

function cityText(slug: string): string {
  return (
    `<b>🔒 Закрытый каталог · ${esc(scopeLabel(slug))}</b>\n` +
    "Доступ к закрытым анкетам только этого города. Открывается сразу после оплаты."
  );
}

async function statsText(): Promise<string> {
  if (!dbAvailable()) return "БД не подключена: оплаты закрытого каталога не сохраняются.";
  const s = await getClubStats();
  const m = await manualStats();
  const { requisites } = await manualSettings();
  const manualLine =
    `По реквизитам: подтверждено ${m.confirmed} на ${formatRub(m.rub)}` +
    (m.waiting ? `, ждут проверки: ${m.waiting}` : "") +
    (m.billed ? `, счетов без квитанции: ${m.billed}` : "");
  const recent = s.recent.map(
    (r) =>
      `${r.status === "refunded" ? "↩︎" : "✓"} ${formatDate(r.created_at)} · ` +
      `${r.tg_username ? "@" + esc(r.tg_username) : r.tg_user_id} · ` +
      `${esc(scopeLabel(r.scope))} · ${PLAN_LABEL[r.plan] ?? esc(r.plan)} · ${r.stars} ⭐\n` +
      `<code>${esc(r.charge_id)}</code>`,
  );
  return [
    "<b>🔒 Закрытый каталог: оплаты</b>",
    `С открытым доступом: ${s.activeMembers}`,
    `Оплат: ${s.payments}, получено: ${s.paidStars} ⭐`,
    "",
    recent.length ? "<b>Последние оплаты</b>\n" + recent.join("\n") : "Оплат пока нет.",
    "",
    "Цены, все города: /set club_price_month 1500 · /set club_price_year 12000",
    "Цены, один город: /set club_price_city_month 900 · /set club_price_city_year 7000",
    "Возврат: /refund &lt;код оплаты&gt;",
    "Выдать доступ: /grant &lt;id&gt; &lt;дней&gt; [город|all] · закрыть: /revoke &lt;id&gt; [город|all]",
    "Кто с доступом: /members",
    "",
    manualLine,
    `Реквизиты: /set ${REQUISITES_KEY} &lt;текст&gt;${requisites ? "" : " (не заданы)"}`,
    "Цены по реквизитам, ₽: /set club_rub_month · club_rub_year · club_rub_city_month · club_rub_city_year",
  ].join("\n");
}

/** Parse "moscow", "Москва", "all", "все" into a scope; undefined when unknown. */
function parseScopeArg(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const v = raw.trim().toLowerCase();
  if (v === "all" || v === "все" || v === "всё") return ALL_CITIES;
  const city = CITIES.find((c) => c.slug === v || c.ru.toLowerCase() === v);
  return city?.slug;
}

/**
 * The closed-catalogue offer, also used by the deep links t.me/<bot>?start=premium
 * (all cities) and ?start=premium_<city slug> (straight to that city's prices).
 */
export async function sendClubOffer(
  ctx: Context,
  webAppUrl: string,
  scope?: string,
): Promise<void> {
  if (scope && scope !== ALL_CITIES && isValidScope(scope)) {
    await ctx.reply(cityText(scope), {
      parse_mode: "HTML",
      reply_markup: await cityKeyboard(scope),
    });
    return;
  }
  await ctx.reply(await clubText(ctx.from?.id), {
    parse_mode: "HTML",
    reply_markup: await clubKeyboard(webAppUrl),
  });
}

function renewKeyboard(scope: string, webAppUrl: string, stillOpen: boolean): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const p of CLUB_PLANS) kb.text(`Продлить · ${p.label}`, `club:buy:${p.id}:${scope}`).row();
  if (scope !== ALL_CITIES) kb.text("Все города сразу", "club:home").row();
  if (webAppUrl && stillOpen) kb.webApp("Открыть закрытый каталог", `${webAppUrl}/premium`);
  return kb;
}

async function sendReminder(api: Api, r: Reminder, webAppUrl: string): Promise<void> {
  // A user who also holds a longer grant that covers this scope needs no nudge.
  const covered = (await getAccess(r.userId)).some(
    (g) =>
      (g.scope === ALL_CITIES || g.scope === r.scope) &&
      new Date(g.expiresAt).getTime() > r.expiresAt.getTime() + 60_000,
  );
  if (covered) return;
  const where = esc(scopeLabel(r.scope));
  const text =
    r.kind === "soon"
      ? `⏳ Доступ к закрытому каталогу (${where}) заканчивается <b>${formatDate(r.expiresAt)}</b>.\n` +
        "Продлите сейчас: новый срок добавится к текущему."
      : `🔒 Доступ к закрытому каталогу (${where}) закончился.\n` +
        "Продлите, чтобы снова видеть закрытые анкеты.";
  await api.sendMessage(r.userId, text, {
    parse_mode: "HTML",
    reply_markup: renewKeyboard(r.scope, webAppUrl, r.kind === "soon"),
  });
}

let reminderTimer: ReturnType<typeof setInterval> | null = null;

/** Hourly sweep: "ends soon" three days ahead and "ended" once, with renew buttons. */
export function startClubReminders(api: Api, webAppUrl: string): void {
  if (reminderTimer || !dbAvailable()) return;
  const sweep = async () => {
    try {
      for (const r of await takeDueReminders()) {
        await sendReminder(api, r, webAppUrl).catch((e) =>
          console.warn("[club] reminder not delivered:", (e as Error).message),
        );
      }
    } catch (e) {
      console.error("[club] reminder sweep failed:", e);
    }
  };
  setTimeout(sweep, 60_000).unref?.();
  reminderTimer = setInterval(sweep, 60 * 60_000);
  reminderTimer.unref?.();
}

const PLAN_ONLY = /^(month|year)$/;

function who(from: { username?: string; first_name?: string; id: number }): string {
  return from.username ? "@" + from.username : from.first_name || String(from.id);
}

function billLabel(p: Pick<ManualPayment, "scope" | "days">): string {
  return `${scopeLabel(p.scope)} · ${PLAN_LABEL[p.days === 365 ? "year" : "month"] ?? p.days + " дн."}`;
}

async function billKeyboard(userId: number, scope: string): Promise<InlineKeyboard> {
  const { rub } = await manualSettings();
  const kb = new InlineKeyboard();
  const scopes = scope === ALL_CITIES ? [ALL_CITIES] : [scope, ALL_CITIES];
  for (const sc of scopes) {
    for (const p of CLUB_PLANS) {
      const price = rub[sc === ALL_CITIES ? "all" : "city"][p.id];
      kb.text(
        `💳 ${scopeLabel(sc)} · ${p.label} · ${formatRub(price)}`,
        `club:billp:${userId}:${p.id}:${sc}`,
      ).row();
    }
  }
  return kb.text("« Назад", `club:billx:${userId}:${scope}`);
}

function receiptCaption(
  p: ManualPayment,
  from: { username?: string; first_name?: string; id: number },
) {
  return [
    "🧾 Квитанция об оплате закрытого каталога",
    `От: ${who(from)} (${from.id})`,
    `Доступ: ${billLabel(p)}`,
    `Сумма: ${formatRub(p.amount_rub)} · код ${paymentCode(p.id)}`,
    "",
    "Проверьте поступление и подтвердите: доступ откроется сразу.",
  ].join("\n");
}

/**
 * Receipts for bank-transfer bills. Registered before every other message
 * handler so a photo or PDF from a guest with an open bill is never taken as
 * a profile upload or a chat message; everything else passes through.
 */
export function registerClubReceipts(bot: Bot, opts: ClubOptions): void {
  bot.on(["message:photo", "message:document"], async (ctx, next) => {
    if (ctx.chat.type !== "private" || !ctx.from || opts.isAdmin(ctx.from.id) || !dbAvailable()) {
      return next();
    }
    let bill: ManualPayment | null = null;
    try {
      bill = await openBillFor(ctx.from.id);
    } catch (e) {
      console.error("[club] open bill lookup failed:", e);
    }
    if (!bill) return next();
    const photo = ctx.message.photo?.at(-1);
    const doc = ctx.message.document;
    const fileId = photo?.file_id ?? doc?.file_id;
    if (!fileId) return next();
    const kind = photo ? "photo" : "document";
    if (!(await submitReceipt(bill.id, fileId, kind))) return next();

    const caption = receiptCaption(bill, ctx.from);
    const kb = new InlineKeyboard()
      .text("✅ Подтвердить и открыть доступ", `club:mp:ok:${bill.id}`)
      .row()
      .text("✖ Оплата не найдена", `club:mp:no:${bill.id}`);
    let sent = 0;
    for (const id of adminIds()) {
      try {
        if (kind === "photo") await ctx.api.sendPhoto(id, fileId, { caption, reply_markup: kb });
        else await ctx.api.sendDocument(id, fileId, { caption, reply_markup: kb });
        sent++;
      } catch (e) {
        console.warn("[club] receipt not delivered to admin:", (e as Error).message);
      }
    }
    await logClientHistory(
      ctx.from,
      "club_receipt",
      `Квитанция об оплате закрытого каталога: ${billLabel(bill)}, ${formatRub(bill.amount_rub)}`,
    );
    await ctx.reply(
      sent
        ? "✦ Квитанция получена. Менеджер проверит оплату и откроет доступ, вы получите сообщение здесь."
        : "✦ Квитанция получена. Менеджер проверит её в ближайшее время.",
    );
  });
}

export function registerClub(bot: Bot, opts: ClubOptions): void {
  bot.command(["premium", "club"], async (ctx) => {
    if (opts.isAdmin(ctx.from?.id)) {
      await ctx.reply(await statsText(), { parse_mode: "HTML" });
    }
    await sendClubOffer(ctx, opts.webAppUrl);
  });

  startClubReminders(bot.api, opts.webAppUrl);

  bot.command("grant", async (ctx) => {
    if (!opts.isAdmin(ctx.from?.id)) return;
    if (!dbAvailable()) return ctx.reply("БД не подключена (DATABASE_URL).");
    const [rawId, rawDays, rawScope] = (ctx.match?.toString() ?? "").trim().split(/\s+/);
    const userId = Number(rawId);
    const days = Number(rawDays);
    const scope = rawScope ? parseScopeArg(rawScope) : ALL_CITIES;
    if (
      !Number.isSafeInteger(userId) ||
      userId <= 0 ||
      !Number.isInteger(days) ||
      days < 1 ||
      days > 3660 ||
      !scope
    ) {
      return ctx.reply(
        "Формат: /grant <id пользователя> <дней> [город|all], например /grant 123456 30 moscow",
      );
    }
    const until = formatDate(await grantAccess(userId, scope, days));
    const where = scopeLabel(scope);
    await ctx.api
      .sendMessage(
        userId,
        `✦ <b>Закрытый каталог RASPUTIN открыт</b> (${esc(where)}) до <b>${until}</b>.`,
        {
          parse_mode: "HTML",
          reply_markup: opts.webAppUrl
            ? new InlineKeyboard().webApp("Открыть закрытый каталог", `${opts.webAppUrl}/premium`)
            : undefined,
        },
      )
      .catch((e) => console.warn("[club] could not notify member:", (e as Error).message));
    await ctx.reply(`✅ Доступ (${where}) для ${userId} до ${until}.`);
  });

  bot.command("revoke", async (ctx) => {
    if (!opts.isAdmin(ctx.from?.id)) return;
    if (!dbAvailable()) return ctx.reply("БД не подключена (DATABASE_URL).");
    const [rawId, rawScope] = (ctx.match?.toString() ?? "").trim().split(/\s+/);
    const userId = Number(rawId);
    const scope = rawScope ? parseScopeArg(rawScope) : undefined;
    if (!Number.isSafeInteger(userId) || userId <= 0 || (rawScope && !scope)) {
      return ctx.reply(
        "Формат: /revoke <id пользователя> [город|all]. Без города закрывает весь доступ.",
      );
    }
    const n = await revokeAccess(userId, scope);
    await ctx.reply(n ? `Доступ закрыт (${n}).` : "Активного доступа не найдено.");
  });

  bot.command("members", async (ctx) => {
    if (!opts.isAdmin(ctx.from?.id)) return;
    if (!dbAvailable()) return ctx.reply("БД не подключена (DATABASE_URL).");
    const rows = await listActiveGrants(40);
    if (!rows.length) return ctx.reply("Сейчас ни у кого нет доступа к закрытому каталогу.");
    const lines = rows.map(
      (r) =>
        `${r.tg_username ? "@" + esc(r.tg_username) : ""} <code>${r.tg_user_id}</code> · ` +
        `${esc(scopeLabel(r.scope))} · до ${formatDate(r.expires_at)}`,
    );
    await ctx.reply(["<b>С доступом (скоро заканчиваются сверху)</b>", ...lines].join("\n"), {
      parse_mode: "HTML",
    });
  });

  // Telegram requires bots that take payments to answer /paysupport and /terms.
  bot.command("paysupport", (ctx) => ctx.reply(PAYSUPPORT_TEXT, { parse_mode: "HTML" }));
  bot.command("terms", (ctx) => ctx.reply(TERMS_TEXT, { parse_mode: "HTML" }));

  bot.callbackQuery("club:home", async (ctx) => {
    await ctx.answerCallbackQuery();
    await ctx
      .editMessageText(await clubText(ctx.from.id), {
        parse_mode: "HTML",
        reply_markup: await clubKeyboard(opts.webAppUrl),
      })
      .catch(() => {});
  });

  bot.callbackQuery("club:cities", async (ctx) => {
    await ctx.answerCallbackQuery();
    await ctx
      .editMessageText("<b>🏙 Закрытый каталог одного города</b>\nВыберите город:", {
        parse_mode: "HTML",
        reply_markup: citiesKeyboard(),
      })
      .catch(() => {});
  });

  bot.callbackQuery(/^club:city:([a-z][a-z-]{0,40})$/, async (ctx) => {
    const slug = (ctx.match as RegExpMatchArray)[1];
    if (!isValidScope(slug)) return ctx.answerCallbackQuery({ text: "Город не найден." });
    await ctx.answerCallbackQuery();
    await ctx
      .editMessageText(cityText(slug), {
        parse_mode: "HTML",
        reply_markup: await cityKeyboard(slug),
      })
      .catch(() => {});
  });

  bot.callbackQuery(/^club:buy:([a-z]+)(?::([a-z][a-z-]{0,40}))?$/, async (ctx) => {
    const [, planId, rawScope] = ctx.match as RegExpMatchArray;
    const plan = getPlan(planId);
    const scope = rawScope ?? ALL_CITIES;
    if (!plan || !isValidScope(scope) || !ctx.from) {
      return ctx.answerCallbackQuery({ text: "Тариф не найден." });
    }
    if (!dbAvailable()) {
      return ctx.answerCallbackQuery({ text: "Оплата временно недоступна.", show_alert: true });
    }
    await ctx.answerCallbackQuery();
    const stars = priceFor(await clubPrices(), plan, scope);
    const title = invoiceTitle(plan, scope);
    await ctx.replyWithInvoice(
      title,
      CLUB_DESCRIPTION,
      encodePayload(plan, scope, ctx.from.id, stars),
      "XTR",
      [{ label: title, amount: stars }],
    );
  });

  // A guest asks for access; every admin gets approve/decline buttons.
  bot.callbackQuery(/^club:ask(?::([a-z][a-z-]{0,40}))?$/, async (ctx) => {
    const scope = (ctx.match as RegExpMatchArray)[1] ?? ALL_CITIES;
    if (!isValidScope(scope)) return ctx.answerCallbackQuery({ text: "Город не найден." });
    const sent = await notifyAdmins(
      accessRequestText(ctx.from, "бот", scope),
      accessRequestKeyboard(ctx.from.id, scope),
    );
    await ctx.answerCallbackQuery({
      text: sent
        ? "Запрос отправлен менеджеру. Ответ придёт сюда."
        : "Не удалось связаться с менеджером. Попробуйте позже.",
      show_alert: true,
    });
  });

  bot.callbackQuery(
    /^club:(grant|deny):(\d{1,20})(?::(\d{1,4}))?(?::([a-z][a-z-]{0,40}))?$/,
    async (ctx) => {
      if (!opts.isAdmin(ctx.from?.id)) {
        return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
      }
      const [, action, rawId, rawDays, rawScope] = ctx.match as RegExpMatchArray;
      const scope = rawScope ?? ALL_CITIES;
      if (!isValidScope(scope)) return ctx.answerCallbackQuery({ text: "Город не найден." });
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
        const until = formatDate(await grantAccess(userId, scope, days));
        const where = scopeLabel(scope);
        outcome = `✅ Доступ (${where}) выдан до ${until} · ${who}`;
        await ctx.api
          .sendMessage(
            userId,
            `✦ <b>Закрытый каталог RASPUTIN открыт</b> (${esc(where)}) до <b>${until}</b>.`,
            {
              parse_mode: "HTML",
              reply_markup: opts.webAppUrl
                ? new InlineKeyboard().webApp(
                    "Открыть закрытый каталог",
                    `${opts.webAppUrl}/premium`,
                  )
                : undefined,
            },
          )
          .catch((e) => console.warn("[club] could not notify member:", (e as Error).message));
      } else {
        outcome = `✖ Отказано · ${who}`;
        await ctx.api
          .sendMessage(
            userId,
            "Спасибо за интерес к закрытому каталогу. Сейчас менеджер не может открыть доступ.",
          )
          .catch((e) => console.warn("[club] could not notify guest:", (e as Error).message));
      }
      await ctx.answerCallbackQuery({ text: outcome });
      await ctx
        .editMessageText(`${base.replace(/\n\n(✅|✖) .*$/s, "")}\n\n${outcome}`, {
          reply_markup: action === "grant" ? undefined : accessRequestKeyboard(userId, scope),
        })
        .catch(() => {});
    },
  );

  bot.callbackQuery(/^club:bill:(\d{1,20}):([a-z][a-z-]{0,40})$/, async (ctx) => {
    if (!opts.isAdmin(ctx.from?.id)) return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    const [, rawId, scope] = ctx.match as RegExpMatchArray;
    if (!isValidScope(scope)) return ctx.answerCallbackQuery({ text: "Город не найден." });
    const { requisites } = await manualSettings();
    if (!requisites) {
      return ctx.answerCallbackQuery({
        text: `Сначала задайте реквизиты: /set ${REQUISITES_KEY} <банк, получатель, номер карты или счёта>`,
        show_alert: true,
      });
    }
    await ctx.answerCallbackQuery({ text: "Выберите доступ и сумму" });
    await ctx
      .editMessageReplyMarkup({ reply_markup: await billKeyboard(Number(rawId), scope) })
      .catch(() => {});
  });

  bot.callbackQuery(/^club:billx:(\d{1,20}):([a-z][a-z-]{0,40})$/, async (ctx) => {
    if (!opts.isAdmin(ctx.from?.id)) return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    const [, rawId, scope] = ctx.match as RegExpMatchArray;
    await ctx.answerCallbackQuery();
    await ctx
      .editMessageReplyMarkup({ reply_markup: accessRequestKeyboard(Number(rawId), scope) })
      .catch(() => {});
  });

  bot.callbackQuery(/^club:billp:(\d{1,20}):([a-z]+):([a-z][a-z-]{0,40})$/, async (ctx) => {
    if (!opts.isAdmin(ctx.from?.id)) return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    const [, rawId, planId, scope] = ctx.match as RegExpMatchArray;
    const plan = PLAN_ONLY.test(planId) ? getPlan(planId) : undefined;
    if (!plan || !isValidScope(scope)) return ctx.answerCallbackQuery({ text: "Тариф не найден." });
    if (!dbAvailable()) {
      return ctx.answerCallbackQuery({ text: "БД не подключена.", show_alert: true });
    }
    const { requisites, rub } = await manualSettings();
    if (!requisites) {
      return ctx.answerCallbackQuery({
        text: `Сначала задайте реквизиты: /set ${REQUISITES_KEY} <текст>`,
        show_alert: true,
      });
    }
    const userId = Number(rawId);
    const amount = rub[scope === ALL_CITIES ? "all" : "city"][plan.id];
    const admin = who(ctx.from);
    const bill = await createBill({ userId, scope, plan, amountRub: amount, billedBy: admin });
    const code = paymentCode(bill.id);
    const text = [
      "<b>💳 Оплата доступа в закрытый каталог</b>",
      "",
      `Доступ: <b>${esc(billLabel(bill))}</b>`,
      `Сумма: <b>${formatRub(amount)}</b>`,
      "",
      "<b>Реквизиты</b>",
      esc(requisites),
      "",
      `В комментарии к переводу укажите код <code>${code}</code>.`,
      "После оплаты пришлите сюда <b>фото или PDF квитанции</b> одним сообщением. " +
        "Менеджер проверит поступление и откроет доступ.",
      "",
      "Оплата открывает только просмотр анкет закрытого каталога (18+), не встречи и не услуги.",
    ].join("\n");
    let delivered = true;
    await ctx.api
      .sendMessage(userId, text, {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard().text(
          "⭐ Или оплатить звёздами сразу",
          `club:buy:${plan.id}:${scope}`,
        ),
      })
      .catch((e) => {
        delivered = false;
        console.warn("[club] bill not delivered:", (e as Error).message);
      });
    await logClientHistory(
      { id: userId },
      "club_bill",
      `Счёт на закрытый каталог: ${billLabel(bill)}, ${formatRub(amount)}, код ${code}` +
        (delivered ? "" : " (не доставлен: клиент не открыл бота)"),
      admin,
    );
    const outcome = delivered
      ? `💳 Счёт отправлен: ${billLabel(bill)} · ${formatRub(amount)} · ${code} · ${admin}`
      : "❗️ Клиент не открыл бота, счёт не доставлен. Напишите ему лично.";
    await ctx.answerCallbackQuery({ text: outcome.slice(0, 190), show_alert: !delivered });
    const base =
      (ctx.callbackQuery.message && "text" in ctx.callbackQuery.message
        ? ctx.callbackQuery.message.text
        : "") || "";
    await ctx
      .editMessageText(`${base}\n\n${outcome}`, {
        reply_markup: accessRequestKeyboard(userId, scope),
      })
      .catch(() => {});
  });

  bot.callbackQuery(/^club:mp:(ok|no):([0-9a-f-]{36})$/, async (ctx) => {
    if (!opts.isAdmin(ctx.from?.id)) return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    const [, action, id] = ctx.match as RegExpMatchArray;
    if (!dbAvailable())
      return ctx.answerCallbackQuery({ text: "БД не подключена.", show_alert: true });
    const admin = who(ctx.from);
    const decided = await decideReceipt(id, action === "ok", admin);
    if (!decided) {
      const cur = await getManualPayment(id);
      return ctx.answerCallbackQuery({
        text: cur
          ? `Уже обработано: ${cur.status === "confirmed" ? "подтверждено" : "ожидает новую квитанцию"}${cur.decided_by ? " · " + cur.decided_by : ""}`
          : "Счёт не найден.",
        show_alert: true,
      });
    }
    const userId = Number(decided.tg_user_id);
    const label = billLabel(decided);
    let outcome: string;
    if (action === "ok") {
      const until = formatDate(
        await grantAccess(userId, decided.scope, decided.days, decided.tg_username),
      );
      outcome = `✅ Оплата подтверждена, доступ до ${until} · ${admin}`;
      await ctx.api
        .sendMessage(
          userId,
          `✦ <b>Оплата подтверждена.</b> Закрытый каталог RASPUTIN открыт (${esc(scopeLabel(decided.scope))}) до <b>${until}</b>.`,
          {
            parse_mode: "HTML",
            reply_markup: opts.webAppUrl
              ? new InlineKeyboard().webApp("Открыть закрытый каталог", `${opts.webAppUrl}/premium`)
              : undefined,
          },
        )
        .catch((e) => console.warn("[club] could not notify member:", (e as Error).message));
      await logClientHistory(
        { id: userId },
        "club_paid",
        `Оплата по реквизитам подтверждена: ${label}, ${formatRub(decided.amount_rub)}, доступ до ${until}`,
        admin,
      );
    } else {
      outcome = `✖ Оплата не найдена · ${admin}. Клиент может прислать квитанцию ещё раз.`;
      await ctx.api
        .sendMessage(
          userId,
          "Менеджер пока не нашёл вашу оплату. Проверьте сумму и реквизиты и пришлите квитанцию ещё раз " +
            "или просто напишите сюда, менеджер ответит.",
        )
        .catch((e) => console.warn("[club] could not notify guest:", (e as Error).message));
      await logClientHistory(
        { id: userId },
        "club_rejected",
        `Квитанция не подтверждена: ${label}, ${formatRub(decided.amount_rub)}`,
        admin,
      );
    }
    await ctx.answerCallbackQuery({ text: outcome.slice(0, 190) });
    const msg = ctx.callbackQuery.message;
    const caption = (msg && "caption" in msg ? msg.caption : "") || "";
    await ctx.editMessageCaption({ caption: `${caption}\n\n${outcome}` }).catch(() => {});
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
    if (!payload) error = "Этот счёт устарел. Откройте закрытый каталог заново.";
    else if (!dbAvailable()) error = "Оплата временно недоступна. Попробуйте позже.";
    else if (q.currency !== "XTR" || q.total_amount !== payload.stars) error = "Неверная сумма.";
    else if (payload.userId !== q.from.id) error = "Этот счёт выписан на другой аккаунт.";
    else if (priceFor(await clubPrices(), payload.plan, payload.scope) !== payload.stars) {
      error = "Цена изменилась. Откройте закрытый каталог заново, чтобы увидеть новую.";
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
        scope: payload.scope,
        stars: sp.total_amount,
        chargeId: sp.telegram_payment_charge_id,
      });
      if (res.duplicate) return;
      const until = res.expiresAt ? formatDate(res.expiresAt) : "—";
      await ctx.reply(
        [
          `✦ <b>Закрытый каталог RASPUTIN открыт</b> (${esc(scopeLabel(payload.scope))}).`,
          `Доступ действует до <b>${until}</b>. Всё строго конфиденциально.`,
        ].join("\n"),
        {
          parse_mode: "HTML",
          reply_markup: opts.webAppUrl
            ? new InlineKeyboard().webApp("Открыть закрытый каталог", `${opts.webAppUrl}/premium`)
            : undefined,
        },
      );
      await notifyAdmins(
        [
          "🔒 <b>Новая оплата закрытого каталога</b>",
          `От: ${from.username ? "@" + esc(from.username) : esc(from.first_name)} (<code>${from.id}</code>)`,
          `Доступ: ${esc(scopeLabel(payload.scope))} · ${PLAN_LABEL[payload.plan.id]} · ${sp.total_amount} ⭐`,
          `Доступ до: ${until}`,
          `Код оплаты: <code>${esc(sp.telegram_payment_charge_id)}</code>`,
        ].join("\n"),
      );
    } catch (e) {
      // The money is taken: never stay silent. Admins get the charge id to fix it by hand.
      console.error("[club] recordPayment failed:", e);
      recordBotError(e);
      await notifyAdmins(
        `❗️ Оплата закрытого каталога получена, но НЕ сохранена. Пользователь <code>${from.id}</code>, ` +
          `${sp.total_amount} ⭐, код <code>${esc(sp.telegram_payment_charge_id)}</code>. ` +
          "Проверьте БД; при необходимости верните оплату командой /refund.",
      );
      await ctx.reply("Оплата получена. Менеджер откроет доступ лично в ближайшее время.");
    }
  });

  bot.command("refund", async (ctx) => {
    if (!opts.isAdmin(ctx.from?.id)) return;
    if (!dbAvailable()) return ctx.reply("БД не подключена (DATABASE_URL).");
    const chargeId = ctx.match?.toString().trim();
    if (!chargeId) return ctx.reply("Формат: /refund <код оплаты> (код есть в /premium).");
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
    await ctx.reply(`↩︎ Возвращено ${pay.stars} ⭐, срок доступа уменьшен на ${pay.days} дн.`);
  });
}
