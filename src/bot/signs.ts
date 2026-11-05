/* eslint-disable @typescript-eslint/no-explicit-any */
import { refreshAutoTexts } from "@/server/auto-messages";
import { InlineKeyboard, InputFile, type Api, type Bot } from "grammy";
import { dbAvailable } from "@/server/db";
import { addDays, todayKey } from "@/lib/calendar";
import {
  allowSubmissionDistributed,
  deliverInquiry,
  escapeHtml as esc,
  guestLocale,
  inquirySchema,
  leadStatusMessage,
  notifyAdmins,
} from "@/server/inquiry";
import {
  actionOfEmoji,
  cityOf,
  lastLeadOf,
  markPackUsed,
  MAX_PACK,
  MEMORY_EMOJI,
  memoryOf,
  missingMemories,
  ownerOfPack,
  packNameFor,
  packOf,
  packTitleFor,
  saveMemory,
  savePack,
  SIGN_ACTIONS,
  SIGN_EMOJI,
  signPng,
  type LastLead,
  type SignAction,
} from "@/server/signs";
import { recordBotError } from "./status";

// Bot side of "Личный язык" (rules and drawing in src/server/signs.ts).
//
// /signs or "🔣 Язык без слов" in the menu: the bot draws the guest's own
// sticker pack and explains it once. From then on a sticker from that pack is
// the whole message: the bot answers with a reaction, the managers get the
// request. A sticker from someone else's pack does nothing.
//
// Callback data: "sg:open" (explain / offer), "sg:make" (draw the pack).

type Lang = "ru" | "en" | "ar";

