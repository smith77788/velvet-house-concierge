/* eslint-disable @typescript-eslint/no-explicit-any */
import crypto from "node:crypto";
import { InlineKeyboard, type Api, type Bot } from "grammy";
import { dbAvailable, getProfileById } from "@/server/db";
import { escapeHtml as esc, guestLocale } from "@/server/inquiry";
import { canView, getAccess } from "@/server/club";
import { hasPerm } from "@/server/telegram-auth";
import { chatTarget, chatTeam, chatsOf, fallbackResponders, TEAM } from "@/server/model-chat";
import {
  acceptableVideoNote,
  arm,
  armedProof,
  closeProof,
  createProof,
  disarm,
  getProof,
  MAX_PROOFS_PER_DAY,
  promptsOf,
  proofForPrompt,
  proofStats,
  rememberPrompt,
  takeExpiredProofs,
  type LiveProof,
} from "@/server/live-proof";
import { recordBotError } from "./status";

// Bot side of "Живое доказательство" (rules in src/server/live-proof.ts).
//
// Guest: a button on a profile card ("lp:ask:<profile id>") or the deep link
// ?start=lp_<profile id> from the app. They get a personal code word.
// Recorder (the model, else whoever answers the profile's chat): a request
// with the code word; she answers with a кружок as a Reply to it, or taps
// "Записать" and sends one, or declines. The guest gets the кружок with
// protect_content and the code word under it.

type Lang = "ru" | "en" | "ar";

