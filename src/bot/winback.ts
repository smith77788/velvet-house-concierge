import { InlineKeyboard, type Api } from "grammy";
import { dbAvailable } from "@/server/db";
import { escapeHtml as esc, guestLocale } from "@/server/inquiry";
import { cityName } from "@/lib/cities";
import { guestHoursNow } from "@/server/reminders";
import { takeDueWinbacks, type DueWinback } from "@/server/winback";
import { ALERTS_ON } from "./profile-alerts";

// Bot side of the one-time win-back (see src/server/winback.ts). "🔔" turns
// on /news; "Не присылать" reuses the welcome series' opt-out.

const T = {
  ru: {
    head: (n: number, city: string) =>
      `<b>С вашего последнего визита ${city ? `в городе ${city} ` : ""}появилось новых анкет: ${n}</b>`,
    tail: "Узнать стоимость бесплатно, менеджер ответит здесь, конфиденциально.",
    all: "Весь каталог",
    news: "🔔 Сообщать о новых анкетах",
    stop: "Не присылать такие сообщения",
  },
  en: {
    head: (n: number, city: string) =>
      `<b>${n} new profiles${city ? ` in ${city}` : ""} since your last visit</b>`,
    tail: "Asking for rates is free; a manager replies here, confidentially.",
    all: "Full catalogue",
    news: "🔔 Tell me about new profiles",
    stop: "Don't send these messages",
  },
  ar: {
    head: (n: number, city: string) =>
      `<b>${n} ملفات جديدة${city ? ` في ${city}` : ""} منذ زيارتك الأخيرة</b>`,
    tail: "الاستفسار عن السعر مجاني، ويرد المدير هنا بسرية.",
    all: "الكتالوج كاملًا",
    news: "🔔 أبلغني بالملفات الجديدة",
    stop: "لا ترسل هذه الرسائل",
  },
};

export function winbackMessage(
  d: DueWinback,
  webAppUrl: string,
): { text: string; kb: InlineKeyboard } | null {
  const app = webAppUrl.startsWith("https://") ? webAppUrl : "";
  if (!app || !d.profiles.length) return null;
  const lang = guestLocale(d.locale);
  const t = T[lang];
  const kb = new InlineKeyboard();
  for (const p of d.profiles) kb.webApp(`✦ ${p.name}`, `${app}/profiles/${p.id}`).row();
  kb.webApp(t.all, `${app}/profiles`).row();
  kb.text(t.news, ALERTS_ON).row();
  kb.text(t.stop, "welcome:stop");
  const city = d.city ? esc(cityName(d.city, lang)) : "";
  return {
    text: [
      t.head(d.newCount, city),
      "",
      ...d.profiles.map(
        (p) => `✦ <b>${esc(p.name)}</b>, ${p.age} · ${esc(cityName(p.city_slug, lang))}`,
      ),
      "",
      t.tail,
    ].join("\n"),
    kb,
  };
}

let timer: ReturnType<typeof setInterval> | null = null;

/** Every 15 minutes in the guests' daytime, a small batch, so the base is reached gradually. */
export function startWinback(api: Api, webAppUrl: string): void {
  if (timer || !dbAvailable()) return;
  const sweep = async () => {
    if (!guestHoursNow()) return;
    try {
      for (const d of await takeDueWinbacks()) {
        const msg = winbackMessage(d, webAppUrl);
        if (!msg) continue;
        await api
          .sendMessage(d.userId, msg.text, {
            parse_mode: "HTML",
            link_preview_options: { is_disabled: true },
            reply_markup: msg.kb,
          })
          .catch((e) => console.warn("[winback] not delivered:", (e as Error).message));
      }
    } catch (e) {
      console.error("[winback] sweep failed:", e);
    }
  };
  setTimeout(sweep, 180_000).unref?.();
  timer = setInterval(sweep, 15 * 60_000);
  timer.unref?.();
}
