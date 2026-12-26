import { InlineKeyboard, InputFile, type Api, type Bot } from "grammy";
import { cityName } from "@/lib/cities";
import { BRAND } from "@/lib/site";
import { addEvent } from "@/server/crm";
import { recentMessages } from "@/server/crm-plus";
import { dbAvailable, getSettings, listProfiles, sql } from "@/server/db";
import { clientBrief, sendToClient, storeMessage } from "@/server/dialogs";
import { changeLeadStatus, deliverInquiry, escapeHtml as esc } from "@/server/inquiry";
import {
  aiMayAnswer,
  bookingSummary,
  claimReceptionDraft,
  receptionDraftKey,
  loadState,
  moveStage,
  receptionTurn,
  saveState,
  missingFields,
  paymentMessage,
  quoteFor,
  type Booking,
  type Catalogue,
  type Quote,
  type ReceptionState,
} from "@/server/ai-staff/reception";
import { hasPayment, readAiStaffSettings, type AiStaffSettings } from "@/server/ai-staff/settings";
import { formatAmount, priceGuideOf } from "@/lib/price-guide";
import { adminIdsWith, hasPerm } from "@/server/telegram-auth";
import { htmlToPlain } from "@/server/guest-message";
import { bankField, bankLines, parseBankQr, personalBankQr, renderQr } from "@/server/ai-staff/qr";
import { recordBotError } from "./status";

// The reception, cashier and CRM roles of the AI employee in the bot.
// relay.ts hands every guest message here after the managers got it:
//  · «Автопилот»: the AI answers the guest itself, files the request when the
//    guest confirms the details, and (cashier on autopilot) sends the owner's
//    payment details;
//  · «Черновик»: the managers get the AI's reply with «📤 Отправить».
// A payment screenshot always goes to a person: «✅ Оплата получена» is a
// manager's tap, never the AI's decision.
//
// Callback data: rc:send|drop|pay|paid|unpaid:<clientId>.

/** Author of the AI's messages in the dialog archive (not counted as a manager). */
const AI_AUTHOR = "бот";

type Guest = {
  id: number;
  username?: string;
  first_name?: string;
  last_name?: string;
  language_code?: string;
};

export type ReceptionPlan = "auto" | "draft" | null;

const en = (g?: { language_code?: string }) => !!g?.language_code?.startsWith("en");

const TEXT = {
  proofThanks: {
    ru: "Спасибо! Передала менеджеру на проверку — подтвердим бронь, как только увидим оплату.",
    en: "Thank you! I've passed it to a manager to check; we'll confirm the booking as soon as we see the payment.",
  },
  paid: {
    ru: "✅ Оплата получена, бронь подтверждена. Менеджер на связи по всем деталям вечера.",
    en: "✅ Payment received, your booking is confirmed. A manager is here for any details.",
  },
  unpaid: {
    ru: "Пока не видим поступления. Проверьте, пожалуйста, перевод или пришлите чек ещё раз — менеджер поможет.",
    en: "We don't see the payment yet. Please check the transfer or send the receipt again; a manager will help.",
  },
};

/**
 * Whether the AI takes this guest message, decided cheaply before the usual
 * acknowledgement: "auto" means relay.ts skips its own «передано консьержу».
 */
export async function receptionPlan(
  clientId: string,
  hasText: boolean,
  hasMedia: boolean,
): Promise<ReceptionPlan> {
  if (!dbAvailable()) return null;
  const s = await readAiStaffSettings();
  const mode = s.modes.reception;
  if (!s.enabled || (mode !== "auto" && mode !== "draft")) return null;
  const state = await loadState(clientId);
  if (hasMedia && state.stage === "await_payment") return mode;
  if (!hasText) return null;
  if (!aiMayAnswer(state, await lastManagerAnswer(clientId))) return null;
  return mode;
}

