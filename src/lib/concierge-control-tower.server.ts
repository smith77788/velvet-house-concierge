import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { escapeHtml, notifyAdmins } from "@/server/inquiry";
import { resolveUser } from "@/server/telegram-auth";
import {
  buildConciergeControlTower,
  type ConciergeControlTowerResult,
} from "@/server/concierge-control-tower";
import type { SmartSearchLocale } from "@/server/smart-search";

const input = z.object({
  query: z.string().trim().max(500),
  locale: z.enum(["ru", "en", "ar"]).optional(),
  referenceDate: z.string().datetime().optional(),
});

export const conciergeControlTower = createServerFn({ method: "POST" })
  .validator((value: unknown) => input.parse(value))
  .handler(({ data }): ConciergeControlTowerResult =>
    buildConciergeControlTower(data.query, {
      locale: data.locale as SmartSearchLocale | undefined,
      referenceDate: data.referenceDate ? new Date(data.referenceDate) : undefined,
    }),
  );

const handoffInput = input.extend({
  initData: z.string().max(16_384).default(""),
  reason: z.enum(["insufficient_constraints", "ambiguous_terms", "scenario_needs_manager"]),
  filters: z.record(z.string(), z.unknown()).optional(),
});

const lastHandoff = new Map<number, number>();
const HANDOFF_COOLDOWN_MS = 30_000;

export type ConciergeHandoffResult =
  { ok: true } | { ok: false; reason: "unauthorized" | "rate_limited" | "unavailable" };

/** Explicit user action only: never notify managers on every keystroke. */
export const conciergeControlTowerHandoff = createServerFn({ method: "POST" })
  .validator((value: unknown) => handoffInput.parse(value))
  .handler(async ({ data }): Promise<ConciergeHandoffResult> => {
    const user = resolveUser(data.initData);
    if (!user) return { ok: false, reason: "unauthorized" };
    const now = Date.now();
    if (now - (lastHandoff.get(user.id) ?? 0) < HANDOFF_COOLDOWN_MS)
      return { ok: false, reason: "rate_limited" };
    const parsed = buildConciergeControlTower(data.query, {
      locale: data.locale as SmartSearchLocale | undefined,
      referenceDate: data.referenceDate ? new Date(data.referenceDate) : undefined,
    });
    lastHandoff.set(user.id, now);
    // One entry per guest who ever handed off: drop the expired ones now and then.
    if (lastHandoff.size > 5_000)
      for (const [id, at] of lastHandoff)
        if (now - at >= HANDOFF_COOLDOWN_MS) lastHandoff.delete(id);
    try {
      await notifyAdmins(
        [
          "🧭 <b>AI Concierge Control Tower · handoff</b>",
          `Гость: <code>${user.id}</code>`,
          `Язык: ${escapeHtml(parsed.locale)}`,
          `Причина: <code>${escapeHtml(data.reason)}</code>`,
          `Запрос: <code>${escapeHtml(parsed.query.slice(0, 500))}</code>`,
          `Фильтры: <code>${escapeHtml(JSON.stringify(parsed.filters))}</code>`,
        ].join("\n"),
      );
      return { ok: true };
    } catch (error) {
      lastHandoff.delete(user.id);
      console.error("[control-tower] handoff failed:", error);
      return { ok: false, reason: "unavailable" };
    }
  });
