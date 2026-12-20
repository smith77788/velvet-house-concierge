/* eslint-disable @typescript-eslint/no-explicit-any */
import { InlineKeyboard, type Api, type Bot } from "grammy";
import { dbAvailable } from "@/server/db";
import { changeLeadStatus, escapeHtml as esc, guestLocale, notifyAdmins } from "@/server/inquiry";
import { hasPerm } from "@/server/telegram-auth";
import {
  askLineRu,
  eveningForLead,
  lastCityOf,
  pickCandidates,
  pickEvening,
  publicProfileName,
  confirmEvening,
  readEvening,
  setEveningMessage,
  startEvening,
  type EveningView,
} from "@/server/evening";
import { sttAvailable, transcribe } from "@/server/llm";
import { downloadTelegramFile } from "@/server/telegram-file";
import { EMPTY_ASK, type EveningAsk } from "@/lib/evening-parse";
import { CALENDAR_TZ, formatDay, todayKey } from "@/lib/calendar";
import { cityName } from "@/lib/cities";
import { durationLabel, DURATION_LABEL } from "@/lib/durations";
import { priceGuideLabel } from "@/lib/price-guide";
import { recordBotError } from "./status";
import { unavailableText } from "./fallback";
import {
  foresightOn,
  setForesight,
  takeForesightOffers,
  type ForesightOffer,
} from "@/server/foresight";
import { withDistributedJobLock } from "@/server/distributed-job-lock";
import { durationKey } from "@/lib/model-agent";

// «Вечер одной фразой» in the bot (reading and storage in src/server/evening.ts).
// The guest taps the button or sends /evening, then one sentence or a voice
// message. One message shows the request as understood and each candidate's
// answer as her agent gets it, edited in place; when answers are in, the guest
// picks among those who said yes. Reasons for a "no" stay with the managers.

type Lang = "ru" | "en" | "ar";

