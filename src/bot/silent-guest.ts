import type { InlineKeyboard } from "grammy";
import { escapeHtml as esc, guestLocale } from "@/server/inquiry";
import { cityName } from "@/lib/cities";
import { choiceKeyboard } from "./client-choices";
import type { SilentGuest } from "@/server/silent-guest";

// Bot side of the quiet-after-a-quote follow-up (see src/server/silent-guest.ts).

type Lang = "ru" | "en" | "ar";

const T = {
  ru: {
    head: "✦ Ваша заявка всё ещё открыта.",
    about: (what: string) => `Запрос: <b>${what}</b>`,
    ask: "Скажите одним нажатием, в силе ли договорённость: менеджер закрепит дату или подберёт другой вариант. Если передумали, тоже скажите — мы просто закроем заявку.",
  },
  en: {
    head: "✦ Your request is still open.",
    about: (what: string) => `Request: <b>${what}</b>`,
    ask: "One tap tells us where you stand: the manager will hold the date or suggest another option. Changed your mind? Say so and we'll simply close the request.",
  },
  ar: {
    head: "✦ طلبك ما زال مفتوحًا.",
    about: (what: string) => `الطلب: <b>${what}</b>`,
    ask: "بضغطة واحدة أخبرنا بموقفك: سيثبّت المدير الموعد أو يقترح خيارًا آخر. غيّرت رأيك؟ أخبرنا وسنغلق الطلب ببساطة.",
  },
} satisfies Record<Lang, unknown>;

/** What the follow-up says and the one-tap answers under it. */
export function silentNudge(g: SilentGuest): { text: string; keyboard: InlineKeyboard } {
  const lang = guestLocale(g.locale);
  const t = T[lang];
  const about = [g.profileName?.trim(), g.city?.trim() && cityName(g.city.trim(), lang)]
    .filter(Boolean)
    .join(" · ");
  return {
    text: [t.head, about ? t.about(esc(about)) : null, "", t.ask]
      .filter((x) => x !== null)
      .join("\n"),
    keyboard: choiceKeyboard(lang, g.clientId),
  };
}
