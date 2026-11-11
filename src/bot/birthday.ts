import { InlineKeyboard, type Api } from "grammy";
import { dbAvailable } from "@/server/db";
import { escapeHtml as esc, guestLocale } from "@/server/inquiry";
import { todayKey } from "@/lib/calendar";
import { guestHoursNow } from "@/server/reminders";
import { sendToGuest } from "@/server/guest-message";
import { withDistributedJobLock } from "@/server/distributed-job-lock";
import { addBirthdayTask, takeDueBirthdays, type DueBirthday } from "@/server/birthday";

// Bot side of the birthday greeting (see src/server/birthday.ts).

const T = {
  ru: {
    hi: (name: string) => (name ? `${name}, с днём рождения! 🎂` : "С днём рождения! 🎂"),
    body: "Желаем вам яркого года, приятных встреч и вечеров, которые хочется вспоминать.",
    tail: "Если захотите отметить, напишите сюда: менеджер поможет всё устроить, конфиденциально.",
    open: "✦ Открыть каталог",
  },
  en: {
    hi: (name: string) => (name ? `Happy birthday, ${name}! 🎂` : "Happy birthday! 🎂"),
    body: "Wishing you a bright year, pleasant company and evenings worth remembering.",
    tail: "If you'd like to celebrate, write here: a manager will arrange everything, confidentially.",
    open: "✦ Open the catalogue",
  },
  ar: {
    hi: (name: string) => (name ? `عيد ميلاد سعيد يا ${name}! 🎂` : "عيد ميلاد سعيد! 🎂"),
    body: "نتمنى لك عامًا مشرقًا ولقاءات ممتعة وأمسيات لا تُنسى.",
    tail: "إذا رغبت في الاحتفال، اكتب هنا: سيرتب المدير كل شيء بسرية.",
    open: "✦ افتح الكتالوج",
  },
} as const;

export function birthdayMessage(
  d: Pick<DueBirthday, "name" | "locale">,
  webAppUrl: string,
): { text: string; kb?: InlineKeyboard } {
  const t = T[guestLocale(d.locale)];
  const text = [`<b>${t.hi(esc(d.name))}</b>`, "", t.body, "", t.tail].join("\n");
  const app = webAppUrl.startsWith("https://") ? webAppUrl : "";
  return app ? { text, kb: new InlineKeyboard().webApp(t.open, `${app}/profiles`) } : { text };
}

let timer: ReturnType<typeof setInterval> | null = null;

/** Every 15 minutes in the guests' daytime: today's birthdays, a small batch at a time. */
export function startBirthdays(api: Api, webAppUrl: string): void {
  if (timer || !dbAvailable()) return;
  const sweep = () =>
    void withDistributedJobLock("job:birthdays", async () => {
      if (!guestHoursNow()) return;
      for (const d of await takeDueBirthdays(todayKey())) {
        const msg = birthdayMessage(d, webAppUrl);
        try {
          await sendToGuest(api, d.userId, msg.text, {
            parse_mode: "HTML",
            link_preview_options: { is_disabled: true },
            ...(msg.kb ? { reply_markup: msg.kb } : {}),
          });
        } catch (e) {
          console.warn("[birthday] not delivered:", (e as Error).message);
          continue;
        }
        await addBirthdayTask(d).catch((e) => console.error("[birthday] task:", e));
      }
    }).catch((e) => console.error("[birthday] sweep failed:", e));
  setTimeout(sweep, 200_000).unref?.();
  timer = setInterval(sweep, 15 * 60_000);
  timer.unref?.();
}
