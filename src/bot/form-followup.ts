import { InlineKeyboard, type Api } from "grammy";
import { autoMessageEnabled } from "@/server/auto-messages";
import { dbAvailable } from "@/server/db";
import { escapeHtml as esc, guestLocale } from "@/server/inquiry";
import { guestHoursNow } from "@/server/reminders";
import { takeDueFollowups, type DueFollowup } from "@/server/form-followup";

// Bot side of the unfinished-request follow-up (see src/server/form-followup.ts).
// "Не присылать" reuses the welcome series' opt-out (welcome:stop).

const FOLLOWUP_TEXT = {
  ru: {
    continue: "Продолжить заявку",
    stop: "Не присылать такие сообщения",
    started: (name: string) => `Вы начали заявку на <b>${name}</b>, но не отправили её.`,
    startedAny: "Вы начали заявку, но не отправили её.",
    free: "Запрос стоимости бесплатный и ни к чему не обязывает. Если есть вопросы, просто напишите их сюда: менеджер ответит лично и конфиденциально.",
  },
  en: {
    continue: "Continue the request",
    stop: "Don't send these messages",
    started: (name: string) => `You started a request for <b>${name}</b> but didn't send it.`,
    startedAny: "You started a request but didn't send it.",
    free: "Asking for rates is free and commits you to nothing. Any questions? Just write them here: a manager replies personally and confidentially.",
  },
  ar: {
    continue: "متابعة الطلب",
    stop: "لا ترسلوا مثل هذه الرسائل",
    started: (name: string) => `بدأت طلبًا لـ <b>${name}</b> لكنك لم ترسله.`,
    startedAny: "بدأت طلبًا لكنك لم ترسله.",
    free: "الاستفسار عن الأسعار مجاني ولا يُلزمك بشيء. لديك أسئلة؟ اكتبها هنا فقط: يرد المدير شخصيًا وبسرية تامة.",
  },
};

export function followupMessage(
  d: DueFollowup,
  webAppUrl: string,
): { text: string; kb: InlineKeyboard } | null {
  const app = webAppUrl.startsWith("https://") ? webAppUrl : "";
  if (!app) return null;
  const lang = guestLocale(d.locale);
  const name = d.profileName ? esc(d.profileName) : null;
  const t = FOLLOWUP_TEXT[lang];
  const kb = new InlineKeyboard()
    .webApp(t.continue, d.profileId ? `${app}/book/${d.profileId}` : `${app}/contact`)
    .row()
    .text(t.stop, "welcome:stop");
  const text = [name ? t.started(name) : t.startedAny, "", t.free];
  return { text: text.join("\n"), kb };
}

let timer: ReturnType<typeof setInterval> | null = null;

export function startFormFollowups(api: Api, webAppUrl: string): void {
  if (timer || !dbAvailable()) return;
  const sweep = async () => {
    if (!guestHoursNow()) return;
    if (!(await autoMessageEnabled("form_followup"))) return;
    try {
      for (const d of await takeDueFollowups()) {
        const msg = followupMessage(d, webAppUrl);
        if (!msg) continue;
        await api
          .sendMessage(d.userId, msg.text, {
            parse_mode: "HTML",
            link_preview_options: { is_disabled: true },
            reply_markup: msg.kb,
          })
          .catch((e) => console.warn("[followup] not delivered:", (e as Error).message));
      }
    } catch (e) {
      console.error("[followup] sweep failed:", e);
    }
  };
  setTimeout(sweep, 150_000).unref?.();
  timer = setInterval(sweep, 15 * 60_000);
  timer.unref?.();
}
