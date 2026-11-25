import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getSettings, setSettingWithAudit } from "@/server/db";
import { actorName } from "@/server/crm";
import { isOwnerId, requirePerm } from "@/server/telegram-auth";
import { AI_STAFF_KEYS } from "@/server/ai-staff/settings";
import { autopostTimesError } from "./autopost-cadence";

// «ИИ-сотрудник» in the Mini App admin: every setting the bot screen has, the
// models' state, today's work and a one-tap test that writes a real post.
// Payment details (text, QR, purpose) are the owner's alone, as in the bot.

const initData = z.string().max(20_000);
const KEYS = Object.values(AI_STAFF_KEYS) as string[];
const OWNER_KEYS = new Set<string>([
  AI_STAFF_KEYS.payDetails,
  AI_STAFF_KEYS.payQr,
  AI_STAFF_KEYS.payQrText,
  AI_STAFF_KEYS.payPurpose,
  AI_STAFF_KEYS.depositPercent,
]);

export type AdminAiStaff = {
  owner: boolean;
  values: Record<string, string>;
  qrLoaded: boolean;
  providers: { id: string; label: string; paid: boolean; ready: boolean; pausedMs: number }[];
  today: { total: number; ok: number; failed: number };
  recent: {
    at: string;
    task: string;
    provider: string;
    model: string;
    ok: boolean;
    ms: number;
    error: string | null;
  }[];
};

export const adminAiStaff = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ initData }).parse(d))
  .handler(async ({ data }): Promise<AdminAiStaff> => {
    const user = requirePerm(data.initData, "settings");
    const owner = isOwnerId(user.id);
    const [{ providerStatus }, journal, raw] = await Promise.all([
      import("@/server/ai-staff/providers"),
      import("@/server/ai-staff/journal"),
      getSettings(),
    ]);
    const [providers, today, recent] = await Promise.all([
      providerStatus(),
      journal.aiDayStats(),
      journal.recentAiActions(15),
    ]);
    const values = Object.fromEntries(
      KEYS.filter((k) => k !== AI_STAFF_KEYS.payQr && (owner || !OWNER_KEYS.has(k))).map((k) => [
        k,
        raw[k] ?? "",
      ]),
    );
    return {
      owner,
      values,
      qrLoaded: !!raw[AI_STAFF_KEYS.payQr],
      providers,
      today: { total: today.total, ok: today.ok, failed: today.failed },
      recent,
    };
  });

export const adminAiStaffSave = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        initData,
        values: z.record(z.string().max(80), z.string().max(4000)),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const user = requirePerm(data.initData, "settings");
    const owner = isOwnerId(user.id);
    const current = await getSettings();
    const timesError = autopostTimesError(data.values[AI_STAFF_KEYS.postTimes]);
    if (timesError) throw new Error(timesError);
    let changed = 0;
    for (const [k, v] of Object.entries(data.values)) {
      if (!KEYS.includes(k) || k === AI_STAFF_KEYS.payQr) continue;
      if ((current[k] ?? "") === v) continue;
      if (OWNER_KEYS.has(k) && !owner)
        throw new Error("Реквизиты оплаты может менять только владелец");
      await setSettingWithAudit(k, v.trim(), actorName(user), "ИИ-сотрудник (Mini App)");
      changed++;
    }
    // Clearing the details text clears the QR too, as in the bot.
    if (owner && data.values[AI_STAFF_KEYS.payDetails] === "" && data.values.clearQr === "1") {
      await setSettingWithAudit(
        AI_STAFF_KEYS.payQr,
        "",
        actorName(user),
        "ИИ-сотрудник (Mini App)",
      );
      await setSettingWithAudit(
        AI_STAFF_KEYS.payQrText,
        "",
        actorName(user),
        "ИИ-сотрудник (Mini App)",
      );
    }
    return { changed };
  });

/** Write a real post now: shows the owner the quality and whether the models answer. */
export const adminAiStaffTest = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ initData, rubric: z.string().max(20).optional() }).parse(d))
  .handler(async ({ data }) => {
    requirePerm(data.initData, "settings");
    const { generateAiPost, AUTOPILOT_RUBRICS } = await import("@/server/ai-staff/content");
    const rubric =
      data.rubric ?? AUTOPILOT_RUBRICS[Math.floor(Math.random() * AUTOPILOT_RUBRICS.length)];
    const res = await generateAiPost({ rubricId: rubric });
    return res.ok
      ? {
          ok: true as const,
          caption: res.post.caption,
          provider: res.provider,
          model: res.model,
          rubric: res.rubric,
        }
      : { ok: false as const, message: res.message };
  });