const T = {
  ru: {
    sent: (name: string, code: string) =>
      [
        `🎥 <b>Запрос отправлен: ${name}</b>`,
        `Ваше кодовое слово: <b>${code}</b>`,
        "",
        "Модель запишет кружок и произнесёт это слово. Кружок снимается вживую прямо в Telegram, " +
          "поэтому чужие фото или старое видео так не подсунуть: вы увидите настоящего человека, " +
          "который записал это только что и только для вас.",
        "",
        "Кружок придёт сюда. Если модель не успеет за сутки, запрос закроется сам.",
      ].join("\n"),
    again: (name: string, code: string) =>
      `🎥 Запрос уже у модели (${name}). Ваше кодовое слово: <b>${code}</b>. Кружок придёт сюда.`,
    limit: `Сегодня вы уже попросили ${MAX_PROOFS_PER_DAY} кружка. Новые запросы можно отправить завтра.`,
    missing: "Анкета сейчас недоступна.",
    off: "Эта модель пока не записывает кружки. Консьерж может подтвердить анкету: просто напишите сюда.",
    own: "Это ваша анкета.",
    blocked: "Модель закрыла переписку с вами, запрос отправить нельзя.",
    failed: "Не получилось передать запрос модели. Попробуйте позже или напишите консьержу.",
    unavailable: "Раздел временно недоступен. Попробуйте позже.",
    proof: (name: string, code: string) =>
      [
        `✓ <b>Живое доказательство: ${name}</b>`,
        `Кодовое слово «${code}», записано только что для вас.`,
        "<i>Кружок защищён: его нельзя переслать или сохранить.</i>",
      ].join("\n"),
    declined: (name: string) =>
      `${name} сейчас не может записать кружок. Это не значит, что анкета ненастоящая: ` +
      "консьерж подтвердит её другим способом, просто напишите сюда.",
    expired: (name: string) =>
      `${name} не успела записать кружок за сутки, запрос закрыт. ` +
      "Можно попросить ещё раз позже или спросить консьержа.",
    ask: "Узнать стоимость",
    chat: "💬 Написать модели",
    button: "🎥 Живое доказательство",
  },
  en: {
    sent: (name: string, code: string) =>
      [
        `🎥 <b>Request sent: ${name}</b>`,
        `Your code word: <b>${code}</b>`,
        "",
        "The model will record a video message saying this word. Video messages are filmed live " +
          "in Telegram, so no one can pass off someone else's photos or an old video: you will " +
          "see a real person who recorded it just now, just for you.",
        "",
        "It will arrive here. If she can't record it within a day, the request closes by itself.",
      ].join("\n"),
    again: (name: string, code: string) =>
      `🎥 ${name} already has your request. Your code word: <b>${code}</b>. The video will arrive here.`,
    limit: `You have already asked for ${MAX_PROOFS_PER_DAY} videos today. New requests open tomorrow.`,
    missing: "This profile is not available right now.",
    off: "This model doesn't record videos yet. The concierge can verify the profile: just write here.",
    own: "This is your own profile.",
    blocked: "The model has closed the conversation with you, so the request can't be sent.",
    failed:
      "We couldn't pass the request to the model. Please try later or write to the concierge.",
    unavailable: "This section is temporarily unavailable. Please try later.",
    proof: (name: string, code: string) =>
      [
        `✓ <b>Live proof: ${name}</b>`,
        `Code word “${code}”, recorded just now, for you.`,
        "<i>The video is protected: it can't be forwarded or saved.</i>",
      ].join("\n"),
    declined: (name: string) =>
      `${name} can't record a video right now. It doesn't mean the profile isn't genuine: ` +
      "the concierge will verify it another way, just write here.",
    expired: (name: string) =>
      `${name} couldn't record the video within a day, so the request is closed. ` +
      "You can ask again later or ask the concierge.",
    ask: "Ask for rates",
    chat: "💬 Message the model",
    button: "🎥 Live proof",
  },
  ar: {
    sent: (name: string, code: string) =>
      [
        `🎥 <b>تم إرسال الطلب: ${name}</b>`,
        `كلمتك السرية: <b>${code}</b>`,
        "",
        "ستسجّل العارضة رسالة فيديو تنطق فيها هذه الكلمة. تُصوَّر رسائل الفيديو مباشرةً في تيليجرام، " +
          "فلا يمكن تمرير صور شخص آخر أو فيديو قديم: سترى شخصًا حقيقيًا سجّلها الآن من أجلك.",
        "",
        "ستصل هنا. إذا لم تتمكن من التسجيل خلال يوم، يُغلق الطلب تلقائيًا.",
      ].join("\n"),
    again: (name: string, code: string) =>
      `🎥 الطلب لدى ${name} بالفعل. كلمتك السرية: <b>${code}</b>. سيصل الفيديو هنا.`,
    limit: `لقد طلبت ${MAX_PROOFS_PER_DAY} فيديوهات اليوم. يمكنك إرسال طلبات جديدة غدًا.`,
    missing: "هذا الملف غير متاح الآن.",
    off: "هذه العارضة لا تسجّل الفيديو بعد. يمكن للكونسيرج التحقق من الملف: اكتب هنا فحسب.",
    own: "هذا ملفك الخاص.",
    blocked: "أغلقت العارضة المحادثة معك، لذا لا يمكن إرسال الطلب.",
    failed: "تعذّر إيصال الطلب إلى العارضة. حاول لاحقًا أو راسل الكونسيرج.",
    unavailable: "هذا القسم غير متاح مؤقتًا. حاول لاحقًا.",
    proof: (name: string, code: string) =>
      [
        `✓ <b>دليل حيّ: ${name}</b>`,
        `الكلمة السرية «${code}»، سُجّلت الآن من أجلك.`,
        "<i>الفيديو محمي: لا يمكن إعادة توجيهه أو حفظه.</i>",
      ].join("\n"),
    declined: (name: string) =>
      `لا تستطيع ${name} تسجيل الفيديو الآن. هذا لا يعني أن الملف غير حقيقي: ` +
      "سيتحقق منه الكونسيرج بطريقة أخرى، اكتب هنا فحسب.",
    expired: (name: string) =>
      `لم تتمكن ${name} من تسجيل الفيديو خلال يوم، فأُغلق الطلب. ` +
      "يمكنك الطلب مجددًا لاحقًا أو سؤال الكونسيرج.",
    ask: "الاستفسار عن الأسعار",
    chat: "💬 راسل العارضة",
    button: "🎥 دليل حيّ",
  },
} satisfies Record<Lang, Record<string, unknown>>;