const T = {
  ru: {
    button: "🤖 Вечер одной фразой",
    prompt:
      "Опишите вечер одной фразой или голосовым. Например: «Завтра около девяти, часа на три, в Москве, как в прошлый раз».",
    promptText:
      "Опишите вечер одной фразой. Например: «Завтра около девяти, часа на три, в Москве, как в прошлый раз».",
    reading: "⏳ Читаю ваш запрос…",
    needCity: "В каком городе? Допишите одним словом.",
    needDay: "На какой день? Например: «сегодня», «в пятницу», «25 октября».",
    noVoice: "Голосовые я пока не разбираю. Напишите, пожалуйста, текстом.",
    voiceFailed: "Не получилось разобрать голосовое. Напишите, пожалуйста, текстом.",
    failed: "Не получилось отправить запрос. Попробуйте ещё раз через минуту.",
    title: "🤖 <b>Ваш вечер</b>",
    understood: "Понял",
    asking: "Спрашиваю тех, кто подходит:",
    none: "Свободных анкет под запрос сейчас нет. Менеджер уже видит его и подберёт вариант.",
    waiting: "спрашиваю",
    yes: "свободна и согласна",
    no: "не сможет",
    manager: "уточнит менеджер",
    pick: "Выберите, с кем провести вечер:",
    pickBtn: (n: string) => `Выбрать: ${n}`,
    nobody: "Пока никто не подтвердил. Менеджер уже видит запрос и подберёт вариант.",
    picked: (n: string) => `Вы выбрали: <b>${n}</b>. Менеджер подтвердит и напишет вам.`,
    confirmed: (when: string, n: string) =>
      `✅ Вечер подтверждён: ${when}, <b>${n}</b>. Менеджер напишет детали в этом чате.`,
    stale: "Этот выбор уже недоступен.",
    foresightOffer: "🔮 Готовить такой вечер заранее",
    foresightOn:
      "Включено. Когда у вас сложится привычка, например пятница и та же модель, я накануне предложу такой вечер готовым. Выключить можно одной кнопкой.",
    foresightOff: "Выключено. Больше не предлагаю вечер заранее.",
    offerTitle: "🔮 <b>Ваш вечер на завтра</b>",
    offerBody: (when: string, who: string | null) =>
      `${when}${who ? `, ${who}` : ""}, как обычно. Собрать? Я сразу спрошу${who ? " её" : " подходящих"} и покажу ответ здесь.`,
    offerGo: "✨ Да, собрать",
    offerSkip: "Не в этот раз",
    offerStop: "Больше не предлагать",
    skipped: "Хорошо, не в этот раз.",
    topic: "Вечер",
  },
  en: {
    button: "🤖 An evening in one sentence",
    prompt:
      'Describe the evening in one sentence or a voice message. For example: "Tomorrow around nine, for three hours, in Dubai, like last time".',
    promptText:
      'Describe the evening in one sentence. For example: "Tomorrow around nine, for three hours, in Dubai, like last time".',
    reading: "⏳ Reading your request…",
    needCity: "Which city? Just add one word.",
    needDay: 'Which day? For example: "today", "on Friday", "October 25".',
    noVoice: "I can't read voice messages yet. Please write it as text.",
    voiceFailed: "I couldn't make out the voice message. Please write it as text.",
    failed: "The request couldn't be sent. Please try again in a minute.",
    title: "🤖 <b>Your evening</b>",
    understood: "Understood",
    asking: "Asking those who fit:",
    none: "No profile fits right now. The manager already sees your request and will find an option.",
    waiting: "asking",
    yes: "free and happy to",
    no: "can't make it",
    manager: "the manager will check",
    pick: "Choose who you'd like to spend the evening with:",
    pickBtn: (n: string) => `Choose ${n}`,
    nobody:
      "No one has confirmed yet. The manager already sees your request and will find an option.",
    picked: (n: string) => `You chose <b>${n}</b>. The manager will confirm and write to you.`,
    confirmed: (when: string, n: string) =>
      `✅ Your evening is confirmed: ${when}, <b>${n}</b>. The manager will send the details in this chat.`,
    stale: "This choice is no longer available.",
    foresightOffer: "🔮 Prepare an evening like this in advance",
    foresightOn:
      "On. When a habit forms, say Friday with the same model, I'll offer that evening ready the day before. One button turns it off.",
    foresightOff: "Off. I won't offer evenings in advance any more.",
    offerTitle: "🔮 <b>Your evening tomorrow</b>",
    offerBody: (when: string, who: string | null) =>
      `${when}${who ? `, ${who}` : ""}, as usual. Shall I set it up? I'll ask${who ? " her" : " those who fit"} right away and show the answer here.`,
    offerGo: "✨ Yes, set it up",
    offerSkip: "Not this time",
    offerStop: "Stop offering",
    skipped: "All right, not this time.",
    topic: "Evening",
  },
  ar: {
    button: "🤖 أمسية بجملة واحدة",
    prompt:
      "صف الأمسية بجملة واحدة أو برسالة صوتية. مثلًا: «غدًا نحو التاسعة، لثلاث ساعات، في دبي، كالمرة الماضية».",
    promptText:
      "صف الأمسية بجملة واحدة. مثلًا: «غدًا نحو التاسعة، لثلاث ساعات، في دبي، كالمرة الماضية».",
    reading: "⏳ أقرأ طلبك…",
    needCity: "في أي مدينة؟ أضف كلمة واحدة.",
    needDay: "في أي يوم؟ مثلًا: «اليوم»، «الجمعة»، «25 أكتوبر».",
    noVoice: "لا أستطيع قراءة الرسائل الصوتية بعد. اكتبها نصًا من فضلك.",
    voiceFailed: "تعذّر فهم الرسالة الصوتية. اكتبها نصًا من فضلك.",
    failed: "تعذّر إرسال الطلب. حاول مجددًا بعد دقيقة.",
    title: "🤖 <b>أمسيتك</b>",
    understood: "فهمت",
    asking: "أسأل من يناسب:",
    none: "لا يوجد ملف مناسب الآن. المدير يرى طلبك وسيجد خيارًا.",
    waiting: "أسأل",
    yes: "متاحة وموافقة",
    no: "لا تستطيع",
    manager: "سيتحقق المدير",
    pick: "اختر مع من تقضي الأمسية:",
    pickBtn: (n: string) => `اختيار ${n}`,
    nobody: "لم يؤكد أحد بعد. المدير يرى طلبك وسيجد خيارًا.",
    picked: (n: string) => `اخترت <b>${n}</b>. سيؤكد المدير ويكتب إليك.`,
    confirmed: (when: string, n: string) =>
      `✅ تم تأكيد أمسيتك: ${when}، <b>${n}</b>. سيرسل المدير التفاصيل في هذه المحادثة.`,
    stale: "هذا الاختيار لم يعد متاحًا.",
    foresightOffer: "🔮 حضّر أمسية كهذه مسبقًا",
    foresightOn:
      "مفعّل. عندما تتكوّن عادة، كالجمعة مع العارضة نفسها، سأعرض الأمسية جاهزة في اليوم السابق. يمكن الإيقاف بزر واحد.",
    foresightOff: "متوقف. لن أعرض أمسيات مسبقًا بعد الآن.",
    offerTitle: "🔮 <b>أمسيتك غدًا</b>",
    offerBody: (when: string, who: string | null) =>
      `${when}${who ? `، ${who}` : ""}، كالمعتاد. هل أرتبها؟ سأسأل فورًا وأعرض الرد هنا.`,
    offerGo: "✨ نعم، رتّبها",
    offerSkip: "ليس هذه المرة",
    offerStop: "توقف عن العرض",
    skipped: "حسنًا، ليس هذه المرة.",
    topic: "أمسية",
  },
} as const;