async function lastManagerAnswer(clientId: string): Promise<Date | null> {
  // Do not lose the human's last answer just because twenty later incoming
  // messages pushed it out of the AI's transcript window.
  const [row] = await sql()<{ at: Date | string | null }[]>`
    SELECT MAX(created_at) AS at FROM client_messages
    WHERE client_id = ${clientId} AND direction = 'out' AND delivered
      AND author IS NOT NULL AND author NOT IN ('бот','CRM','система')`;
  if (!row) throw new Error("Manager authority unavailable");
  return row.at ? new Date(row.at) : null;
}

async function catalogue(): Promise<{ list: Catalogue; ids: Map<string, string> }> {
  const profiles = (await listProfiles({ onlyPublished: true }).catch(() => [])).filter(
    (p) => !p.private,
  );
  const ids = new Map<string, string>();
  for (const p of profiles) ids.set(p.name.trim().toLowerCase(), p.id);
  return {
    list: profiles.map((p) => ({
      id: p.id,
      name: p.name,
      city: cityName(p.city_slug, "ru"),
      price: priceGuideOf(p.price_from, p.price_currency, p.price_unit),
    })),
    ids,
  };
}

/** The cashier's message for a guest: booking, price by the profile's guide, details. */
async function paymentFor(
  b: Booking,
  s: AiStaffSettings,
  lang: "ru" | "en",
): Promise<{ text: string; quote: Quote | null; qrPayload: string }> {
  const cat = await catalogue();
  const quote = quoteFor(cat.list, b, s.depositPercent);
  const bank = s.payQrText ? parseBankQr(s.payQrText) : null;
  // A bank QR is drawn anew with this guest's amount (roubles only) and purpose.
  const rub = quote && quote.guide.currency === "RUB" ? (quote.deposit ?? quote.total) : null;
  const qrPayload = bank ? personalBankQr(bank, { rub, purpose: s.payPurpose }) : "";
  const details =
    s.payDetails ||
    (s.payQr && !bank
      ? lang === "en"
        ? "Pay by the QR code in the picture."
        : "Оплата по QR-коду на картинке."
      : "");
  return {
    text: paymentMessage(b, quote, details, lang, {
      purpose: s.payPurpose,
      qrText: s.payQrText,
      bank: bank ? bankLines(bank, lang) : undefined,
    }),
    quote,
    qrPayload,
  };
}

const quoteLine = (q: Quote | null) =>
  q
    ? `Сумма: ${formatAmount({ from: q.total, currency: q.guide.currency })}` +
      (q.deposit
        ? `, предоплата ${formatAmount({ from: q.deposit, currency: q.guide.currency })}`
        : "")
    : "Сумма не рассчитана (у анкеты нет цены или длительность неясна) — уточните гостю.";

// One AI turn per guest at a time: two quick messages must not get two answers
// built from the same state.
const turns = new Map<string, Promise<void>>();
function serial(clientId: string, job: () => Promise<void>): Promise<void> {
  const prev = turns.get(clientId) ?? Promise.resolve();
  const run = prev.catch(() => {}).then(job);
  turns.set(clientId, run);
  void run.finally(() => {
    if (turns.get(clientId) === run) turns.delete(clientId);
  });
  return run;
}

async function toManagers(
  api: Api,
  text: string,
  kb?: InlineKeyboard,
  quiet = false,
): Promise<void> {
  for (const id of adminIdsWith("leads")) {
    await api
      .sendMessage(id, text, {
        parse_mode: "HTML",
        disable_notification: quiet,
        ...(kb ? { reply_markup: kb } : {}),
      })
      .catch(() => undefined);
  }
}

/** One-tap copy of the QR's content and the purpose; a pay link opens directly. */
export function paymentKeyboard(
  s: Pick<AiStaffSettings, "payQrText" | "payPurpose">,
  lang: "ru" | "en",
): InlineKeyboard | undefined {
  const kb = new InlineKeyboard();
  const qr = s.payQrText.trim();
  const bank = qr ? parseBankQr(qr) : null;
  const en = lang === "en";
  if (bank) {
    const acc = bankField(bank, "PersonalAcc");
    if (acc && acc.length <= 256)
      kb.copyText(en ? "📋 Copy account" : "📋 Скопировать счёт", acc).row();
  } else if (/^https:\/\/\S+$/i.test(qr) && qr.length <= 2000) {
    kb.url(en ? "💳 Open payment" : "💳 Открыть оплату", qr).row();
    if (qr.length <= 256) kb.copyText(en ? "📋 Copy link" : "📋 Скопировать ссылку", qr).row();
  } else if (qr && qr.length <= 256) {
    kb.copyText(en ? "📋 Copy payment code" : "📋 Скопировать код оплаты", qr).row();
  }
  const purpose = s.payPurpose.trim();
  if (purpose && purpose.length <= 256)
    kb.copyText(en ? "📋 Copy reference" : "📋 Скопировать назначение", purpose).row();
  return kb.inline_keyboard.flat().length ? kb : undefined;
}