/** The recorders are Russian-speaking, as everywhere on the model's side. */
const R = {
  rec: "🎥 Записать",
  no: "Отказаться",
  armed:
    "Жду кружок: запишите его прямо сейчас (зажмите значок камеры у поля ввода, лицо в кадре, " +
    "скажите кодовое слово). Пересланный кружок не подойдёт.",
  done: "✓ Кружок отправлен гостю. Спасибо!",
  doneMark: "\n\n✓ <b>Записано и отправлено гостю.</b>",
  declinedMark: "\n\n<i>Вы отказались. Гость не узнает причину.</i>",
  closedMark: "\n\n<i>Запрос закрыт.</i>",
  closed: "Этот запрос уже закрыт: ответил другой человек из команды или прошли сутки.",
  notYours: "Этот запрос адресован не вам.",
  forwarded: "Пересланный кружок не подойдёт: запишите новый прямо сейчас.",
  short: "Кружок слишком короткий: нужны лицо и кодовое слово, 5–15 секунд.",
  undelivered: "⚠️ Гость остановил бота, кружок не доставлен.",
};

/** A short alias: the recorder never sees who the guest is. */
export function guestAlias(proofId: string): string {
  return (
    "Гость " + crypto.createHash("sha256").update(proofId).digest("hex").slice(0, 4).toUpperCase()
  );
}

export function recorderText(p: Pick<LiveProof, "id" | "profile_name" | "code">): string {
  return [
    "🎥 <b>Просьба о живом доказательстве</b>",
    `${guestAlias(p.id)} смотрит анкету <b>${esc(p.profile_name)}</b> и хочет убедиться, что она настоящая.`,
    "",
    `Запишите кружок (видеосообщение Telegram) на 5–15 секунд: лицо в кадре, скажите вслух кодовое слово <b>«${esc(p.code)}»</b>.`,
    "Ответьте кружком на это сообщение (Reply) или нажмите «Записать» и пришлите кружок следующим сообщением.",
    "",
    "Гость не сможет переслать или сохранить кружок. Только лицо и слово, без откровенного. " +
      "Можно отказаться: гость не узнает причину.",
  ].join("\n");
}

export function recorderKeyboard(proofId: string): InlineKeyboard {
  return new InlineKeyboard().text(R.rec, `lp:rec:${proofId}`).text(R.no, `lp:no:${proofId}`);
}

/** The "🎥 Live proof" button for a profile card. */
export function liveProofButton(lang: Lang, profileId: string) {
  return InlineKeyboard.text(T[lang].button, `lp:ask:${profileId}`);
}

const appOf = (u: string) => (u.startsWith("https://") ? u : "");

function guestKeyboard(lang: Lang, app: string, profileId: string): InlineKeyboard | undefined {
  const kb = new InlineKeyboard();
  if (app) kb.webApp(T[lang].ask, `${app}/book/${profileId}`).row();
  kb.text(T[lang].chat, `gc:${profileId}`);
  return kb;
}

/** A guest asks a profile for a live proof. */
export async function askProof(ctx: any, profileId: string): Promise<void> {
  const lang = guestLocale(ctx.from?.language_code);
  const t = T[lang];
  const uid = ctx.from?.id as number | undefined;
  if (!uid) return;
  if (!dbAvailable()) return void (await ctx.reply(t.unavailable));
  const profile = await getProfileById(profileId);
  if (!profile || profile.status !== "published") return void (await ctx.reply(t.missing));
  if (profile.private) {
    // The closed catalogue stays closed: no name leaks through a crafted link.
    const cities = profile.locations?.map((l) => l.city_slug).filter(Boolean) ?? [];
    if (!canView(await getAccess(uid), cities.length ? cities : [profile.city_slug]))
      return void (await ctx.reply(t.missing));
  }
  const target = await chatTarget(profileId);
  if (!target.ok) return void (await ctx.reply(t[target.reason]));
  if (target.target.recipient === uid) return void (await ctx.reply(t.own));
  const chat = (await chatsOf(uid, 100)).find((c) => c.profile_id === profileId);
  if (chat?.status === "blocked") return void (await ctx.reply(t.blocked));

  const result = await createProof({
    profileId,
    clientId: uid,
    responder: target.target.recipient,
    locale: lang,
  });
  if (!result.ok) return void (await ctx.reply(t.limit));
  const p = result.proof;
  const name = esc(p.profile_name);
  if (!result.created) {
    await ctx.reply(t.again(name, esc(p.code)), { parse_mode: "HTML" });
    return;
  }
  const delivered = await sendToRecorders(ctx.api, p);
  if (!delivered) {
    await closeProof(p.id, "declined").catch(() => undefined);
    await ctx.reply(t.failed);
    return;
  }
  await ctx.reply(t.sent(name, esc(p.code)), { parse_mode: "HTML" });
}

