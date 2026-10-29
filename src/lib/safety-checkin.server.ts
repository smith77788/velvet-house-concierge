import { createServerFn } from "@tanstack/react-start";
import { getCookie } from "@tanstack/react-start/server";
import { z } from "zod";
import { dbAvailable } from "@/server/db";
import { readSession, SESSION_COOKIE } from "@/server/client-session";
import { verifyInitData, type TgUser } from "@/server/telegram-auth";
import { allowSubmissionDistributed, notifyAdminsQueued } from "@/server/inquiry";
import { escapeHtml } from "@/server/html";
import {
  confirmSafetyCheckin,
  expireSafetyCheckin,
  getMySafetyCheckin,
  requestSafetyCheckinHelp,
  startSafetyCheckin,
  type SafetyCheckinMutationResult,
} from "@/server/safety-checkin";

const initData = z.string().max(16_384).default("");
const idempotencyKey = z.string().min(8).max(128);
const sessionId = z.string().guid();
const actionInput = z.object({ initData, sessionId, idempotencyKey });
function currentUser(raw: string): TgUser | null {
  return raw ? verifyInitData(raw) : readSession(getCookie(SESSION_COOKIE));
}
function unavailable() {
  return { ok: false as const, reason: "unavailable" as const };
}
function unauthorized() {
  return { ok: false as const, reason: "unauthorized" as const };
}
type Failure =
  | ReturnType<typeof unavailable>
  | ReturnType<typeof unauthorized>
  | { ok: false; reason: "invalid_input" };
function errorResult(error: unknown): Failure {
  const code = error instanceof Error ? error.message : "unknown";
  if (code === "DATABASE_UNAVAILABLE") return unavailable();
  if (["INVALID_IDEMPOTENCY_KEY", "INVALID_SESSION_ID", "INVALID_TTL"].includes(code))
    return { ok: false as const, reason: "invalid_input" as const };
  console.error("[safety-checkin] operation failed:", code);
  return unavailable();
}
async function withUser<T>(
  raw: string,
  operation: (user: TgUser) => Promise<T>,
): Promise<T | Failure> {
  if (!dbAvailable()) return unavailable();
  const user = currentUser(raw);
  if (!user) return unauthorized();
  try {
    return await operation(user);
  } catch (error) {
    return errorResult(error);
  }
}
export const safetyCheckinStart = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z.object({ initData, idempotencyKey, ttlSeconds: z.number().int().optional() }).parse(d),
  )
  .handler(async ({ data }) =>
    withUser(data.initData, (user) =>
      startSafetyCheckin({
        userId: user.id,
        idempotencyKey: data.idempotencyKey,
        ttlSeconds: data.ttlSeconds,
      }),
    ),
  );
export const safetyCheckinConfirmSafe = createServerFn({ method: "POST" })
  .validator((d: unknown) => actionInput.parse(d))
  .handler(async ({ data }) =>
    withUser(data.initData, (user) =>
      confirmSafetyCheckin({
        userId: user.id,
        sessionId: data.sessionId,
        idempotencyKey: data.idempotencyKey,
      }),
    ),
  );
export const safetyCheckinRequestHelp = createServerFn({ method: "POST" })
  .validator((d: unknown) => actionInput.parse(d))
  .handler(async ({ data }) =>
    withUser(data.initData, async (user) => {
      const result = await requestSafetyCheckinHelp({
        userId: user.id,
        sessionId: data.sessionId,
        idempotencyKey: data.idempotencyKey,
      });
      // Start, ask for help, start again: a loop must not page every manager
      // without end. Five alerts in ten minutes is far past any real need.
      if (
        result.ok &&
        !result.replayed &&
        (await allowSubmissionDistributed(`safety:${user.id}`))
      ) {
        // Who asked: without it a manager has nobody to contact.
        const who = user.username
          ? `@${escapeHtml(user.username)}`
          : `<a href="tg://user?id=${user.id}">${escapeHtml(user.first_name || "гость")}</a>`;
        const notification = `🛡️ <b>Safety check-in</b>\nСигнал связи: <code>${result.session.id.slice(0, 8)}</code>\nГость: ${who} (<code>${user.id}</code>)\nГость запросил контакт консьержа. Геолокация и текст сообщения не передавались.`;
        void notifyAdminsQueued(notification).catch((error) =>
          console.error("[safety-checkin] operator notification failed:", error),
        );
      }
      return result;
    }),
  );
export const safetyCheckinExpire = createServerFn({ method: "POST" })
  .validator((d: unknown) => actionInput.parse(d))
  .handler(async ({ data }) =>
    withUser(data.initData, (user) =>
      expireSafetyCheckin({
        userId: user.id,
        sessionId: data.sessionId,
        idempotencyKey: data.idempotencyKey,
      }),
    ),
  );
export const safetyCheckinGet = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ initData }).parse(d))
  .handler(async ({ data }) =>
    withUser(data.initData, async (user) => ({
      ok: true as const,
      session: await getMySafetyCheckin(user.id),
    })),
  );
export type SafetyCheckinServerResult = SafetyCheckinMutationResult;
