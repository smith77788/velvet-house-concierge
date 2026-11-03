import { Bot, Context, InlineKeyboard } from "grammy";
import { dbAvailable, listPrivateProfiles, listProfiles } from "@/server/db";
import {
  appendPersistedIntentCapsuleRevision,
  createPersistedIntentCapsule,
  grantIntentCapsuleConsent,
  IntentCapsuleStoreError,
  readLatestPersistedIntentCapsule,
  withdrawIntentCapsuleConsent,
} from "@/server/intent-capsule-store";
import {
  projectIntentCapsule,
  upsertIntentField,
  type IntentCapsule,
} from "@/server/intent-capsule";
import { CITIES, cityName, LANGUAGES } from "@/lib/cities";

type BotLocale = "ru" | "en" | "ar";

const COPY = {
  ru: {
    title: "<b>Приватный бриф</b>",
    intro:
      "Сохраните город и язык для консьержа. Данные хранятся ограниченное время и доступны только вам и менеджеру с правом работы с заявками.",
    enable: "Включить приватный бриф",
    enabled: "Приватный бриф включён.",
    active: "Ваш приватный бриф",
    until: "Действует до",
    city: "Выбрать город",
    language: "Выбрать язык",
    saved: "Сохранено",
    disabled: "Приватный бриф отключён, активные предпочтения больше не показываются.",
    open: "Открыть в приложении",
    unavailable: "Приватный бриф временно недоступен. Попробуйте позже.",
    duplicate: "Это предпочтение уже сохранено.",
  },
  en: {
    title: "<b>Private brief</b>",
    intro:
      "Save a city and language for the concierge. Data is retained for a limited time and visible only to you and an authorised manager.",
    enable: "Enable private brief",
    enabled: "Private brief enabled.",
    active: "Your private brief",
    until: "Active until",
    city: "Choose a city",
    language: "Choose a language",
    saved: "Saved",
    disabled: "Private brief disabled; active preferences are no longer shown.",
    open: "Open in the app",
    unavailable: "Private brief is temporarily unavailable. Please try later.",
    duplicate: "This preference is already saved.",
  },
  ar: {
    title: "<b>الموجز الخاص</b>",
    intro:
      "احفظ المدينة واللغة للكونسيرج. تُحفظ البيانات لفترة محدودة ولا يراها إلا أنت ومدير مخوّل.",
    enable: "تفعيل الموجز الخاص",
    enabled: "تم تفعيل الموجز الخاص.",
    active: "موجزك الخاص",
    until: "متاح حتى",
    city: "اختر المدينة",
    language: "اختر اللغة",
    saved: "تم الحفظ",
    disabled: "تم إيقاف الموجز الخاص ولن تظهر التفضيلات النشطة.",
    open: "افتح التطبيق",
    unavailable: "الموجز الخاص غير متاح مؤقتًا. حاول لاحقًا.",
    duplicate: "هذا التفضيل محفوظ بالفعل.",
  },
} as const;

function localeOf(ctx: Context): BotLocale {
  const code = String(ctx.from?.language_code ?? "ru").toLowerCase();
  return code.startsWith("ru") ? "ru" : code.startsWith("ar") ? "ar" : "en";
}

function ownerKey(ctx: Context): string {
  if (!ctx.from) throw new Error("MISSING_FROM");
  return `telegram:${ctx.from.id}`;
}

/** Cities with published profiles (public or club); every city when there
 *  are none yet or the base is unreachable, so the brief can still be filled. */
async function briefCities(): Promise<(typeof CITIES)[number][]> {
  try {
    if (!dbAvailable()) return CITIES;
    const slugs = new Set<string>();
    const profiles = [
      ...(await listProfiles({ onlyPublished: true })),
      ...(await listPrivateProfiles()),
    ];
    for (const p of profiles) {
      const locations = p.locations?.map((l) => l.city_slug).filter(Boolean) ?? [];
      for (const slug of locations.length ? locations : [p.city_slug]) if (slug) slugs.add(slug);
    }
    const live = CITIES.filter((c) => slugs.has(c.slug));
    return live.length ? live : CITIES;
  } catch {
    return CITIES;
  }
}

