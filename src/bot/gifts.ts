import { InlineKeyboard, type Bot, type Context } from "grammy";
import { dbAvailable } from "@/server/db";
import { escapeHtml as esc, notifyAdmins } from "@/server/inquiry";
import {
  CLUB_PLANS,
  clubPrices,
  getPlan,
  parsePayload,
  parsePartPayload,
  priceFor,
  ALL_CITIES,
  scopeLabel,
  STARS_INVOICE_MAX,
  starsPayable,
} from "@/server/club";
import {
  GIFT_LINK_DAYS,
  GIFT_START_RE,
  PASS_DAYS,
  PASS_LINK_DAYS,
  createPass,
  encodeGiftPayload,
  getGift,
  giftBlocker,
  passGiverActive,
  giftLink,
  giftShareUrl,
  giftStats,
  isGiftPayload,
  claimGiftForRefund,
  listOpenGifts,
  reopenGift,
  markGiftRefunded,
  parseGiftPayload,
  passQuota,
  recordGiftPurchase,
  redeemGift,
  type GiftKind,
  type RedeemResult,
} from "@/server/gifts";
import { acceptReferral, ensureMember } from "@/server/loyalty";
import { recordBotError } from "./status";
import { sendToGuest } from "@/server/guest-message";

type GiftOptions = { isAdmin: (id?: number) => boolean; webAppUrl: string };

const PLAN_LABEL: Record<string, string> = { month: "30 дней", year: "12 месяцев" };

/** "14.10.2026, 21:30" (Moscow): a 48-hour pass needs the hour, not only the day. */
export function formatUntil(d: Date): string {
  return d.toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Moscow",
  });
}

export async function giftMenuText(userId: number, bot?: string): Promise<string> {
  const lines = [
    "<b>🎁 Подарок без имени</b>",
    "",
    "Подарите другу доступ к закрытому каталогу TRUMP CURVES. Вы получите ссылку, " +
      "которую можно переслать в любой чат, а в превью не будет ни названия, ни слова об агентстве.",
    "",
    "• Друг не узнает, от кого подарок, если вы сами не скажете.",
    "• Вы не узнаете, кто его открыл: придёт только «подарок открыт».",
    `• Ссылка срабатывает один раз и действует ${GIFT_LINK_DAYS} дней. Неоткрытый подарок можно вернуть: /paysupport.`,
    "• Только для совершеннолетних (18+).",
  ];
  const quota = await passQuota(userId).catch(() => null);
  if (quota?.scope) {
    lines.push(
      "",
      "<b>🎟 Гостевые пропуска</b>",
      `Вы можете бесплатно пригласить друга на ${PASS_DAYS * 24} часов в закрытый каталог ` +
        `(${esc(scopeLabel(quota.scope))}). Осталось в этом месяце: <b>${quota.left} из ${quota.total}</b>.`,
    );
    if (bot) {
      lines.push(
        `Быстрее всего прямо в переписке: в любом чате наберите @${esc(bot)} и выберите пропуск.`,
      );
    }
  } else if (quota?.blocked === "not_paid") {
    lines.push("", "<b>🎟 Гостевые пропуска</b>", NOT_PAID_TEXT);
  }
  return lines.join("\n");
}

async function giftMenuKeyboard(userId: number): Promise<InlineKeyboard> {
  const prices = await clubPrices();
  const kb = new InlineKeyboard();
  // A gift is one invoice: plans above Telegram's Stars limit aren't gifted.
  for (const p of CLUB_PLANS.filter((p) => starsPayable(priceFor(prices, p, ALL_CITIES)))) {
    kb.text(
      `🎁 ${p.label} · все города · ${priceFor(prices, p, ALL_CITIES)} ⭐`,
      `gift:buy:${p.id}`,
    ).row();
  }
  const quota = await passQuota(userId).catch(() => null);
  if (quota?.scope && quota.left > 0) kb.text("🎟 Создать гостевой пропуск", "gift:pass").row();
  const open = await listOpenGifts(userId).catch(() => []);
  if (open.length) kb.text(`🔗 Мои неоткрытые ссылки (${open.length})`, "gift:mine").row();
  return kb;
}

export async function sendGiftMenu(ctx: Context): Promise<void> {
  if (!ctx.from) return;
  if (!dbAvailable()) {
    await ctx.reply("Подарки временно недоступны.");
    return;
  }
  await ctx.reply(await giftMenuText(ctx.from.id, ctx.me.username), {
    parse_mode: "HTML",
    reply_markup: await giftMenuKeyboard(ctx.from.id),
  });
}