export const eveningButtonText = (lang: Lang) => T[lang].button;

const ICON = { waiting: "⏳", yes: "✅", no: "❌", manager: "💬" } as const;

function askLine(ask: EveningAsk, lang: Lang): string {
  return [
    ask.day ? formatDay(ask.day, lang, true) : null,
    ask.time,
    ask.duration ? durationLabel(DURATION_LABEL[ask.duration].ru, lang) : null,
    ask.citySlug ? cityName(ask.citySlug, lang) : null,
  ]
    .filter(Boolean)
    .join(", ");
}

/** The live message: the request as understood, each candidate's answer, then the choice. */
export function renderEvening(v: EveningView, lang: Lang): { text: string; kb?: InlineKeyboard } {
  const t = T[lang];
  const lines = [t.title, "", `${t.understood}: ${esc(askLine(v.ask, lang))}.`, ""];
  if (!v.rows.length) return { text: [...lines, t.none].join("\n") };
  lines.push(t.asking);
  for (const r of v.rows) {
    const price = r.state === "yes" && r.price ? ` · ${esc(priceGuideLabel(r.price, lang))}` : "";
    lines.push(`${ICON[r.state]} ${esc(r.name)}: ${t[r.state]}${price}`);
  }
  if (v.state === "picked" || v.state === "confirmed") {
    const name = v.rows.find((r) => r.id === v.pickedProfileId)?.name ?? "";
    return { text: [...lines, "", t.picked(esc(name))].join("\n") };
  }
  const yes = v.rows.filter((r) => r.state === "yes");
  const waiting = v.rows.some((r) => r.state === "waiting");
  if (yes.length) {
    const kb = new InlineKeyboard();
    for (const r of yes) kb.text(t.pickBtn(r.name), `ev:pick:${v.id}:${r.id}`).row();
    return { text: [...lines, "", t.pick].join("\n"), kb };
  }
  if (!waiting) return { text: [...lines, "", t.nobody].join("\n") };
  return { text: lines.join("\n") };
}

// Guests the bot is waiting on for a sentence, with what it already understood.
const awaiting = new Map<number, { until: number; ask: EveningAsk; text: string; lang: Lang }>();
const WAIT_MS = 10 * 60_000;

async function promptEvening(ctx: any): Promise<void> {
  const lang = guestLocale(ctx.from?.language_code) as Lang;
  awaiting.set(ctx.from.id, { until: Date.now() + WAIT_MS, ask: EMPTY_ASK, text: "", lang });
  // Voice is offered only when a transcription service is set up.
  await ctx.reply(sttAvailable() ? T[lang].prompt : T[lang].promptText);
}