export function briefKeyboard(
  locale: BotLocale,
  webAppUrl: string,
  active: IntentCapsule | null,
  cities: readonly (typeof CITIES)[number][] = CITIES,
) {
  const t = COPY[locale];
  const keyboard = new InlineKeyboard();
  const projection = active ? projectIntentCapsule(active, "owner") : null;
  const has = (kind: string) => !!projection?.fields.some((field) => field.value.kind === kind);
  if (!active) return keyboard.text(t.enable, "brief:consent");
  if (!has("city")) {
    const shown = cities.slice(0, 12);
    for (let index = 0; index < shown.length; index += 2) {
      keyboard.text(cityName(shown[index].slug, locale), `brief:city:${shown[index].slug}`);
      if (shown[index + 1])
        keyboard.text(
          cityName(shown[index + 1].slug, locale),
          `brief:city:${shown[index + 1].slug}`,
        );
      keyboard.row();
    }
  }
  if (!has("language")) {
    for (const [index, language] of LANGUAGES.entries()) {
      keyboard.text(language, `brief:lang:${index}`);
      if (index % 2 === 1) keyboard.row();
    }
  }
  if (webAppUrl) keyboard.webApp(t.open, webAppUrl).row();
  return keyboard;
}

export function briefText(
  locale: BotLocale,
  active: IntentCapsule | null,
  prefix?: string,
): string {
  const t = COPY[locale];
  if (!active) return [prefix, t.title, "", t.intro].filter(Boolean).join("\n");
  const projection = projectIntentCapsule(active, "owner");
  const values = projection.fields.map((field) => {
    if (field.value.kind === "city") return `• ${cityName(field.value.citySlug, locale)}`;
    if (field.value.kind === "language") return `• ${field.value.language}`;
    return `• ${field.value.kind}`;
  });
  return [
    prefix,
    t.title,
    "",
    t.active,
    values.length ? values.join("\n") : `• ${t.saved}`,
    `${t.until}: ${new Date(projection.expiresAt).toLocaleDateString(locale)}`,
  ]
    .filter(Boolean)
    .join("\n");
}

async function currentOrCreate(ctx: Context): Promise<IntentCapsule> {
  const key = ownerKey(ctx);
  let capsule = await readLatestPersistedIntentCapsule(key);
  if (capsule) return capsule;
  capsule = await createPersistedIntentCapsule({ ownerKey: key });
  return capsule;
}

async function sendBrief(ctx: Context, webAppUrl: string, prefix?: string): Promise<void> {
  const locale = localeOf(ctx);
  try {
    const active = await readLatestPersistedIntentCapsule(ownerKey(ctx));
    await ctx.reply(briefText(locale, active, prefix), {
      parse_mode: "HTML",
      reply_markup: briefKeyboard(locale, webAppUrl, active, await briefCities()),
    });
  } catch (error) {
    if (error instanceof IntentCapsuleStoreError && error.code === "CONSENT_REQUIRED") {
      await ctx.reply(briefText(locale, null), {
        parse_mode: "HTML",
        reply_markup: briefKeyboard(locale, webAppUrl, null, await briefCities()),
      });
      return;
    }
    console.error("[bot] intent capsule status failed:", error);
    await ctx.reply(COPY[locale].unavailable);
  }
}