function linkText(kind: GiftKind, link: string, extra?: string): string {
  const lines = [
    kind === "gift" ? "🎁 <b>Подарок готов</b>" : "🎟 <b>Гостевой пропуск готов</b>",
    "",
    "Перешлите эту ссылку тому, кого хотите пригласить. Она срабатывает один раз:",
    link,
    "",
    kind === "gift"
      ? `Действует ${GIFT_LINK_DAYS} дней. Когда подарок откроют, мы напишем вам без имён.`
      : `Пропуск для нового гостя, открывает закрытый каталог на ${PASS_DAYS * 24} часов. ` +
        `Ссылка действует ${PASS_LINK_DAYS} дней; если её не откроют, пропуск вернётся к вам.`,
  ];
  if (extra) lines.push(extra);
  return lines.join("\n");
}

function shareKeyboard(kind: GiftKind, link: string): InlineKeyboard {
  return new InlineKeyboard().url("↗ Отправить другу", giftShareUrl(link, kind));
}

/** The gift link to its giver, with a neutral share button. */
export async function sendGiftLink(
  ctx: Context,
  kind: GiftKind,
  code: string,
  extra?: string,
): Promise<void> {
  const link = giftLink(ctx.me.username, code);
  await ctx.reply(linkText(kind, link, extra), {
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    reply_markup: shareKeyboard(kind, link),
  });
}

const BLOCKER_TEXT: Record<Exclude<RedeemResult, { ok: true }>["reason"], string> = {
  unknown: "Ссылка не найдена. Проверьте, что её скопировали целиком.",
  used: "Этот подарок уже открыт. Каждая ссылка срабатывает один раз.",
  expired: "Срок этой ссылки истёк. Попросите прислать новую.",
  refunded: "Этот подарок отменён.",
  own: "Это ваша собственная ссылка: перешлите её другу, открыть её может только он.",
  not_new:
    "Гостевой пропуск только для тех, кто ещё не пользовался закрытым каталогом. " +
    "Продлить доступ можно здесь: /premium",
  revoked: "Это приглашение больше не действует. Открыть закрытый каталог: /premium",
};

/** Someone opened t.me/<bot>?start=g_<code>: show what it is and ask for 18+ first. */
async function sendGiftOffer(ctx: Context, code: string): Promise<void> {
  if (!ctx.from) return;
  if (!dbAvailable()) {
    await ctx.reply("Подарки временно недоступны. Попробуйте позже.");
    return;
  }
  const g = await getGift(code);
  const blocker =
    giftBlocker(g, ctx.from.id) ??
    (g?.kind === "pass" && !(await passGiverActive(g.giver_id)) ? "revoked" : null);
  if (blocker || !g) {
    await ctx.reply(BLOCKER_TEXT[blocker ?? "unknown"]);
    return;
  }
  const what =
    g.kind === "gift"
      ? `🎁 <b>Вам подарили доступ к закрытому каталогу TRUMP CURVES</b> на ${PLAN_LABEL[g.plan ?? ""] ?? `${g.days} дн.`} (${esc(scopeLabel(g.scope))}).`
      : `🎟 <b>Вас пригласили в закрытый каталог TRUMP CURVES</b>: гостевой пропуск на ${g.days * 24} часов (${esc(scopeLabel(g.scope))}).`;
  await ctx.reply(
    [
      what,
      "",
      "Там ТОП-модели, медийные личности и блогеры, которых нет в открытом каталоге.",
      "Кто сделал подарок, мы не раскрываем. О вас дарителю тоже ничего не сообщим.",
      "",
      "Только для совершеннолетних. Нажимая кнопку, вы подтверждаете, что вам 18 лет или больше.",
    ].join("\n"),
    {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard().text("✓ Мне есть 18, активировать", `gift:open:${code}`),
    },
  );
}

async function thankGiver(ctx: Context, giverId: number, kind: GiftKind): Promise<void> {
  const text =
    kind === "gift"
      ? "🎁 Ваш подарок открыт. Кому именно, мы не сообщаем: приватность одинакова для всех. Спасибо!"
      : "🎟 Ваш гостевой пропуск активирован. Если друг станет нашим гостем, ваш статус вырастет: /bonus";
  await sendToGuest(ctx.api, giverId, text).catch((e) => {
    console.warn("[gifts] giver not notified:", (e as Error).message);
  });
}