/** The payment message, over the owner's QR code when there is one; archived. */
async function sendPayment(
  api: Api,
  clientId: string,
  chatId: number,
  text: string,
  s: Pick<AiStaffSettings, "payQr" | "payQrText" | "payPurpose">,
  lang: "ru" | "en" = "ru",
  qrPayload = "",
): Promise<boolean> {
  const kb = paymentKeyboard(s, lang);
  const extra = { parse_mode: "HTML" as const, ...(kb ? { reply_markup: kb } : {}) };
  try {
    // This guest's own QR (amount and purpose inside), else the owner's picture.
    const own = qrPayload ? await renderQr(qrPayload).catch(() => null) : null;
    const picture = own ? new InputFile(own, "qr.png") : s.payQr;
    if (picture && text.length <= 1024)
      await api.sendPhoto(chatId, picture, { caption: text, ...extra });
    else {
      if (picture) await api.sendPhoto(chatId, picture);
      await api.sendMessage(chatId, text, extra);
    }
    await storeMessage({
      clientId,
      direction: "out",
      text: htmlToPlain(text),
      media: s.payQr ? "фото" : null,
      fileId: s.payQr || null,
      author: AI_AUTHOR,
      delivered: true,
    });
    return true;
  } catch (e) {
    recordBotError(e);
    return false;
  }
}

/** Send the guest a message from the AI; archived in the CRM conversation. */
async function toGuest(
  api: Api,
  clientId: string,
  chatId: number,
  text: string,
  editMessageId?: number,
): Promise<boolean> {
  try {
    if (editMessageId) {
      try {
        await api.editMessageText(chatId, editMessageId, text);
      } catch {
        await api.sendMessage(chatId, text);
      }
    } else await api.sendMessage(chatId, text);
    await storeMessage({ clientId, direction: "out", text, author: AI_AUTHOR, delivered: true });
    return true;
  } catch (e) {
    recordBotError(e);
    return false;
  }
}

async function addTags(clientId: string, tags: string[], about?: string): Promise<void> {
  await sql()`
    UPDATE clients SET
      tags = ARRAY(SELECT DISTINCT unnest(tags || ${tags}::text[])),
      about = CASE WHEN ${about ?? ""} <> '' AND coalesce(about, '') = '' THEN ${about ?? ""} ELSE about END,
      updated_at = now()
    WHERE id = ${clientId}`;
}

/** File the confirmed booking as an ordinary request: a lead card for the managers. */
async function fileLead(
  guest: Guest,
  b: Booking,
  ids: Map<string, string>,
  settings: AiStaffSettings,
  clientId: string,
): Promise<string | null> {
  const profileId = b.profile ? (ids.get(b.profile.trim().toLowerCase()) ?? null) : null;
  const res = await deliverInquiry(
    {
      profileId,
      profileName: b.profile || null,
      name: (b.name || guest.first_name || "Гость").slice(0, 120).padEnd(2, "."),
      city: b.city.padEnd(2, "."),
      date: `${b.date}, ${b.time}`.slice(0, 40),
      duration: b.duration || null,
      language: null,
      method: "telegram",
      contact: guest.username ? `@${guest.username}` : `tg ${guest.id}`,
      notes: [b.wishes, `Заявку оформил ИИ-консьерж ${settings.name}.`].filter(Boolean).join("\n"),
      brief: null,
      locale: guest.language_code?.slice(0, 8) ?? "ru",
      idempotencyKey: null,
    },
    guest,
    "ИИ-консьерж",
  );
  if (settings.modes.crm === "auto") {
    await addTags(clientId, ["ИИ-консьерж", b.city].filter(Boolean), b.wishes).catch(() => {});
    await addEvent(
      clientId,
      "ai",
      `ИИ-консьерж оформил заявку:\n${bookingSummary(b)}`,
      settings.name,
    ).catch(() => {});
  }
  return res.leadId ?? null;
}

