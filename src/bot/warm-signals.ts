import type { Api } from "grammy";
import { escapeHtml as esc } from "@/server/inquiry";
import { adminIdsWith } from "@/server/telegram-auth";
import { takeWarmSignals, type WarmSignal } from "@/server/warm-signals";
import { advanceDeals } from "@/server/deals";
import { applySmartTags } from "@/server/smart-contacts";
import { prunePresence, takeReturnSignals, type ReturnSignal } from "@/server/app-presence";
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

function times(n: number): string {
  const last = n % 10;
  const teen = n % 100 >= 11 && n % 100 <= 14;
  return `${n} ${!teen && last >= 2 && last <= 4 ? "раза" : "раз"}`;
}

/** A guest who was here before opened the app again. */
export function returnSignalText(r: ReturnSignal): string {
  const who = esc(r.name || "клиент") + (r.username ? ` @${esc(r.username)}` : "");
  const now = r.live
    ? `🟢 Сейчас в приложении: ${r.profileName ? `анкета <b>${esc(r.profileName)}</b>` : esc(r.screenLabel)}`
    : "Уже закрыл приложение";
  const repeat = r.repeatViews
    .slice(0, 3)
    .map((v) => `${esc(v.name)} (уже ${times(v.times)} до этого)`);
  const fresh = r.views.filter((v) => !r.repeatViews.some((x) => x.name === v)).slice(0, 5);
  return [
    `🔁 <b>Клиент снова в приложении</b> · ${who}`,
    now,
    repeat.length ? `Возвращается к анкетам: ${repeat.join(", ")}` : null,
    fresh.length ? `Смотрит впервые: ${fresh.map(esc).join(", ")}` : null,
    r.booking ? "📝 Открывал форму заявки" : null,
    `Заходов за 7 дней: ${r.visits7d}${r.hoursSincePrev !== null ? ` · прошлый ${since(r.hoursSincePrev)} назад` : ""}`,
    r.leads ? `Заявок у клиента: ${r.leads}` : "Заявок пока нет",
    "",
    "<i>Человек вернулся и выбирает: самое время написать.</i>",
  ]
    .filter((x): x is string => x !== null)
    .join("\n");
}

export function warmSignalKeyboard(
  w: Pick<WarmSignal, "clientId" | "tgUserId">,
  webAppUrl: string,
) {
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
  // Returning guests: checked every minute, so the alert lands while they look.
  const returns = async () => {
    try {
      for (const r of await takeReturnSignals()) {
        const to = r.managerId ? [r.managerId] : adminIdsWith("leads");
        for (const id of to)
          await api
            .sendMessage(id, returnSignalText(r), {
              parse_mode: "HTML",
              reply_markup: warmSignalKeyboard(r, webAppUrl),
            })
            .catch((e) => console.warn("[return] alert failed:", (e as Error).message));
      }
    } catch (e) {
      console.error("[return] sweep failed:", e);
    }
  };
  let pruned = 0;
  const prune = async () => {
    if (Date.now() - pruned < 6 * 3_600_000) return;
    pruned = Date.now();
    await prunePresence().catch((e) => console.error("[presence] prune failed:", e));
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
  // Deal funnel: move deals forward from what happened in the CRM.
  const deals = async () => {
    try {
      await advanceDeals();
    } catch (e) {
      console.error("[deals] sweep failed:", e);
    }
    try {
      await applySmartTags();
    } catch (e) {
      console.error("[smart-tags] sweep failed:", e);
    }
  };
  setTimeout(deals, 90_000).unref?.();
  timer = setInterval(() => {
    void sweep();
    void digest();
    void deals();
  }, 5 * 60_000);
  timer.unref?.();
  const fast = setInterval(() => {
    void returns();
    void prune();
  }, 60_000);
  fast.unref?.();
}
