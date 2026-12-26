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
    ask: "Если заявка актуальна, напишите менеджеру, какие детали уточнить. Дата требует отдельного подтверждения менеджером. Если передумали, скажите — мы закроем заявку.",
  },
  en: {
    head: "✦ Your request is still open.",
    about: (what: string) => `Request: <b>${what}</b>`,
    ask: "If your request is still relevant, tell the manager which details to clarify. The manager must confirm the date separately. Changed your mind? Tell us and we'll close the request.",
  },
  ar: {
    head: "✦ طلبك ما زال مفتوحًا.",
    about: (what: string) => `الطلب: <b>${what}</b>`,
    ask: "إذا كان طلبك لا يزال قائمًا، اكتب للمدير التفاصيل التي تريد توضيحها. يجب أن يؤكد المدير الموعد بشكل منفصل. غيّرت رأيك؟ أخبرنا وسنغلق الطلب.",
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