const draftKb = (clientId: string, revision: string, text: string) => {
  const key = receptionDraftKey(clientId, revision, text);
  return new InlineKeyboard()
    .text("📤 Отправить", `rc:send:${clientId}:${key}`)
    .text("✖️ Не надо", `rc:drop:${clientId}:${key}`);
};

/**
 * One guest message for the AI. `fallbackAck` is relay.ts's usual
 * «передано консьержу», used when the AI could not answer on autopilot.
 */
export function runReception(
  api: Api,
  input: Parameters<typeof receptionTurnFor>[1],
  fallbackAck: () => void,
): Promise<void> {
  return serial(input.clientId, () => receptionTurnFor(api, input, fallbackAck));
}

async function receptionTurnFor(
  api: Api,
  input: {
    clientId: string;
    guest: Guest;
    text: string;
    media: string | null;
    progressMessageId?: number;
    plan: Exclude<ReceptionPlan, null>;
  },
  fallbackAck: () => void,
): Promise<void> {
  const { clientId, guest, plan } = input;
  const settings = await readAiStaffSettings();
  let state = await loadState(clientId);
  const who = esc(guest.first_name || "гость") + (guest.username ? ` @${esc(guest.username)}` : "");

  // The cheap admission check ran before this turn was queued. Recheck the
  // current mode and human authority before any model call and after it returns.
  const managerAt = await lastManagerAnswer(clientId).catch(() => undefined);
  if (
    !settings.enabled ||
    settings.modes.reception !== plan ||
    managerAt === undefined ||
    !aiMayAnswer(state, managerAt)
  )
    return;
  const stillCurrent = async () => {
    try {
      const [current, mode] = await Promise.all([
        lastManagerAnswer(clientId),
        readAiStaffSettings(),
      ]);
      return (
        mode.enabled &&
        mode.modes.reception === plan &&
        current?.getTime() === managerAt?.getTime() &&
        aiMayAnswer(state, current)
      );
    } catch {
      return false;
    }
  };
  // A screenshot or a receipt while we wait for the money: a person checks it.
  if (input.media && state.stage === "await_payment") {
    await toManagers(
      api,
      `🧾 <b>${who}</b> прислал(а) подтверждение оплаты (${esc(input.media)}, оно выше).\n` +
        (state.booking.city ? `<i>${esc(bookingSummary(state.booking))}</i>\n` : "") +
        "Проверьте поступление и отметьте:",
      new InlineKeyboard()
        .text("✅ Оплата получена", `rc:paid:${clientId}`)
        .text("❌ Не пришла", `rc:unpaid:${clientId}`),
    );
    const t = TEXT.proofThanks[en(guest) ? "en" : "ru"];
    // In «draft» mode relay.ts has already acknowledged the guest.
    if (plan === "auto" && (await stillCurrent()))
      await toGuest(api, clientId, guest.id, t, input.progressMessageId);
    return;
  }
  if (!input.text) return void (plan === "auto" && fallbackAck());
  if (state.stage === "handoff")
    state = { ...state, stage: state.leadId ? "booked" : "collect", pausedUntil: null };

  const msgs = await recentMessages(clientId, 14);
  const transcript = msgs
    .map((m) => `${m.direction === "in" ? "Гость" : "Консьерж"}: ${m.text || `[${m.media}]`}`)
    .join("\n");
  const raw = await getSettings().catch(() => ({}) as Record<string, string>);
  const brand = raw.brand_name?.trim() || BRAND.name;
  const cat = await catalogue();
  if (!(await stillCurrent())) return;
  const turn = await receptionTurn({
    clientId,
    settings,
    state,
    brand,
    catalogue: cat.list,
    transcript,
    quote: missingFields(state.booking).length
      ? null
      : quoteFor(cat.list, state.booking, settings.depositPercent),
  });
  if (!turn.ok) {
    if (plan === "auto" && (await stillCurrent())) fallbackAck();
    return;
  }
  if (!(await stillCurrent())) return;
  const step = turn.step;
  // A proposed reply must not file a request or send payment details before
  // a human has reviewed it. A model's confirmation is not a manager's approval.
  if (plan === "draft") {
    const pendingReply = (
      step.fileLead
        ? en(guest)
          ? "The manager will confirm the date and details separately."
          : "Менеджер подтвердит дату и детали отдельно."
        : step.reply
    ).slice(0, 1000);
    const draft = {
      ...step.state,
      // Retain collected details, but a draft never promotes the request
      // to booked or changes the lead as a side effect of model output.
      stage: step.fileLead ? state.stage : step.state.stage,
      leadId: state.leadId,
      pendingReply,
    };
    const revision = await saveState(draft);
    if (!(await stillCurrent())) return;
    await toManagers(
      api,
      `🤖 ${esc(settings.name)} предлагает ответ для ${who}:\n\n${esc(pendingReply)}`,
      draftKb(clientId, revision, pendingReply),
      true,
    );
    return;
  }
  let next: ReceptionState = { ...step.state, pendingReply: "" };

  if (step.fileLead) {
    next.leadId = await fileLead(guest, next.booking, cat.ids, settings, clientId).catch((e) => {
      recordBotError(e);
      return null;
    });
  }

  if (!(await stillCurrent())) return;
  await toGuest(api, clientId, guest.id, step.reply, input.progressMessageId);
  await toManagers(
    api,
    `🤖 ${esc(settings.name)} → ${who}:\n<i>${esc(step.reply)}</i>`,
    undefined,
    true,
  );

  if (step.handoff)
    await toManagers(api, `🙋 <b>${who}</b> просит живого менеджера. ИИ замолчал на 12 часов.`);

  if (step.fileLead) {
    const cashier = settings.modes.cashier;
    const pay = await paymentFor(next.booking, settings, en(guest) ? "en" : "ru");
    if (!(await stillCurrent())) return;
    if (cashier === "auto" && hasPayment(settings)) {
      if (
        await sendPayment(
          api,
          clientId,
          guest.id,
          pay.text,
          settings,
          en(guest) ? "en" : "ru",
          pay.qrPayload,
        )
      )
        next = { ...next, stage: "await_payment" };
      await toManagers(
        api,
        `💳 ${who}: заявка оформлена, реквизиты отправлены. ${esc(quoteLine(pay.quote))}. Ждём подтверждение оплаты.`,
        undefined,
        !!pay.quote,
      );
    } else if (cashier !== "off" && hasPayment(settings)) {
      await toManagers(
        api,
        `💳 ${who}: заявка оформлена. ${esc(quoteLine(pay.quote))}.\nОтправить гостю сумму и реквизиты?`,
        new InlineKeyboard().text("💳 Отправить реквизиты", `rc:pay:${clientId}`),
      );
    }
  }
  if (await stillCurrent()) await saveState(next);
}

