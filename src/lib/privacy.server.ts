import { createServerFn } from "@tanstack/react-start";
import { getCookie } from "@tanstack/react-start/server";
import { z } from "zod";
import { verifyInitData, type TgUser } from "@/server/telegram-auth";
import { readSession, SESSION_COOKIE } from "@/server/client-session";
import { dbAvailable } from "@/server/db";
import { CHAT_TTL_CHOICES, myDataSummary, setChatTtl, type ChatTtl } from "@/server/privacy";

// "What you keep about me" and disappearing conversations, for the guest's
// own profile page (see src/server/privacy.ts).

const auth = z.object({ initData: z.string().max(16_384).default("") });

function currentUser(initData: string): TgUser | null {
  return (initData ? verifyInitData(initData) : null) ?? readSession(getCookie(SESSION_COOKIE));
}

export const privacyGet = createServerFn({ method: "POST" })
  .validator((d: unknown) => auth.parse(d))
  .handler(async ({ data }) => {
    const u = currentUser(data.initData);
    if (!u || !dbAvailable()) return { ok: false as const };
    return { ok: true as const, summary: await myDataSummary(u.id) };
  });

export const privacySetTtl = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    auth
      .extend({
        days: z
          .number()
          .int()
          .refine((n) => (CHAT_TTL_CHOICES as readonly number[]).includes(n)),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const u = currentUser(data.initData);
    if (!u || !dbAvailable()) return { ok: false as const };
    await setChatTtl(u.id, data.days as ChatTtl);
    return { ok: true as const };
  });