async function redeem(ctx: Context, code: string, webAppUrl: string): Promise<void> {
  if (!ctx.from) return;
  const res = await redeemGift(code, ctx.from.id, ctx.from.username ?? null);
  if (!res.ok) {
    await ctx.reply(BLOCKER_TEXT[res.reason]);
    return;
  }
  const until =
    res.kind === "pass" ? formatUntil(res.expiresAt) : formatUntil(res.expiresAt).slice(0, 10);
  await ctx.reply(
    [
      "✦ <b>Закрытый каталог открыт</b>" + ` (${esc(scopeLabel(res.scope))}).`,
      `Доступ действует до <b>${until}</b>. Всё строго конфиденциально.`,
      res.kind === "pass"
        ? "Когда пропуск закончится, продлить доступ можно в /premium. А в /gift можно сделать такой же подарок другу."
        : "Захотите порадовать кого-то так же: /gift",
    ].join("\n"),
    {
      parse_mode: "HTML",
      reply_markup: webAppUrl
        ? new InlineKeyboard().webApp("Открыть закрытый каталог", `${webAppUrl}/premium`)
        : undefined,
    },
  );
  // The giver's status grows when an invited friend becomes a guest (only a
  // person new to the agency is linked, the same rule as personal links).
  try {
    const giver = await ensureMember(res.giverId);
    await acceptReferral(ctx.from.id, giver.ref_code);
  } catch (e) {
    console.warn("[gifts] referral link skipped:", (e as Error).message);
  }
  await thankGiver(ctx, res.giverId, res.kind);
  await notifyAdmins(
    res.kind === "gift"
      ? `🎁 Подарок открыт: <code>${ctx.from.id}</code> получил доступ (${esc(scopeLabel(res.scope))}) до ${until}. Даритель <code>${res.giverId}</code>.`
      : `🎟 Гостевой пропуск: <code>${ctx.from.id}</code> на ${res.days * 24} ч (${esc(scopeLabel(res.scope))}). Пригласил <code>${res.giverId}</code>.`,
  ).catch(() => 0);
}

const NOT_PAID_TEXT =
  "Доступ, полученный в подарок или по гостевому пропуску, нельзя передать дальше. " +
  "Пропуска для друзей появятся, когда вы оформите доступ сами: /premium";

async function issuePass(ctx: Context): Promise<void> {
  if (!ctx.from) return;
  if (!dbAvailable()) {
    await ctx.reply("Гостевые пропуска временно недоступны.");
    return;
  }
  const res = await createPass(ctx.from.id);
  if (!res.ok) {
    await ctx.reply(
      res.reason === "no_access"
        ? "Гостевые пропуска есть у гостей с открытым закрытым каталогом. Открыть доступ: /premium"
        : res.reason === "not_paid"
          ? NOT_PAID_TEXT
          : "Пропуска на этот месяц закончились. Неоткрытые ссылки возвращаются через " +
            `${PASS_LINK_DAYS} дней. А подарить доступ можно всегда: /gift`,
    );
    return;
  }
  await sendGiftLink(ctx, "pass", res.code, `Осталось пропусков в этом месяце: ${res.left}.`);
}

// Club payments already confirmed with a pass nudge (a re-delivered update must not repeat it).
const nudged = new Set<string>();