/**
 * The request to whoever records for the profile. The model herself first;
 * if she can't be reached in the bot, the agency team, so the guest is not
 * left waiting for nothing. Returns how many got it.
 */
async function sendToRecorders(api: Api, p: LiveProof): Promise<number> {
  const send = async (ids: number[]) => {
    let n = 0;
    for (const id of ids) {
      if (id === p.client_tg_id) continue;
      try {
        const m = await api.sendMessage(id, recorderText(p), {
          parse_mode: "HTML",
          reply_markup: recorderKeyboard(p.id),
        });
        await rememberPrompt(id, m.message_id, p.id);
        n++;
      } catch (e) {
        console.warn("[live-proof] request not delivered:", (e as Error).message);
      }
    }
    return n;
  };
  const chat = { recipient_tg_id: p.responder_tg_id, client_tg_id: p.client_tg_id };
  const first = p.responder_tg_id === TEAM ? chatTeam() : [p.responder_tg_id];
  const n = await send(first);
  if (n || p.responder_tg_id === TEAM) return n;
  return send(fallbackResponders(chat));
}

/** Take the request's buttons away everywhere and say how it ended. */
async function markPrompts(api: Api, proofId: string, mark: string): Promise<void> {
  const p = await getProof(proofId);
  if (!p) return;
  for (const m of await promptsOf(proofId)) {
    await api
      .editMessageText(m.chat_id, m.message_id, recorderText(p) + mark, { parse_mode: "HTML" })
      .catch(() => undefined);
  }
}

/** May this account answer this request? Only those who were asked. */
async function canRecord(userId: number, p: LiveProof): Promise<boolean> {
  if (p.responder_tg_id === userId) return true;
  return (await promptsOf(p.id)).some((m) => m.chat_id === userId);
}

let sweeper: ReturnType<typeof setInterval> | null = null;

/** Close requests nobody answered within a day and tell the guest kindly. */
export function startLiveProofSweep(api: Api): void {
  if (sweeper || !dbAvailable()) return;
  const sweep = async () => {
    try {
      for (const p of await takeExpiredProofs()) {
        const lang = guestLocale(p.locale);
        await api
          .sendMessage(p.client_tg_id, T[lang].expired(esc(p.profile_name)), { parse_mode: "HTML" })
          .catch((e) => console.warn("[live-proof] expiry note failed:", (e as Error).message));
        await markPrompts(api, p.id, R.closedMark);
      }
    } catch (e) {
      console.error("[live-proof] sweep failed:", e);
    }
  };
  setTimeout(sweep, 120_000).unref?.();
  sweeper = setInterval(sweep, 30 * 60_000);
  sweeper.unref?.();
}

