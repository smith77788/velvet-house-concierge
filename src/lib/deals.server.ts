import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requirePerm } from "@/server/telegram-auth";
import { actorName } from "@/server/crm";
import { listAdmins } from "@/server/crm-plus";
import {
  CURRENCIES,
  STAGES,
  dealBoard,
  dealOf,
  updateDeal,
  type BoardCard,
  type Deal,
  type DealHistory,
} from "@/server/deals";

// Admin side of the deal funnel (src/server/deals.ts).

const auth = z.object({ initData: z.string().max(8192).default("") });

export const adminDealBoard = createServerFn({ method: "POST" })
  .validator((d: unknown) => auth.parse(d))
  .handler(async ({ data }): Promise<{ cards: BoardCard[]; managers: Record<number, string> }> => {
    requirePerm(data.initData, "leads");
    const managers: Record<number, string> = {};
    for (const a of await listAdmins().catch(() => [])) managers[a.id] = a.name;
    return { cards: await dealBoard(), managers };
  });

export const adminDeal = createServerFn({ method: "POST" })
  .validator((d: unknown) => auth.extend({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data }): Promise<{ deal: Deal | null; history: DealHistory[] }> => {
    requirePerm(data.initData, "leads");
    return dealOf(data.id);
  });

export const adminUpdateDeal = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    auth
      .extend({
        id: z.string().uuid(),
        stage: z.enum(STAGES).optional(),
        amount: z.number().min(0).max(1e10).nullable().optional(),
        currency: z.enum(CURRENCIES).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const admin = requirePerm(data.initData, "leads");
    await updateDeal(
      data.id,
      { stage: data.stage, amount: data.amount, currency: data.currency },
      actorName(admin),
    );
    return { ok: true as const };
  });