export function registerIntentCapsule(bot: Bot, webAppUrl: string): void {
  bot.command("brief", async (ctx) => sendBrief(ctx, webAppUrl));

  bot.callbackQuery("brief:consent", async (ctx) => {
    const locale = localeOf(ctx);
    try {
      const key = ownerKey(ctx);
      await grantIntentCapsuleConsent({ ownerKey: key });
      await currentOrCreate(ctx);
      const active = await readLatestPersistedIntentCapsule(key);
      await ctx.answerCallbackQuery({ text: COPY[locale].enabled });
      await ctx.editMessageText(briefText(locale, active), {
        parse_mode: "HTML",
        reply_markup: briefKeyboard(locale, webAppUrl, active, await briefCities()),
      });
    } catch (error) {
      console.error("[bot] intent capsule consent failed:", error);
      await ctx.answerCallbackQuery({ text: COPY[locale].unavailable, show_alert: true });
    }
  });

  bot.callbackQuery(/^brief:city:([a-z0-9-]+)$/, async (ctx) => {
    const locale = localeOf(ctx);
    try {
      const slug = String(ctx.match?.[1] ?? "");
      const city = CITIES.find((item) => item.slug === slug);
      if (!city) throw new Error("INVALID_CITY");
      const current = await currentOrCreate(ctx);
      if (
        projectIntentCapsule(current, "owner").fields.some((field) => field.value.kind === "city")
      ) {
        await ctx.answerCallbackQuery({ text: COPY[locale].duplicate });
        return;
      }
      const next = upsertIntentField(current, {
        expectedRevision: current.revision,
        value: { kind: "city", citySlug: city.slug },
        source: "user",
        visibility: "shared",
        confidence: 1,
      });
      await appendPersistedIntentCapsuleRevision({
        id: current.id,
        ownerKey: ownerKey(ctx),
        expectedRevision: current.revision,
        next,
        operationKey: `bot-city-${city.slug}`,
      });
      await ctx.answerCallbackQuery({ text: COPY[locale].saved });
      await ctx.editMessageText(briefText(locale, next), {
        parse_mode: "HTML",
        reply_markup: briefKeyboard(locale, webAppUrl, next, await briefCities()),
      });
    } catch (error) {
      console.error("[bot] intent capsule city failed:", error);
      await ctx.answerCallbackQuery({ text: COPY[locale].unavailable, show_alert: true });
    }
  });

  bot.callbackQuery(/^brief:lang:(\d+)$/, async (ctx) => {
    const locale = localeOf(ctx);
    try {
      const index = Number(ctx.match?.[1]);
      const language = LANGUAGES[index];
      if (!language) throw new Error("INVALID_LANGUAGE");
      const current = await currentOrCreate(ctx);
      if (
        projectIntentCapsule(current, "owner").fields.some(
          (field) => field.value.kind === "language",
        )
      ) {
        await ctx.answerCallbackQuery({ text: COPY[locale].duplicate });
        return;
      }
      const next = upsertIntentField(current, {
        expectedRevision: current.revision,
        value: { kind: "language", language },
        source: "user",
        visibility: "shared",
        confidence: 1,
      });
      await appendPersistedIntentCapsuleRevision({
        id: current.id,
        ownerKey: ownerKey(ctx),
        expectedRevision: current.revision,
        next,
        operationKey: `bot-language-${index}`,
      });
      await ctx.answerCallbackQuery({ text: COPY[locale].saved });
      await ctx.editMessageText(briefText(locale, next), {
        parse_mode: "HTML",
        reply_markup: briefKeyboard(locale, webAppUrl, next, await briefCities()),
      });
    } catch (error) {
      console.error("[bot] intent capsule language failed:", error);
      await ctx.answerCallbackQuery({ text: COPY[locale].unavailable, show_alert: true });
    }
  });

  bot.callbackQuery("brief:off", async (ctx) => {
    const locale = localeOf(ctx);
    try {
      await withdrawIntentCapsuleConsent({ ownerKey: ownerKey(ctx) });
      await ctx.answerCallbackQuery({ text: COPY[locale].disabled });
      await ctx.editMessageText(COPY[locale].disabled);
    } catch (error) {
      console.error("[bot] intent capsule withdrawal failed:", error);
      await ctx.answerCallbackQuery({ text: COPY[locale].unavailable, show_alert: true });
    }
  });
}