export function registerGifts(bot: Bot, opts: GiftOptions): void {
  // Deep links first, so the generic /start greeting doesn't bury the gift.
  bot.command("start", async (ctx, next) => {
    const arg = String(ctx.match ?? "");
    const gift = GIFT_START_RE.exec(arg);
    if (gift) return sendGiftOffer(ctx, gift[1]);
    if (arg === "gift") return sendGiftMenu(ctx);
    return next();
  });
  bot.command("gift", (ctx) => sendGiftMenu(ctx));
  bot.command("pass", (ctx) => issuePass(ctx));

  bot.callbackQuery("gift:home", async (ctx) => {
    await ctx.answerCallbackQuery();
    await sendGiftMenu(ctx);
  });
  bot.callbackQuery("gift:pass", async (ctx) => {
    await ctx.answerCallbackQuery();
    await issuePass(ctx);
  });
  bot.callbackQuery("gift:mine", async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!ctx.from) return;
    const open = await listOpenGifts(ctx.from.id);
    if (!open.length) return void (await ctx.reply("Неоткрытых ссылок нет."));
    for (const g of open) await sendGiftLink(ctx, g.kind, g.code);
  });
  bot.callbackQuery(/^gift:open:([a-z2-9]{10})$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!dbAvailable()) return void (await ctx.reply("Подарки временно недоступны."));
    try {
      await redeem(ctx, (ctx.match as RegExpMatchArray)[1], opts.webAppUrl);
    } catch (e) {
      console.error("[gifts] redeem failed:", e);
      recordBotError(e);
      await ctx.reply("Не удалось открыть подарок. Попробуйте ещё раз чуть позже.");
    }
  });
  bot.callbackQuery(/^gift:buy:([a-z]+)$/, async (ctx) => {
    const plan = getPlan((ctx.match as RegExpMatchArray)[1]);
    if (!plan || !ctx.from) return ctx.answerCallbackQuery({ text: "Тариф не найден." });
    if (!dbAvailable()) {
      return ctx.answerCallbackQuery({ text: "Оплата временно недоступна.", show_alert: true });
    }
    await ctx.answerCallbackQuery();
    const stars = priceFor(await clubPrices(), plan, ALL_CITIES);
    if (!starsPayable(stars)) {
      await ctx.reply(
        `Подарок «${plan.label}» стоит ${stars} ⭐, а Telegram принимает звёздами до ` +
          `${STARS_INVOICE_MAX} ⭐ за один платёж. Напишите сюда в чат: менеджер оформит такой подарок вручную.`,
      );
      return;
    }
    const title = `Подарок · все города · ${plan.id === "month" ? "мес" : "год"}`;
    await ctx.replyWithInvoice(
      title,
      "Подарочный доступ к закрытому каталогу TRUMP CURVES для другого человека. Вы получите " +
        "ссылку-подарок, имя дарителя не раскрывается. Только просмотр анкет, 18+.",
      encodeGiftPayload(plan, ctx.from.id, stars),
      "XTR",
      [{ label: title, amount: stars }],
    );
  });

  // Registered before the club handlers: gift invoices are answered here,
  // everything else passes through untouched.
  bot.on("pre_checkout_query", async (ctx, next) => {
    const q = ctx.preCheckoutQuery;
    if (!isGiftPayload(q.invoice_payload)) return next();
    const p = parseGiftPayload(q.invoice_payload);
    let error: string | null = null;
    if (!p) error = "Этот счёт устарел. Откройте /gift заново.";
    else if (!dbAvailable()) error = "Оплата временно недоступна. Попробуйте позже.";
    else if (q.currency !== "XTR" || q.total_amount !== p.stars) error = "Неверная сумма.";
    else if (p.userId !== q.from.id) error = "Этот счёт выписан на другой аккаунт.";
    else if (priceFor(await clubPrices(), p.plan, ALL_CITIES) !== p.stars) {
      error = "Цена изменилась. Откройте /gift заново, чтобы увидеть новую.";
    }
    try {
      await (error
        ? ctx.answerPreCheckoutQuery(false, { error_message: error })
        : ctx.answerPreCheckoutQuery(true));
    } catch (e) {
      console.error("[gifts] answerPreCheckoutQuery failed:", e);
      recordBotError(e);
    }
  });

  bot.on("message:successful_payment", async (ctx, next) => {
    const sp = ctx.message.successful_payment;
    if (!isGiftPayload(sp.invoice_payload)) {
      await next();
      // A guest who just paid for access learns they can invite friends.
      const club = parsePayload(sp.invoice_payload) ?? parsePartPayload(sp.invoice_payload);
      if (club && !nudged.has(sp.telegram_payment_charge_id) && dbAvailable()) {
        nudged.add(sp.telegram_payment_charge_id);
        const quota = await passQuota(ctx.from.id).catch(() => null);
        if (quota?.scope && quota.left > 0) {
          await ctx
            .reply(
              `🎟 Теперь вы можете пригласить друзей. Гостевых пропусков: ${quota.left}, каждый ` +
                `бесплатно открывает другу закрытый каталог на ${PASS_DAYS * 24} часов. Ваше имя мы не называем.`,
              { reply_markup: new InlineKeyboard().text("🎟 Пригласить друга", "gift:pass") },
            )
            .catch(() => undefined);
        }
      }
      return;
    }
    const p = parseGiftPayload(sp.invoice_payload);
    const from = ctx.from;
    if (!p || sp.currency !== "XTR" || sp.total_amount !== p.stars || p.userId !== from.id) {
      console.error("[gifts] successful_payment with unknown payload:", sp.invoice_payload);
      await notifyAdmins(
        `⚠️ Оплата подарка с неизвестным счётом от <code>${from.id}</code>: ${sp.total_amount} ` +
          `${esc(sp.currency)}\n<code>${esc(sp.telegram_payment_charge_id)}</code>`,
      );
      return;
    }
    let res: Awaited<ReturnType<typeof recordGiftPurchase>>;
    try {
      res = await recordGiftPurchase({
        buyerId: from.id,
        plan: p.plan,
        stars: sp.total_amount,
        chargeId: sp.telegram_payment_charge_id,
      });
    } catch (e) {
      console.error("[gifts] recordGiftPurchase failed:", e);
      recordBotError(e);
      await notifyAdmins(
        `❗️ Оплата подарка получена, но НЕ сохранена. Покупатель <code>${from.id}</code>, ` +
          `${sp.total_amount} ⭐, код <code>${esc(sp.telegram_payment_charge_id)}</code>.`,
      );
      await ctx.reply("Оплата получена. Менеджер пришлёт ссылку-подарок лично в ближайшее время.");
      return;
    }
    if (res.duplicate) return;
    try {
      await sendGiftLink(ctx, "gift", res.code);
    } catch (e) {
      console.error("[gifts] gift link not delivered:", e);
      recordBotError(e);
    }
    await notifyAdmins(
      [
        "🎁 <b>Куплен подарок</b>",
        `Покупатель: ${from.username ? "@" + esc(from.username) : esc(from.first_name)} (<code>${from.id}</code>)`,
        `Все города · ${PLAN_LABEL[p.plan.id]} · ${sp.total_amount} ⭐`,
        `Код оплаты: <code>${esc(sp.telegram_payment_charge_id)}</code>`,
      ].join("\n"),
    ).catch(() => 0);
  });

  bot.on("message:refunded_payment", async (ctx, next) => {
    const rp = ctx.message.refunded_payment;
    if (!isGiftPayload(rp.invoice_payload)) return next();
    if (!dbAvailable()) return;
    try {
      const r = await markGiftRefunded(rp.telegram_payment_charge_id);
      if (!r.found) return;
      await notifyAdmins(
        `↩︎ Возврат подарка ${rp.total_amount} ⭐ от <code>${ctx.from?.id ?? "?"}</code>. ` +
          (r.wasRedeemed
            ? "Подарок уже был открыт: доступ у получателя остаётся, проверьте вручную."
            : "Ссылка отменена.") +
          `\nКод оплаты: <code>${esc(rp.telegram_payment_charge_id)}</code>`,
      );
    } catch (e) {
      console.error("[gifts] refund not applied:", e);
      recordBotError(e);
    }
  });

  // Managers: gifts and passes at a glance; refund an unopened gift by its code.
  bot.command("gifts", async (ctx) => {
    if (!opts.isAdmin(ctx.from?.id)) return;
    if (!dbAvailable()) return ctx.reply("БД не подключена (DATABASE_URL).");
    const s = await giftStats(30);
    await ctx.reply(
      [
        "<b>🎁 Подарки и пропуска, 30 дней</b>",
        `Куплено подарков: ${s.sold} · ${s.stars} ⭐ · открыто: ${s.giftsRedeemed}`,
        `Гостевых пропусков выдано: ${s.passesIssued} · активировано: ${s.passesRedeemed}`,
        `Гостей по пропуску, которые потом оплатили доступ: ${s.passesConverted}`,
        "",
        "Пропусков в месяц на гостя: /set gift_passes_per_month 3 (0 отключает)",
        "Вернуть неоткрытый подарок: /giftrefund &lt;код из ссылки&gt;",
      ].join("\n"),
      { parse_mode: "HTML" },
    );
  });
  bot.command("giftrefund", async (ctx) => {
    if (!opts.isAdmin(ctx.from?.id)) return;
    if (!dbAvailable()) return ctx.reply("БД не подключена (DATABASE_URL).");
    const code = ctx.match?.toString().trim().replace(/^.*g_/, "") ?? "";
    const g = /^[a-z2-9]{10}$/.test(code) ? await claimGiftForRefund(code) : null;
    if (!g?.charge_id) {
      const known = /^[a-z2-9]{10}$/.test(code) ? await getGift(code) : null;
      return ctx.reply(
        known?.status === "redeemed"
          ? "Подарок уже открыт, вернуть нельзя."
          : known?.status === "refunded"
            ? "Уже возвращён."
            : "Неоткрытый подарок с таким кодом не найден.",
      );
    }
    try {
      await ctx.api.refundStarPayment(g.giver_id, g.charge_id);
    } catch (e) {
      await reopenGift(g.code);
      return ctx.reply(`Telegram отклонил возврат: ${(e as Error).message}`);
    }
    await ctx.reply(`↩︎ Возвращено ${g.stars ?? "?"} ⭐, ссылка-подарок отменена.`);
  });
}