const T = {
  ru: {
    offer: [
      "🔣 <b>Язык без слов</b>",
      "",
      "Нарисуем набор стикеров только для вас. Каждый узор означает действие: " +
        "отправили стикер, и консьерж всё понял. Писать ничего не нужно, а посторонний " +
        "в вашем телефоне увидит только абстрактные узоры с нейтральным названием.",
      "",
      "После каждого состоявшегося вечера в наборе появится знак-память: отправите его, " +
        "и консьерж предложит повторить тот вечер.",
    ].join("\n"),
    make: "Нарисовать мой набор",
    making: "Рисую ваш набор…",
    legend: (title: string) =>
      [
        `🔣 <b>Ваш личный язык: набор «${title}»</b>`,
        "Добавьте его кнопкой ниже и просто отправляйте мне стикер:",
        "",
        "🔁 петля: повторить прошлый вечер",
        "🌙 полумесяц: свободен сегодня вечером",
        "📅 календарь: хочу на выходных",
        "📞 волны: свяжитесь со мной",
        "✋ квадрат: стоп, отмените последнюю заявку",
        "❓ кольцо: что с моей заявкой",
        "✨ звёзды: повторить вечер из памяти",
        "",
        "Ответ придёт реакцией 👌 на ваш стикер, а консьерж свяжется как обычно. " +
          "Подсказка всегда здесь: /signs",
      ].join("\n"),
    add: "➕ Добавить набор",
    memory: (name: string) =>
      `✨ В вашем наборе новый знак-память: вечер с ${name}. Отправьте его, чтобы повторить.`,
    notYours: "Это личный набор другого человека, он работает только у владельца.",
    noLead:
      "Пока нечего повторять: заявок ещё не было. Загляните в каталог, а знак сработает в следующий раз.",
    noOpen: "Открытых заявок нет, отменять нечего.",
    noStatus: "Заявок пока нет. Отправьте 🌙 или 📅, и консьерж подберёт вечер.",
    tooFast: "Слишком много знаков подряд. Подождите минуту.",
    failed: "Не получилось передать знак консьержу. Попробуйте ещё раз или напишите словами.",
    unavailable: "Раздел временно недоступен. Попробуйте позже.",
    makeFailed: "Не получилось нарисовать набор. Попробуйте позже.",
  },
  en: {
    offer: [
      "🔣 <b>A language without words</b>",
      "",
      "We'll draw a sticker pack just for you. Each pattern is an action: send a sticker " +
        "and the concierge understands. Nothing to type, and anyone who sees your phone " +
        "sees only abstract patterns with a neutral name.",
      "",
      "After every evening that took place a memory sign joins the pack: send it and the " +
        "concierge will offer that evening again.",
    ].join("\n"),
    make: "Draw my pack",
    making: "Drawing your pack…",
    legend: (title: string) =>
      [
        `🔣 <b>Your own language: the “${title}” pack</b>`,
        "Add it with the button below and just send me a sticker:",
        "",
        "🔁 loop: repeat my last evening",
        "🌙 crescent: I'm free tonight",
        "📅 calendar: this weekend",
        "📞 waves: please contact me",
        "✋ square: stop, cancel my last request",
        "❓ ring: what's with my request",
        "✨ stars: repeat an evening from memory",
        "",
        "You'll get a 👌 reaction on your sticker and the concierge will be in touch as usual. " +
          "The key is always here: /signs",
      ].join("\n"),
    add: "➕ Add the pack",
    memory: (name: string) =>
      `✨ A new memory sign in your pack: the evening with ${name}. Send it to repeat it.`,
    notYours: "This is someone else's personal pack; it works only for its owner.",
    noLead:
      "Nothing to repeat yet: there were no requests. Browse the catalogue; the sign will work next time.",
    noOpen: "There are no open requests to cancel.",
    noStatus: "No requests yet. Send 🌙 or 📅 and the concierge will find an evening.",
    tooFast: "Too many signs in a row. Please wait a minute.",
    failed: "We couldn't pass the sign to the concierge. Please try again or write in words.",
    unavailable: "This section is temporarily unavailable. Please try later.",
    makeFailed: "We couldn't draw the pack. Please try later.",
  },
  ar: {
    offer: [
      "🔣 <b>لغة بلا كلمات</b>",
      "",
      "سنرسم لك مجموعة ملصقات خاصة بك وحدك. كل نقش يعني إجراءً: أرسل الملصق ويفهم الكونسيرج. " +
        "لا حاجة للكتابة، ومن يرى هاتفك يرى نقوشًا مجردة باسم محايد.",
      "",
      "بعد كل أمسية تمت تُضاف علامة ذكرى: أرسلها وسيعرض الكونسيرج تكرار تلك الأمسية.",
    ].join("\n"),
    make: "ارسم مجموعتي",
    making: "أرسم مجموعتك…",
    legend: (title: string) =>
      [
        `🔣 <b>لغتك الخاصة: مجموعة «${title}»</b>`,
        "أضفها بالزر أدناه وأرسل لي الملصق فحسب:",
        "",
        "🔁 حلقة: كرر أمسيتي السابقة",
        "🌙 هلال: أنا متفرغ الليلة",
        "📅 تقويم: في عطلة نهاية الأسبوع",
        "📞 موجات: تواصلوا معي",
        "✋ مربع: توقف، ألغِ طلبي الأخير",
        "❓ حلقة: ما حال طلبي",
        "✨ نجوم: كرر أمسية من الذاكرة",
        "",
        "سيصلك تفاعل 👌 على ملصقك وسيتواصل الكونسيرج كالمعتاد. المفتاح دائمًا هنا: /signs",
      ].join("\n"),
    add: "➕ أضف المجموعة",
    memory: (name: string) =>
      `✨ علامة ذكرى جديدة في مجموعتك: الأمسية مع ${name}. أرسلها لتكرارها.`,
    notYours: "هذه مجموعة خاصة بشخص آخر وتعمل لمالكها فقط.",
    noLead: "لا شيء لتكراره بعد: لم تكن هناك طلبات. تصفح الكتالوج وستعمل العلامة في المرة القادمة.",
    noOpen: "لا توجد طلبات مفتوحة لإلغائها.",
    noStatus: "لا توجد طلبات بعد. أرسل 🌙 أو 📅 وسيختار الكونسيرج أمسية.",
    tooFast: "علامات كثيرة متتالية. انتظر دقيقة.",
    failed: "تعذّر إيصال العلامة إلى الكونسيرج. حاول مجددًا أو اكتب بالكلمات.",
    unavailable: "هذا القسم غير متاح مؤقتًا. حاول لاحقًا.",
    makeFailed: "تعذّر رسم المجموعة. حاول لاحقًا.",
  },
} satisfies Record<Lang, Record<string, unknown>>;

/** What each sign asks the managers for (they work in Russian). */
const NOTE: Record<SignAction | "memory", string> = {
  again: "повторить прошлый вечер",
  tonight: "свободен сегодня вечером, подберите на сегодня",
  weekend: "хочет вечер на ближайших выходных",
  call: "просит связаться с ним",
  stop: "просит отменить последнюю заявку",
  status: "спрашивает о статусе заявки",
  memory: "повторить вечер из памяти",
};

const SOURCE = "Личный язык (стикер)";

/** The coming Saturday (today if it is Saturday) on the agency's calendar. */
export function weekendDay(today = todayKey()): string {
  const w = new Date(`${today}T00:00:00Z`).getUTCDay();
  return addDays(today, (6 - w + 7) % 7);
}

function legendKeyboard(lang: Lang, setName: string) {
  return new InlineKeyboard().url(T[lang].add, `https://t.me/addstickers/${setName}`);
}

