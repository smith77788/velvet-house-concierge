import type { Api } from "grammy";
import { BRAND } from "@/lib/site";

// The bot's own profile texts: the "What can this bot do?" screen a newcomer
// sees in an empty chat before pressing Start, and the short line in the bot's
// profile, in search and when the bot is shared. Without them the first screen
// is blank, which looks abandoned and loses people before they start.
// Written only where the field is empty, so text the owner set in @BotFather
// is never overwritten. The one exception is our own older text that still
// offered /forget: self-service erase is gone, so that text is replaced.

export const DESCRIPTION_MAX = 512;
export const SHORT_MAX = 120;

export type ProfileTexts = { description: string; short: string };

export function profileTexts(lang: "ru" | "en"): ProfileTexts {
  if (lang === "ru") {
    return {
      description: [
        `${BRAND.name}: ${BRAND.taglineRu}`,
        "",
        "✦ Каталог анкет с фото в разных городах",
        "✦ Менеджер отвечает лично, прямо здесь в Telegram",
        "✦ Конфиденциально: ваши данные видят только менеджеры и никому не передаются",
        "",
        "Только 18+. Модели работают по собственному согласию.",
        "Нажмите «Запустить», чтобы открыть каталог.",
      ].join("\n"),
      short: `${BRAND.name}: частный клуб сопровождения. Каталог анкет, менеджер в Telegram, конфиденциально. 18+`,
    };
  }
  return {
    description: [
      `${BRAND.name}: ${BRAND.taglineEn}`,
      "",
      "✦ A catalogue of profiles with photos in several cities",
      "✦ A manager replies personally, right here in Telegram",
      "✦ Confidential: only our managers see your data, and it is never shared",
      "",
      "Adults only (18+). Models work of their own free consent.",
      "Press Start to open the catalogue.",
    ].join("\n"),
    short: `${BRAND.name}: a private companionship club. Profiles, a personal manager, confidential. 18+`,
  };
}

/** Our own earlier texts that promised erasing data with /forget. */
export function isStaleProfileText(text: string): boolean {
  return /\/forget\b/i.test(text);
}

/** Fill the bot's description and short description where they are empty. */
export async function ensureBotProfileTexts(api: Api): Promise<void> {
  // Default (no language) gets English; Russian speakers get their own.
  const targets = [
    { lang: "en" as const, code: undefined },
    { lang: "ru" as const, code: "ru" as const },
  ];
  for (const t of targets) {
    const texts = profileTexts(t.lang);
    const opt = t.code ? { language_code: t.code } : {};
    try {
      const cur = await api.getMyDescription(opt);
      if (!cur.description.trim() || isStaleProfileText(cur.description)) {
        await api.setMyDescription(texts.description.slice(0, DESCRIPTION_MAX), opt);
        console.log(`[bot] description set (${t.code ?? "default"})`);
      }
      const curShort = await api.getMyShortDescription(opt);
      if (!curShort.short_description.trim() || isStaleProfileText(curShort.short_description)) {
        await api.setMyShortDescription(texts.short.slice(0, SHORT_MAX), opt);
        console.log(`[bot] short description set (${t.code ?? "default"})`);
      }
    } catch (e) {
      console.warn("[bot] profile texts not set:", (e as Error).message);
    }
  }
}