/** Every change to a candidate's answer redraws the guest's message. */
export async function refreshEvening(api: Api, leadId: string): Promise<void> {
  try {
    const v = await eveningForLead(leadId);
    if (!v?.messageId) return;
    const { text, kb } = renderEvening(v, v.locale);
    await api
      .editMessageText(v.tgUserId, v.messageId, text, { parse_mode: "HTML", reply_markup: kb })
      .catch(() => {});
  } catch (e) {
    console.error("[evening] refresh failed:", e);
  }
}

/**
 * Telegram shows "typing…" for about 5 seconds per request: repeat it while a
 * slow step (speech-to-text, the AI reading) runs. Returns the stop function.
 */
export function keepTyping(ctx: {
  replyWithChatAction?: (action: "typing") => Promise<unknown>;
}): () => void {
  const ping = () => void ctx.replyWithChatAction?.("typing").catch(() => {});
  ping();
  const timer = setInterval(ping, 4_500);
  timer.unref?.();
  return () => clearInterval(timer);
}

async function handleSentence(ctx: any, raw: string): Promise<void> {
  const uid = ctx.from.id as number;
  const pending = awaiting.get(uid)!;
  const lang = pending.lang;
  const t = T[lang];
  const text = [pending.text, raw].filter(Boolean).join(". ");
  // While it reads, the guest sees a live draft (Telegram's streaming
  // preview); clients without it get an ordinary message that is edited.
  const draftId = (Date.now() % 1_000_000_000) + 1;
  const drafted = await showDraft(ctx.api, uid, draftId, t.reading);
  const status = drafted ? null : await ctx.reply(t.reading);
  const stopTyping = keepTyping(ctx);
  const read = await readEvening(text, todayKey()).finally(stopTyping);
  const ask: EveningAsk = { ...read, citySlug: read.citySlug ?? (await lastCityOf(uid)) };
  if (!ask.citySlug || !ask.day) {
    awaiting.set(uid, { ...pending, until: Date.now() + WAIT_MS, ask, text });
    const question = ask.citySlug ? t.needDay : t.needCity;
    if (status)
      await ctx.api.editMessageText(ctx.chat.id, status.message_id, question).catch(() => {});
    else await ctx.reply(question);
    return;
  }
  awaiting.delete(uid);
  if (drafted)
    await showDraft(
      ctx.api,
      uid,
      draftId,
      [t.title, "", `${t.understood}: ${esc(askLine(ask, lang))}.`, "", t.asking].join("\n"),
    );
  await launchEvening(ctx, ask, text, lang, status?.message_id ?? null);
}

/** A streamed draft in the guest's chat; false when the client or API can't show one. */
async function showDraft(api: Api, uid: number, draftId: number, text: string): Promise<boolean> {
  try {
    await api.sendMessageDraft(uid, draftId, text, { parse_mode: "HTML" });
    return true;
  } catch {
    return false;
  }
}

/** The evening's name in the guest's topic list: «Вечер · пт, 24 окт., 21:00, Москва». */
const topicName = (ask: EveningAsk, lang: Lang) =>
  `${T[lang].topic} · ${askLine(ask, lang)}`.slice(0, 128);

/**
 * Its own topic in the guest's chat, when the bot has topics switched on
 * (BotFather Mini App → bot → Bot Settings → Threaded Mode): every evening keeps its answers,
 * choice and confirmation together. Null means the main chat.
 */
async function openTopic(ctx: any, ask: EveningAsk, lang: Lang): Promise<number | null> {
  if (!ctx.me?.has_topics_enabled) return null;
  try {
    const topic = await ctx.api.createForumTopic(ctx.from.id, topicName(ask, lang));
    return topic.message_thread_id ?? null;
  } catch (e) {
    console.warn("[evening] topic not created:", (e as Error).message);
    return null;
  }
}

/**
 * Ask the candidates' agents and show the live evening message: in the
 * evening's own topic when there is one, otherwise in `placeholderId` (edited)
 * or a new message.
 */