/** The offer, or the key to the pack the guest already has. */
export async function sendSigns(ctx: any): Promise<void> {
  const lang = guestLocale(ctx.from?.language_code);
  if (!dbAvailable()) return void (await ctx.reply(T[lang].unavailable));
  const uid = ctx.from.id as number;
  const pack = await packOf(uid);
  if (pack) {
    await ctx.reply(T[lang].legend(esc(packTitleFor(uid, lang))), {
      parse_mode: "HTML",
      reply_markup: legendKeyboard(lang, pack),
    });
    await syncMemories(ctx.api, uid, lang).catch((e) =>
      console.warn("[signs] memory sync failed:", (e as Error).message),
    );
    return;
  }
  await ctx.reply(T[lang].offer, {
    parse_mode: "HTML",
    reply_markup: new InlineKeyboard().text(T[lang].make, "sg:make"),
  });
}

/** Draw the guest's pack in Telegram and remember it. */
async function makePack(api: Api, uid: number, lang: Lang, botUsername: string): Promise<string> {
  const existing = await packOf(uid);
  if (existing) return existing;
  const stickers = await Promise.all(
    SIGN_ACTIONS.map(async (a) => ({
      sticker: new InputFile(await signPng(uid, a), `${a}.png`),
      format: "static" as const,
      emoji_list: [SIGN_EMOJI[a]],
    })),
  );
  // A pack of that name may be left from an earlier erase: try the next one.
  for (let version = 0; version < 5; version++) {
    const name = packNameFor(uid, botUsername, version);
    try {
      await api.createNewStickerSet(uid, name, packTitleFor(uid, lang), stickers);
      await savePack(uid, name);
      return name;
    } catch (e) {
      if (!/occupied|already/i.test(String((e as Error).message))) throw e;
    }
  }
  throw new Error("no free sticker set name");
}

/**
 * Memory signs for evenings that took place and have none yet. Each one is
 * drawn, added to the pack and announced. Best effort, a few at a time.
 */
export async function syncMemories(api: Api, uid: number, lang: Lang): Promise<number> {
  const pack = await packOf(uid);
  if (!pack) return 0;
  const missing = await missingMemories(uid, 3);
  if (!missing.length) return 0;
  let added = 0;
  for (const lead of missing) {
    const set = await api.getStickerSet(pack);
    if (set.stickers.length >= MAX_PACK) break;
    await api.addStickerToSet(uid, pack, {
      sticker: new InputFile(await signPng(uid, "memory", set.stickers.length), "memory.png"),
      format: "static",
      emoji_list: [MEMORY_EMOJI],
    });
    const after = await api.getStickerSet(pack);
    const fresh = after.stickers.at(-1);
    if (!fresh) break;
    await saveMemory(uid, fresh.file_unique_id, lead);
    await api.sendMessage(uid, T[lang].memory(esc(lead.profile_name ?? "")), {
      parse_mode: "HTML",
    });
    added++;
  }
  return added;
}

function inquiryFrom(
  from: { id: number; first_name?: string; last_name?: string; username?: string },
  lang: Lang,
  fields: {
    city: string | null;
    date?: string | null;
    profileId?: string | null;
    profileName?: string | null;
  },
  note: string,
) {
  const guest = [from.first_name, from.last_name].filter(Boolean).join(" ").trim().slice(0, 120);
  const city = fields.city?.trim() ?? "";
  return inquirySchema.parse({
    profileId: fields.profileId ?? null,
    profileName: fields.profileName ?? null,
    name: guest.length >= 2 ? guest : "Гость",
    city: city.length >= 2 ? city : "не указан",
    date: fields.date ?? null,
    method: "telegram",
    contact: from.username ? `@${from.username}` : `Telegram ID ${from.id}`,
    notes: `Знак из личного набора стикеров: ${note}.`,
    locale: lang,
  });
}

type Outcome = { ok: true } | { ok: false; text: string };