export function registerLiveProof(
  bot: Bot,
  opts: { webAppUrl: string; isAdmin: (id?: number) => boolean },
): void {
  const app = appOf(opts.webAppUrl);

  // From the app's profile page: ?start=lp_<profile id>.
  bot.command("start", async (ctx, next) => {
    const m = /^lp_([0-9a-f-]{36})$/i.exec(String(ctx.match ?? ""));
    if (!m || !ctx.from) return next();
    try {
      await askProof(ctx, m[1].toLowerCase());
    } catch (e) {
      console.error("[live-proof] ask failed:", e);
      recordBotError(e);
      await ctx.reply(T[guestLocale(ctx.from.language_code)].unavailable).catch(() => undefined);
    }
  });

  bot.callbackQuery(/^lp:ask:([0-9a-f-]{36})$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    try {
      await askProof(ctx, ctx.match[1]);
    } catch (e) {
      console.error("[live-proof] ask failed:", e);
      recordBotError(e);
      await ctx.reply(T[guestLocale(ctx.from.language_code)].unavailable).catch(() => undefined);
    }
  });

  bot.callbackQuery(/^lp:(rec|no):([0-9a-f-]{36})$/, async (ctx) => {
    const [, action, id] = ctx.match;
    const p = dbAvailable() ? await getProof(id) : null;
    if (!p || p.status !== "pending") {
      await ctx.answerCallbackQuery({ text: R.closed, show_alert: true });
      return;
    }
    if (!(await canRecord(ctx.from.id, p))) {
      await ctx.answerCallbackQuery({ text: R.notYours, show_alert: true });
      return;
    }
    if (action === "rec") {
      await arm(ctx.from.id, p.id);
      await ctx.answerCallbackQuery();
      await ctx.reply(R.armed);
      return;
    }
    if (!(await closeProof(p.id, "declined"))) {
      await ctx.answerCallbackQuery({ text: R.closed, show_alert: true });
      return;
    }
    await ctx.answerCallbackQuery();
    await disarm(ctx.from.id).catch(() => undefined);
    await markPrompts(ctx.api, p.id, R.declinedMark);
    const lang = guestLocale(p.locale);
    await ctx.api
      .sendMessage(p.client_tg_id, T[lang].declined(esc(p.profile_name)), { parse_mode: "HTML" })
      .catch((e) => console.warn("[live-proof] decline note failed:", (e as Error).message));
  });

  // The кружок itself. Only one that answers a request is taken here; any
  // other video message goes on to the model chat and the concierge.
  bot.on("message:video_note", async (ctx, next) => {
    if (ctx.chat.type !== "private" || !dbAvailable()) return next();
    const reply = ctx.message.reply_to_message;
    const id =
      (reply ? await proofForPrompt(ctx.chat.id, reply.message_id) : null) ??
      (await armedProof(ctx.from.id));
    if (!id) return next();
    const p = await getProof(id);
    if (!p || !(await canRecord(ctx.from.id, p))) return next();
    if (p.status !== "pending") {
      await disarm(ctx.from.id).catch(() => undefined);
      await ctx.reply(R.closed);
      return;
    }
    const check = acceptableVideoNote(ctx.message as any);
    if (check === "forwarded") return void (await ctx.reply(R.forwarded));
    if (check === "short") return void (await ctx.reply(R.short));
    // Claim it first: two people on the team must not both send one.
    if (!(await closeProof(p.id, "delivered"))) {
      await ctx.reply(R.closed);
      return;
    }
    await disarm(ctx.from.id).catch(() => undefined);
    const lang = guestLocale(p.locale);
    try {
      const copy = await ctx.api.copyMessage(p.client_tg_id, ctx.chat.id, ctx.message.message_id, {
        protect_content: true,
      });
      await ctx.api.sendMessage(p.client_tg_id, T[lang].proof(esc(p.profile_name), esc(p.code)), {
        parse_mode: "HTML",
        reply_parameters: { message_id: copy.message_id, allow_sending_without_reply: true },
        reply_markup: guestKeyboard(lang, app, p.profile_id),
        protect_content: true,
      });
    } catch (e) {
      console.warn("[live-proof] proof not delivered:", (e as Error).message);
      await ctx.reply(R.undelivered);
      return;
    }
    await ctx.reply(R.done);
    await markPrompts(ctx.api, p.id, R.doneMark);
  });

  // For the owner and managers: how the feature is used.
  bot.command("proofs", async (ctx, next) => {
    if (!opts.isAdmin(ctx.from?.id) || !hasPerm(ctx.from!.id, "stats")) return next();
    if (!dbAvailable()) return void (await ctx.reply("БД не подключена."));
    const s = await proofStats();
    const rate = s.asked ? Math.round((s.delivered / s.asked) * 100) : 0;
    await ctx.reply(
      [
        "<b>🎥 Живое доказательство, 30 дней</b>",
        `Запросов от гостей: ${s.asked}`,
        `Кружков доставлено: ${s.delivered} (${rate}%)`,
        `Отказов: ${s.declined} · не успели: ${s.expired}`,
      ].join("\n"),
      { parse_mode: "HTML" },
    );
  });
}