async function launchEvening(
  ctx: any,
  ask: EveningAsk,
  text: string,
  lang: Lang,
  placeholderId: number | null,
): Promise<void> {
  const uid = ctx.from.id as number;
  const candidates = await pickCandidates(ask, uid);
  const started = await startEvening({
    text,
    ask,
    candidates,
    tg: { id: uid, first_name: ctx.from.first_name, username: ctx.from.username },
    locale: lang,
  });
  if (!started) {
    if (placeholderId)
      await ctx.api.editMessageText(uid, placeholderId, T[lang].failed).catch(() => {});
    else await ctx.reply(T[lang].failed).catch(() => {});
    return;
  }
  const topicId = await openTopic(ctx, ask, lang);
  if (placeholderId && !topicId) {
    await setEveningMessage(started.id, placeholderId);
    await refreshEvening(ctx.api, started.leadId);
    return;
  }
  const v = await eveningForLead(started.leadId);
  const { text: body, kb } = v ? renderEvening(v, lang) : { text: T[lang].title, kb: undefined };
  const sent = await ctx.api.sendMessage(uid, body, {
    parse_mode: "HTML",
    reply_markup: kb,
    ...(topicId ? { message_thread_id: topicId } : {}),
  });
  await setEveningMessage(started.id, sent.message_id, topicId);
  if (placeholderId) await ctx.api.deleteMessage(uid, placeholderId).catch(() => {});
  // Answers that came in before the message was stored.
  await refreshEvening(ctx.api, started.leadId);
}

// ---------- «Вечер заранее» ----------

/** The day before a guest's habit: the evening, ready to start with one tap. */
async function sendForesightOffer(api: Api, o: ForesightOffer): Promise<void> {
  const t = T[o.locale];
  const when = [
    formatDay(o.habit.day, o.locale, true),
    o.habit.duration ? durationLabel(DURATION_LABEL[o.habit.duration].ru, o.locale) : null,
    cityName(o.citySlug, o.locale),
  ]
    .filter(Boolean)
    .join(", ");
  await api.sendMessage(
    o.tgUserId,
    [t.offerTitle, "", t.offerBody(esc(when), o.profile ? esc(o.profile.name) : null)].join("\n"),
    {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard()
        .text(
          t.offerGo,
          `ev:fs:go:${o.habit.day}:${o.habit.duration ?? "-"}:${o.profile?.id ?? "-"}`,
        )
        .row()
        .text(t.offerSkip, "ev:fs:skip")
        .text(t.offerStop, "ev:fs:off"),
    },
  );
}

let foresightTimer: ReturnType<typeof setInterval> | null = null;

/** Hourly; offers go out between 12:00 and 20:00 Moscow time, once per habit day. */
export function startForesight(api: Api): void {
  if (foresightTimer || !dbAvailable()) return;
  const sweep = async () => {
    const hour = Number(
      new Intl.DateTimeFormat("en-GB", {
        hour: "2-digit",
        hour12: false,
        timeZone: CALENDAR_TZ,
      }).format(new Date()),
    );
    if (hour < 12 || hour >= 20) return;
    try {
      await withDistributedJobLock("job:evening-foresight", async () => {
        for (const o of await takeForesightOffers()) {
          await sendForesightOffer(api, o).catch((e) =>
            console.warn("[evening] foresight offer failed:", (e as Error).message),
          );
        }
      });
    } catch (e) {
      console.error("[evening] foresight sweep failed:", e);
      recordBotError(e);
    }
  };
  void sweep();
  foresightTimer = setInterval(sweep, 60 * 60_000);
  foresightTimer.unref?.();
}

