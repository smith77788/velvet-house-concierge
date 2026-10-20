/* eslint-disable @typescript-eslint/no-explicit-any */
import { InlineKeyboard, type Api, type Bot } from "grammy";
import { dbAvailable } from "@/server/db";
import { escapeHtml as esc, guestLocale, notifyAdmins } from "@/server/inquiry";
import {
  askLineRu,
  eveningForLead,
  lastCityOf,
  pickCandidates,
  pickEvening,
  readEvening,
  setEveningMessage,
  startEvening,
  type EveningView,
} from "@/server/evening";
import { sttAvailable, transcribe } from "@/server/llm";
import { downloadTelegramFile } from "@/server/telegram-file";
import { EMPTY_ASK, type EveningAsk } from "@/lib/evening-parse";
import { formatDay, todayKey } from "@/lib/calendar";
import { cityName } from "@/lib/cities";
import { durationLabel, DURATION_LABEL } from "@/lib/durations";
import { recordBotError } from "./status";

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
    stale: "Этот выбор уже недоступен.",
  },
  en: {
    button: "🤖 An evening in one sentence",
    prompt:
      'Describe the evening in one sentence or a voice message. For example: "Tomorrow around nine, for three hours, in Dubai, like last time".',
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
    stale: "This choice is no longer available.",
  },
  ar: {
    button: "🤖 أمسية بجملة واحدة",
    prompt:
      "صف الأمسية بجملة واحدة أو برسالة صوتية. مثلًا: «غدًا نحو التاسعة، لثلاث ساعات، في دبي، كالمرة الماضية».",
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
    stale: "هذا الاختيار لم يعد متاحًا.",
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
  for (const r of v.rows) lines.push(`${ICON[r.state]} ${esc(r.name)}: ${t[r.state]}`);
  if (v.state === "picked") {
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
  await ctx.reply(T[lang].prompt);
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

async function handleSentence(ctx: any, raw: string): Promise<void> {
  const uid = ctx.from.id as number;
  const pending = awaiting.get(uid)!;
  const lang = pending.lang;
  const t = T[lang];
  const text = [pending.text, raw].filter(Boolean).join(". ");
  const status = await ctx.reply(t.reading);
  await ctx.replyWithChatAction?.("typing").catch(() => {});
  const read = await readEvening(text, todayKey());
  const ask: EveningAsk = { ...read, citySlug: read.citySlug ?? (await lastCityOf(uid)) };
  if (!ask.citySlug || !ask.day) {
    awaiting.set(uid, { ...pending, until: Date.now() + WAIT_MS, ask, text });
    await ctx.api
      .editMessageText(ctx.chat.id, status.message_id, ask.citySlug ? t.needDay : t.needCity)
      .catch(() => {});
    return;
  }
  awaiting.delete(uid);
  const candidates = await pickCandidates(ask, uid);
  const started = await startEvening({
    text,
    ask,
    candidates,
    tg: { id: uid, first_name: ctx.from.first_name, username: ctx.from.username },
    locale: lang,
  });
  if (!started) {
    await ctx.api.editMessageText(ctx.chat.id, status.message_id, t.failed).catch(() => {});
    return;
  }
  await setEveningMessage(started.id, status.message_id);
  await refreshEvening(ctx.api, started.leadId);
}

export function registerEvening(bot: Bot): void {
  bot.command("evening", async (ctx) => {
    if (!ctx.from || ctx.chat?.type !== "private" || !dbAvailable()) return;
    await promptEvening(ctx);
  });
  bot.callbackQuery("ev:start", async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!dbAvailable()) return;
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
    const t = T[pending.lang];
    try {
      if (m.voice || m.audio) {
        if (!sttAvailable()) return void (await ctx.reply(t.noVoice));
        const file = await ctx.api.getFile((m.voice ?? m.audio).file_id);
        const token = process.env.BOT_TOKEN;
        const buf =
          file.file_path && token
            ? await downloadTelegramFile(
                `https://api.telegram.org/file/bot${token}/${file.file_path}`,
              )
            : null;
        const said = buf ? await transcribe(new Blob([new Uint8Array(buf)]), "voice.ogg") : null;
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
    await ctx.editMessageText(text, { parse_mode: "HTML" }).catch(() => {});
    await notifyAdmins(
      `🤖 Вечер одной фразой: гость выбрал <b>${esc(r.name)}</b> (${esc(askLineRu(r.view.ask))}). ` +
        "Она уже согласилась, подтвердите гостю.",
    );
  });
}