/** Carry out one sign. */
async function perform(
  ctx: any,
  action: SignAction | "memory",
  lang: Lang,
  memory: { profile_id: string | null; profile_name: string | null; city: string } | null,
): Promise<Outcome> {
  const t = T[lang];
  const from = ctx.from;
  const uid = from.id as number;
  const last: LastLead | null = await lastLeadOf(uid);
  const send = async (fields: Parameters<typeof inquiryFrom>[2], note: string) => {
    if (!(await allowSubmissionDistributed(`tg:${uid}`)))
      return { ok: false, text: t.tooFast } as const;
    const r = await deliverInquiry(inquiryFrom(from, lang, fields, note), from, SOURCE);
    return r.ok ? ({ ok: true } as const) : ({ ok: false, text: t.failed } as const);
  };
  switch (action) {
    case "again":
      if (!last) return { ok: false, text: t.noLead };
      return send(
        { city: last.city, profileId: last.profile_id, profileName: last.profile_name },
        `${NOTE.again}` + (last.profile_name ? ` (${last.profile_name})` : ""),
      );
    case "memory":
      if (!memory) return { ok: false, text: t.noLead };
      return send(
        { city: memory.city, profileId: memory.profile_id, profileName: memory.profile_name },
        `${NOTE.memory}` + (memory.profile_name ? ` (${memory.profile_name})` : ""),
      );
    case "tonight":
      return send({ city: await cityOf(uid), date: todayKey() }, NOTE.tonight);
    case "weekend":
      return send({ city: await cityOf(uid), date: weekendDay() }, NOTE.weekend);
    case "call":
      return send({ city: await cityOf(uid) }, NOTE.call);
    case "stop": {
      if (!last || last.status === "closed") return { ok: false, text: t.noOpen };
      const who = from.username ? `@${esc(from.username)}` : `ID <code>${from.id}</code>`;
      const about = [last.profile_name, last.city].filter(Boolean).map((s) => esc(String(s)));
      const n = await notifyAdmins(
        `✋ <b>Гость ${who} просит отменить заявку</b>` +
          (about.length ? ` (${about.join(", ")})` : "") +
          `\n<i>Знак из личного набора стикеров. Закройте заявку в карточке, если всё верно.</i>`,
      );
      return n > 0 ? { ok: true } : { ok: false, text: t.failed };
    }
    case "status": {
      if (!last) return { ok: false, text: t.noStatus };
      const kind =
        last.status === "new"
          ? "received"
          : last.status === "in_progress"
            ? "in_progress"
            : last.outcome === "lost"
              ? "lost"
              : "closed";
      await refreshAutoTexts();
      const m = leadStatusMessage(kind, { ...last, locale: lang });
      await ctx.reply(m.text, { parse_mode: "HTML" });
      return { ok: true };
    }
  }
}

export function registerSigns(bot: Bot): void {
  bot.command("signs", (ctx) => sendSigns(ctx));

  bot.callbackQuery("sg:open", async (ctx) => {
    await ctx.answerCallbackQuery();
    await sendSigns(ctx);
  });

  bot.callbackQuery("sg:make", async (ctx) => {
    const lang = guestLocale(ctx.from.language_code);
    await ctx.answerCallbackQuery({ text: T[lang].making });
    if (!dbAvailable()) return void (await ctx.reply(T[lang].unavailable));
    try {
      const name = await makePack(ctx.api, ctx.from.id, lang, ctx.me.username);
      await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => undefined);
      await ctx.reply(T[lang].legend(esc(packTitleFor(ctx.from.id, lang))), {
        parse_mode: "HTML",
        reply_markup: legendKeyboard(lang, name),
      });
      await syncMemories(ctx.api, ctx.from.id, lang).catch((e) =>
        console.warn("[signs] memory sync failed:", (e as Error).message),
      );
    } catch (e) {
      console.error("[signs] pack not created:", e);
      recordBotError(e);
      await ctx.reply(T[lang].makeFailed).catch(() => undefined);
    }
  });

  // A sticker from one of our packs is a sign; any other goes on as before.
  bot.on("message:sticker", async (ctx, next) => {
    const st = ctx.message.sticker;
    if (ctx.chat.type !== "private" || !st.set_name || !dbAvailable()) return next();
    const owner = await ownerOfPack(st.set_name);
    if (owner === null) return next();
    const lang = guestLocale(ctx.from.language_code);
    if (owner !== ctx.from.id) return void (await ctx.reply(T[lang].notYours));
    try {
      const memory = await memoryOf(owner, st.file_unique_id);
      const action = memory ? "memory" : actionOfEmoji(st.emoji);
      if (!action) return void (await ctx.reply(T[lang].failed));
      const out = await perform(ctx, action, lang, memory);
      if (!out.ok) return void (await ctx.reply(out.text));
      await markPackUsed(owner);
      await ctx.api
        .setMessageReaction(ctx.chat.id, ctx.message.message_id, [{ type: "emoji", emoji: "👌" }])
        .catch(() => undefined);
      await syncMemories(ctx.api, owner, lang).catch((e) =>
        console.warn("[signs] memory sync failed:", (e as Error).message),
      );
    } catch (e) {
      console.error("[signs] sign failed:", e);
      recordBotError(e);
      await ctx.reply(T[lang].failed).catch(() => undefined);
    }
  });
}

/** Erasing a guest: delete the guest's pack in Telegram too (rows go with the erase). */
export async function dropPack(api: Api, uid: number): Promise<void> {
  const pack = await packOf(uid).catch(() => null);
  if (pack) await api.deleteStickerSet(pack).catch(() => undefined);
}
