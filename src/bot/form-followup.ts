import { InlineKeyboard, type Api } from "grammy";
import { dbAvailable } from "@/server/db";
import { escapeHtml as esc } from "@/server/inquiry";
import { guestHoursNow } from "@/server/reminders";
import { takeDueFollowups, type DueFollowup } from "@/server/form-followup";

// Bot side of the unfinished-request follow-up (see src/server/form-followup.ts).
// "Не присылать" reuses the welcome series' opt-out (welcome:stop).

export function followupMessage(
  d: DueFollowup,
  webAppUrl: string,
): { text: string; kb: InlineKeyboard } | null {
  const app = webAppUrl.startsWith("https://") ? webAppUrl : "";
  if (!app) return null;
  const ru = !d.locale || d.locale.startsWith("ru");
  const name = d.profileName ? esc(d.profileName) : null;
  const kb = new InlineKeyboard()
    .webApp(
      ru ? "Продолжить заявку" : "Continue the request",
      d.profileId ? `${app}/book/${d.profileId}` : `${app}/contact`,
    )
    .row()
    .text(ru ? "Не присылать такие сообщения" : "Don't send these messages", "welcome:stop");
  const text = ru
    ? [
        name
          ? `Вы начали заявку на <b>${name}</b>, но не отправили её.`
          : "Вы начали заявку, но не отправили её.",
        "",
        "Запрос стоимости бесплатный и ни к чему не обязывает. Если есть вопросы, просто напишите их сюда: менеджер ответит лично и конфиденциально.",
      ]
    : [
        name
          ? `You started a request for <b>${name}</b> but didn't send it.`
          : "You started a request but didn't send it.",
        "",
        "Asking for rates is free and commits you to nothing. Any questions? Just write them here: a manager replies personally and confidentially.",
      ];
  return { text: text.join("\n"), kb };
}

let timer: ReturnType<typeof setInterval> | null = null;

export function startFormFollowups(api: Api, webAppUrl: string): void {
  if (timer || !dbAvailable()) return;
  const sweep = async () => {
    if (!guestHoursNow()) return;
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