/** Buttons under the reception's messages to managers. */
export function registerAiReception(bot: Bot): void {
  const may = (id?: number) => !!id && hasPerm(id, "leads");
  const actor = (f: { username?: string; first_name?: string }) =>
    f.username ? `@${f.username}` : f.first_name || "менеджер";

  bot.callbackQuery(/^rc:(send|drop):([0-9a-f-]{36})(?::([0-9a-f]{16}))?$/, async (ctx) => {
    if (!may(ctx.from?.id))
      return void (await ctx.answerCallbackQuery({ text: "Недостаточно прав." }));
    const [, act, clientId, key] = ctx.match;
    const state = await loadState(clientId);
    const claimed = !!key && (await claimReceptionDraft(state, key).catch(() => false));
    if (!claimed)
      return void (await ctx.answerCallbackQuery({
        text: "Ответ уже отправлен или устарел. Проверьте диалог.",
      }));
    const text = state.pendingReply;
    if (act === "drop") {
      await ctx.answerCallbackQuery({ text: "Убрано" });
      return void (await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {}));
    }
    const r = await sendToClient(clientId, text, AI_AUTHOR);
    await ctx.answerCallbackQuery({ text: r.ok ? "Отправлено" : (r.reason ?? "Не доставлено") });
    if (r.ok)
      await ctx
        .editMessageText(`✅ Отправлено (${esc(actor(ctx.from))}):\n\n${esc(text)}`, {
          parse_mode: "HTML",
        })
        .catch(() => {});
  });

  bot.callbackQuery(/^rc:pay:([0-9a-f-]{36})$/, async (ctx) => {
    if (!may(ctx.from?.id))
      return void (await ctx.answerCallbackQuery({ text: "Недостаточно прав." }));
    const clientId = ctx.match[1];
    const s = await readAiStaffSettings();
    if (!hasPayment(s))
      return void (await ctx.answerCallbackQuery({
        text: "Реквизиты не заданы: «🤖 ИИ-сотрудник → ✍️ Имя, правила…».",
        show_alert: true,
      }));
    if (!(await moveStage(clientId, ["booked", "collect"], "await_payment")))
      return void (await ctx.answerCallbackQuery({ text: "Реквизиты уже отправлены." }));
    const st = await loadState(clientId);
    const pay = await paymentFor(st.booking, s, "ru");
    const chat = Number((await clientBrief(clientId).catch(() => null))?.tg_user_id ?? 0);
    const ok = chat
      ? await sendPayment(ctx.api, clientId, chat, pay.text, s, "ru", pay.qrPayload)
      : false;
    await ctx.answerCallbackQuery({
      text: ok ? "Реквизиты отправлены" : chat ? "Не доставлено" : "У клиента нет Telegram",
    });
    if (ok) {
      await addEvent(clientId, "ai", "Отправлены реквизиты для предоплаты", actor(ctx.from)).catch(
        () => {},
      );
      await ctx
        .editMessageText(
          `💳 Реквизиты отправлены (${esc(actor(ctx.from))}). Ждём подтверждение оплаты.`,
        )
        .catch(() => {});
    } else await moveStage(clientId, ["await_payment"], "booked");
  });

  bot.callbackQuery(/^rc:(paid|unpaid):([0-9a-f-]{36})$/, async (ctx) => {
    if (!may(ctx.from?.id))
      return void (await ctx.answerCallbackQuery({ text: "Недостаточно прав." }));
    const [, act, clientId] = ctx.match;
    const by = actor(ctx.from);
    const brief = await clientBrief(clientId).catch(() => null);
    if (act === "unpaid") {
      const r = await sendToClient(clientId, TEXT.unpaid.ru, AI_AUTHOR);
      await ctx.answerCallbackQuery({ text: r.ok ? "Гостю написали" : "Не доставлено" });
      return void (await ctx
        .editMessageText(
          `❌ Оплата не подтверждена (${esc(by)}). Гостя попросили проверить перевод.`,
        )
        .catch(() => {}));
    }
    const state = await loadState(clientId);
    if (!(await moveStage(clientId, ["await_payment", "booked"], "paid")))
      return void (await ctx.answerCallbackQuery({ text: "Уже отмечено." }));
    if (state.leadId) await changeLeadStatus(state.leadId, "in_progress", by).catch(() => {});
    await addTags(clientId, ["Оплачено"]).catch(() => {});
    await addEvent(
      clientId,
      "payment",
      `Предоплата подтверждена: ${bookingSummary(state.booking)}`,
      by,
    ).catch(() => {});
    await sendToClient(clientId, TEXT.paid.ru, AI_AUTHOR);
    await ctx.answerCallbackQuery({ text: "Бронь подтверждена" });
    await ctx
      .editMessageText(
        `✅ Оплата подтверждена (${esc(by)}) — ${esc(brief?.display_name || "гость")}. Гостю написали, клиент отмечен «Оплачено».`,
      )
      .catch(() => {});
  });
}
