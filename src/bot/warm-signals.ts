import type { Api } from "grammy";
import { escapeHtml as esc } from "@/server/inquiry";
import { adminIdsWith } from "@/server/telegram-auth";
import { takeWarmSignals, type WarmSignal } from "@/server/warm-signals";
import {
  CARDS_SHOWN,
  DIGEST_HOUR,
  getNewcomerDigest,
  newcomerDigestEnabled,
  newcomerDigestKeyboard,
  newcomerDigestText,
} from "@/server/newcomer-digest";
import { claimSetting, dbAvailable } from "@/server/db";
import { notifyAdminsQueued } from "@/server/inquiry";
import { newcomerCard } from "./new-user";
import { agencyHour } from "@/server/reminders";
import { todayKey } from "@/lib/calendar";

// Bot side of the interest signals (see src/server/warm-signals.ts).

function since(hours: number): string {
  if (hours < 1) return "меньше часа";
  if (hours < 24) return `${Math.floor(hours)} ч`;
  return `${Math.floor(hours / 24)} дн.`;
}

export function warmSignalText(w: WarmSignal): string {
  const who = esc(w.name || "клиент") + (w.username ? ` @${esc(w.username)}` : "");
  const shown = w.viewed.slice(0, 5).map(esc);
  return [
    `🔥 <b>Клиент проявил интерес</b> · ${who}`,
    shown.length
      ? `Смотрел анкеты: ${shown.join(", ")}${w.viewed.length > shown.length ? ` и ещё ${w.viewed.length - shown.length}` : ""}`
      : null,
    w.appOpens ? `Открывал приложение за сутки: ${w.appOpens}` : null,
    `В боте: ${since(w.hoursSinceStart)} · заявок пока нет`,
    "",
    "<i>Хороший момент написать: человек выбирает прямо сейчас.</i>",
  ]
    .filter((x): x is string => x !== null)
    .join("\n");
}

export function warmSignalKeyboard(w: WarmSignal, webAppUrl: string) {
  const first: (
    { text: string; callback_data: string } | { text: string; web_app: { url: string } }
  )[] = [];
  if (webAppUrl)
    first.push({
      text: "Карточка клиента",
      web_app: { url: `${webAppUrl}/admin?client=${w.clientId}` },
    });
  first.push({ text: "💬 Написать", callback_data: `inbox:show:${w.clientId}` });
  return {
    inline_keyboard: [
      first,
      [
        { text: "🤝 Предложить помощь", callback_data: `nu:help:${w.clientId}` },
        { text: "🙋 Беру себе", callback_data: `nu:take:${w.clientId}` },
      ],
      [
        { text: "💳 Предложить оплату", callback_data: `club:bill:${w.tgUserId}:all` },
        { text: "⏰ Напомнить завтра", callback_data: `nu:rem:${w.clientId}` },
      ],
    ],
  };
}

let timer: ReturnType<typeof setInterval> | null = null;

export function startWarmSignals(api: Api, webAppUrl: string): void {
  if (timer || !dbAvailable()) return;
  const sweep = async () => {
    try {
      for (const w of await takeWarmSignals()) {
        const to = w.managerId ? [w.managerId] : adminIdsWith("leads");
        for (const id of to)
          await api
            .sendMessage(id, warmSignalText(w), {
              parse_mode: "HTML",
              reply_markup: warmSignalKeyboard(w, webAppUrl),
            })
            .catch((e) => console.warn("[warm] alert failed:", (e as Error).message));
      }
    } catch (e) {
      console.error("[warm] sweep failed:", e);
    }
  };
  // The evening newcomer summary, once a day (claimed by date, survives restarts).
  const digest = async () => {
    try {
      if (agencyHour() !== DIGEST_HOUR || !(await newcomerDigestEnabled())) return;
      if (!(await claimSetting("newcomer_digest_day", todayKey()))) return;
      const d = await getNewcomerDigest();
      const text = d && newcomerDigestText(d);
      if (!d || !text) return;
      await notifyAdminsQueued(text, newcomerDigestKeyboard(d));
      // Each person under the summary with the same buttons as the new-user alert.
      for (const p of d.people.slice(0, CARDS_SHOWN)) {
        const card = await newcomerCard(p, webAppUrl);
        await notifyAdminsQueued(card.text, card.kb);
      }
    } catch (e) {
      console.error("[warm] newcomer summary failed:", e);
    }
  };
  setTimeout(sweep, 120_000).unref?.();
  timer = setInterval(() => {
    void sweep();
    void digest();
  }, 5 * 60_000);
  timer.unref?.();
}
