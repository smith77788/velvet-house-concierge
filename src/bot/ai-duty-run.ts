import type { Api } from "grammy";
import { claimSetting, dbAvailable } from "@/server/db";
import { clientBrief, isManagerAnswer, sendToClient } from "@/server/dialogs";
import { recentMessages } from "@/server/crm-plus";
import { withDistributedJobLock } from "@/server/distributed-job-lock";
import { escapeHtml as esc } from "@/server/inquiry";
import { noteJob } from "@/server/job-health";
import { adminIdsWith } from "@/server/telegram-auth";
import {
  bookingSummary,
  claimNudge,
  nudgeText,
  stalledConversations,
} from "@/server/ai-staff/reception";
import { dayReport, reportText } from "@/server/ai-staff/report";
import { inHours, readAiStaffSettings } from "@/server/ai-staff/settings";

// The AI employee on duty («🛎 Дежурный» on autopilot), every 10 minutes:
//  · one gentle follow-up to a guest who went quiet mid-booking (2 h) or has
//    not paid after getting the details (6 h), in the guests' active hours
//    (around the clock by default: they are active day and night);
//  · a nudge to the managers about a filed request nobody confirmed;
//  · the daily report to the owners (18:00 Moscow by default).

const TICK_MS = 10 * 60_000;
const MSK = 3 * 3600_000;

const mskHour = (now: Date) => new Date(now.getTime() + MSK).getUTCHours();
const mskDay = (now: Date) => new Date(now.getTime() + MSK).toISOString().slice(0, 10);

const mskMinutes = (now: Date) => {
  const d = new Date(now.getTime() + MSK);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};

export async function dutyPass(api: Api, now = new Date()): Promise<number> {
  const s = await readAiStaffSettings();
  if (!s.enabled || s.modes.duty !== "auto") return 0;
  let done = 0;

  const [rh, rm] = s.reportTime.split(":").map(Number);
  if (
    s.reportTime &&
    mskMinutes(now) >= rh * 60 + rm &&
    (await claimSetting("ai_staff_report_day", mskDay(now)))
  ) {
    const text = reportText(await dayReport(), s.name);
    for (const id of adminIdsWith("settings"))
      await api.sendMessage(id, text, { parse_mode: "HTML" }).catch(() => {});
    done++;
  }

  // Guests are written to first only in their active hours (all day by default).
  if (!inHours(mskHour(now), s.guestHours)) return done;
  for (const st of await stalledConversations()) {
    const msgs = await recentMessages(st.clientId, 6).catch(() => []);
    const last = msgs.at(-1);
    // The guest wrote last, or a manager is on it: not ours to chase.
    if (!last || last.direction === "in") continue;
    if (msgs.some((m) => isManagerAnswer({ ...m, direction: m.direction as "in" | "out" })))
      continue;
    if (!(await claimNudge(st.clientId))) continue;
    const brief = await clientBrief(st.clientId).catch(() => null);
    const who = esc(brief?.display_name || "гость");
    if (st.stage === "booked") {
      for (const id of adminIdsWith("leads"))
        await api
          .sendMessage(
            id,
            `⏰ Заявка <b>${who}</b> ждёт подтверждения больше 2 часов:\n<i>${esc(bookingSummary(st.booking))}</i>`,
            { parse_mode: "HTML" },
          )
          .catch(() => {});
      done++;
      continue;
    }
    const text = nudgeText(st, "ru", s.address);
    if (!text) continue;
    const r = await sendToClient(st.clientId, text, "бот");
    if (r.ok) done++;
  }
  return done;
}

let timer: ReturnType<typeof setInterval> | undefined;

export function startAiDuty(api: Api): void {
  if (timer || !dbAvailable()) return;
  const tick = () => {
    void withDistributedJobLock("job:ai-duty", async () => {
      let failure: unknown;
      await dutyPass(api).catch((e) => {
        failure = e;
        console.error("[ai-duty] pass failed:", e);
      });
      noteJob("ai-duty", failure);
    }).catch((e) => {
      noteJob("ai-duty", e);
      console.error("[ai-duty] pass failed:", e);
    });
  };
  timer = setInterval(tick, TICK_MS);
  timer.unref?.();
  setTimeout(tick, 90_000).unref?.();
}