export function registerEvening(
  bot: Bot,
  opts: {
    isAdmin: (id?: number) => boolean;
    /** Reply-keyboard control buttons (menu) that must never be read as a sentence. */
    controlTexts?: readonly string[];
  },
): void {
  bot.command("evening", async (ctx) => {
    if (!ctx.from || ctx.chat?.type !== "private") return;
    if (!dbAvailable()) return void (await ctx.reply(unavailableText(ctx)));
    await promptEvening(ctx);
  });
  // From the website or the Mini App: t.me/<bot>?start=evening.
  bot.command("start", async (ctx, next) => {
    if (ctx.match !== "evening") return next();
    if (!ctx.from || ctx.chat?.type !== "private") return;
    if (!dbAvailable()) return void (await ctx.reply(unavailableText(ctx)));
    await promptEvening(ctx);
  });
  bot.callbackQuery("ev:start", async (ctx) => {
    if (!dbAvailable())
      return void (await ctx.answerCallbackQuery({ text: unavailableText(ctx), show_alert: true }));
    await ctx.answerCallbackQuery();
    await promptEvening(ctx);
  });

  // Only claims a message while the bot waits for this guest's sentence.
  bot.on("message", async (ctx: any, next) => {
    const uid = ctx.from?.id as number | undefined;
    const pending = uid ? awaiting.get(uid) : undefined;
    const m = ctx.message;
    if (!pending || ctx.chat.type !== "private" || m.text?.startsWith("/")) return next();
    if (pending.until < Date.now()) {
      awaiting.delete(uid!);
      return next();
    }
    // A tap on a persistent control button (the «☰ Меню» key) arrives as plain
    // text. It is navigation, not the sentence: let the menu open and drop the
    // wait, so the next thing the guest types isn't read as a city either.
    if (
      typeof m.text === "string" &&
      opts.controlTexts?.some((label) => label.trim() === m.text.trim())
    ) {
      awaiting.delete(uid!);
      return next();
    }
    const t = T[pending.lang];
    try {
      if (m.voice || m.audio) {
        if (!sttAvailable()) return void (await ctx.reply(t.noVoice));
        // Download plus speech-to-text can take a while: show "typing…" the
        // whole time, not a silent chat that looks like the voice note was lost.
        const stopTyping = keepTyping(ctx);
        let said: string | null;
        try {
          const file = await ctx.api.getFile((m.voice ?? m.audio).file_id);
          const token = process.env.BOT_TOKEN;
          const buf =
            file.file_path && token
              ? await downloadTelegramFile(
                  `https://api.telegram.org/file/bot${token}/${file.file_path}`,
                )
              : null;
          said = buf
            ? await transcribe(new Blob([new Uint8Array(buf)]), "voice.ogg", pending.lang)
            : null;
        } finally {
          stopTyping();
        }
        if (!said) return void (await ctx.reply(t.voiceFailed));
        return await handleSentence(ctx, said);
      }
      if (typeof m.text === "string" && m.text.trim())
        return await handleSentence(ctx, m.text.trim());
      return next();
    } catch (e) {
      console.error("[evening] failed:", e);
      recordBotError(e);
      awaiting.delete(uid!);
      await ctx.reply(t.failed).catch(() => {});
    }
  });

  bot.callbackQuery(/^ev:pick:([0-9a-f-]{36}):([0-9a-f-]{36})$/, async (ctx) => {
    const lang = guestLocale(ctx.from.language_code) as Lang;
    const r = await pickEvening(ctx.match[1], ctx.from.id, ctx.match[2]);
    if (!r) {
      await ctx.answerCallbackQuery({ text: T[lang].stale });
      return;
    }
    await ctx.answerCallbackQuery();
    const { text } = renderEvening(r.view, lang);
    const kb = (await foresightOn(ctx.from.id))
      ? undefined
      : new InlineKeyboard().text(T[lang].foresightOffer, "ev:fs:on");
    await ctx.editMessageText(text, { parse_mode: "HTML", reply_markup: kb }).catch(() => {});
    await notifyAdmins(
      `🤖 Вечер одной фразой: гость выбрал <b>${esc(r.name)}</b> (${esc(askLineRu(r.view.ask))}). ` +
        "Она уже согласилась, подтвердите гостю.",
      {
        inline_keyboard: [[{ text: "✅ Подтвердить гостю", callback_data: `ev:ok:${r.view.id}` }]],
      },
    );
  });

  bot.callbackQuery(/^ev:fs:(on|off|skip)$/, async (ctx) => {
    const lang = guestLocale(ctx.from.language_code) as Lang;
    await ctx.answerCallbackQuery();
    const action = ctx.match[1];
    if (action === "skip") {
      await ctx.editMessageText(T[lang].skipped).catch(() => {});
      return;
    }
    await setForesight(ctx.from.id, action === "on", lang);
    await ctx.editMessageReplyMarkup().catch(() => {});
    await ctx.reply(action === "on" ? T[lang].foresightOn : T[lang].foresightOff);
  });

  bot.callbackQuery(
    /^ev:fs:go:(\d{4}-\d{2}-\d{2}):([a-z0-9]+|-):([0-9a-f-]{36}|-)$/,
    async (ctx) => {
      const lang = guestLocale(ctx.from.language_code) as Lang;
      await ctx.answerCallbackQuery();
      const [, day, dur, pid] = ctx.match;
      if (day < todayKey()) {
        await ctx.editMessageText(T[lang].stale).catch(() => {});
        return;
      }
      const citySlug = await lastCityOf(ctx.from.id);
      const name = pid !== "-" ? await publicProfileName(pid) : null;
      const ask: EveningAsk = {
        ...EMPTY_ASK,
        day,
        duration: durationKey(dur),
        citySlug,
        names: name ? [name] : [],
        likeBefore: true,
      };
      if (!ask.citySlug) {
        await ctx.editMessageText(T[lang].failed).catch(() => {});
        return;
      }
      await ctx.editMessageText(T[lang].reading).catch(() => {});
      const messageId = ctx.callbackQuery.message?.message_id;
      if (!messageId) return;
      await launchEvening(ctx, ask, "🔮 вечер заранее, как обычно", lang, messageId);
    },
  );

  // The manager's one tap: the guest and the model hear the evening is on.
  bot.callbackQuery(/^ev:ok:([0-9a-f-]{36})$/, async (ctx) => {
    if (!opts.isAdmin(ctx.from.id) || !hasPerm(ctx.from.id, "leads")) {
      await ctx.answerCallbackQuery({ text: "Недостаточно прав." });
      return;
    }
    const c = await confirmEvening(ctx.match[1]);
    if (!c) {
      await ctx.answerCallbackQuery({ text: "Уже подтверждено или выбор отменён." });
      return;
    }
    const who = ctx.from.username ? `@${ctx.from.username}` : ctx.from.first_name;
    await ctx.answerCallbackQuery({ text: "Подтверждено" });
    await changeLeadStatus(c.view.leadId, "in_progress", who).catch((e) =>
      console.error("[evening] status failed:", e),
    );
    const lang = c.view.locale;
    const topic = c.view.topicId;
    const guestAccepted = await ctx.api
      .sendMessage(
        c.view.tgUserId,
        T[lang].confirmed(esc(askLine(c.view.ask, lang)), esc(c.name)),
        { parse_mode: "HTML", ...(topic ? { message_thread_id: topic } : {}) },
      )
      .then(() => true, () => false);
    if (topic)
      await ctx.api
        .editForumTopic(c.view.tgUserId, topic, {
          name: `✅ ${topicName(c.view.ask, lang)}`.slice(0, 128),
        })
        .catch(() => {});
    const modelAccepted = c.modelTgId
      ? await ctx.api
          .sendMessage(
            c.modelTgId,
            `✅ Вечер подтверждён: ${esc(askLineRu(c.view.ask))}. Менеджер пришлёт детали.`,
            { parse_mode: "HTML" },
          )
          .then(() => true, () => false)
      : null;
    const msg = ctx.callbackQuery.message;
    const base = msg && "text" in msg ? (msg.text ?? "") : "";
    const receipt = (accepted: boolean | null) =>
      accepted === null ? "не отправляли" : accepted ? "Telegram принял" : "не подтверждено";
    const delivery = `Уведомления: гость — ${receipt(guestAccepted)}; модель — ${receipt(modelAccepted)}.`;
    await ctx
      .editMessageText(`${esc(base)}\n\n✅ Подтвердил ${esc(who)}\n${delivery}`, { parse_mode: "HTML" })
      .catch(() => {});
  });
}
