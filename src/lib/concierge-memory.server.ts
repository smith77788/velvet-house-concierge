/** Client-safe server-function boundary for the concierge memory panel. */
import { getCookie } from "@tanstack/react-start/server";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { readSession, SESSION_COOKIE } from "@/server/client-session";
import { verifyInitData, type TgUser } from "@/server/telegram-auth";
import {
  addConciergeMemoryItem,
  deleteConciergeMemoryItem,
  getConciergeMemory,
  MEMORY_KINDS,
  optInConciergeMemory,
  withdrawConciergeMemory,
} from "@/server/concierge-memory";
import type { MemoryRetentionDays } from "@/server/concierge-memory";

export const MEMORY_RETENTION_DAYS = [7, 30, 90] as const;

export type {
  ConciergeMemoryItem,
  ConciergeMemorySnapshot,
  MemoryRetentionDays,
} from "@/server/concierge-memory";

function currentUser(initData: string): TgUser | null {
  return (initData ? verifyInitData(initData) : null) ?? readSession(getCookie(SESSION_COOKIE));
}

const auth = z.object({ initData: z.string().max(16_384).default("") });
const retentionInput = auth.extend({ retentionDays: z.number().int() });
const itemInput = auth.extend({ kind: z.enum([...MEMORY_KINDS]), value: z.unknown() });
const deleteInput = auth.extend({ itemId: z.string().uuid() });

function authRequired(): { ok: false; reason: "AUTH_REQUIRED" } {
  return { ok: false, reason: "AUTH_REQUIRED" };
}

export const conciergeMemoryGet = createServerFn({ method: "POST" })
  .validator((value: unknown) => auth.parse(value))
  .handler(async ({ data }) => {
    const user = currentUser(data.initData);
    return user
      ? { ok: true as const, snapshot: await getConciergeMemory(user.id) }
      : authRequired();
  });

export const conciergeMemoryOptIn = createServerFn({ method: "POST" })
  .validator((value: unknown) => retentionInput.parse(value))
  .handler(async ({ data }) => {
    const user = currentUser(data.initData);
    if (!user) return authRequired();
    if (!(MEMORY_RETENTION_DAYS as readonly number[]).includes(data.retentionDays))
      return { ok: false as const, reason: "INVALID_ITEM" as const };
    return optInConciergeMemory(user.id, data.retentionDays as MemoryRetentionDays);
  });

export const conciergeMemoryWithdraw = createServerFn({ method: "POST" })
  .validator((value: unknown) => auth.parse(value))
  .handler(async ({ data }) => {
    const user = currentUser(data.initData);
    return user ? withdrawConciergeMemory(user.id) : authRequired();
  });

export const conciergeMemoryDelete = createServerFn({ method: "POST" })
  .validator((value: unknown) => deleteInput.parse(value))
  .handler(async ({ data }) => {
    const user = currentUser(data.initData);
    return user ? deleteConciergeMemoryItem(user.id, data.itemId) : authRequired();
  });

export const conciergeMemoryAdd = createServerFn({ method: "POST" })
  .validator((value: unknown) => itemInput.parse(value))
  .handler(async ({ data }) => {
    const user = currentUser(data.initData);
    return user ? addConciergeMemoryItem(user.id, data.kind, data.value) : authRequired();
  });
