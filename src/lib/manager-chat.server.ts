import { createServerFn } from "@tanstack/react-start";
import { getCookie } from "@tanstack/react-start/server";
import { z } from "zod";
import { dbAvailable } from "@/server/db";
import { findClientIdByTg } from "@/server/crm";
import { readSession, SESSION_COOKIE } from "@/server/client-session";
import { verifyInitData } from "@/server/telegram-auth";
import {
  managerChatMessages,
  managerChatSummary,
  markManagerChatRead,
  type ManagerChatSummary,
} from "@/server/manager-chat";

const auth = z.object({ initData: z.string().max(8192).default("") });
const messageId = z
  .string()
  .regex(/^[1-9]\d{0,18}$/)
  .refine(
    (id) => /^[1-9]\d{0,18}$/.test(id) && BigInt(id) <= 9223372036854775807n,
    "Invalid message id",
  );
export const managerReadInput = auth.extend({ messageIds: z.array(messageId).min(1).max(500) });

async function identity(initData: string) {
  const user =
    (initData ? verifyInitData(initData) : null) ?? readSession(getCookie(SESSION_COOKIE));
  const dbReady = dbAvailable();
  const clientId = user && dbReady ? await findClientIdByTg(user.id) : null;
  return { signedIn: !!user, dbReady, clientId };
}

export type ManagerSummary = ManagerChatSummary & { signedIn: boolean; dbReady: boolean };

export const getManagerChatSummary = createServerFn({ method: "POST" })
  .validator((d: unknown) => auth.parse(d))
  .handler(async ({ data }): Promise<ManagerSummary> => {
    const { signedIn, dbReady, clientId } = await identity(data.initData);
    const summary = clientId
      ? await managerChatSummary(clientId)
      : { unread: 0, lastMessage: null };
    return { signedIn, dbReady, ...summary };
  });

export const getManagerChatThread = createServerFn({ method: "POST" })
  .validator((d: unknown) => auth.extend({ before: messageId.nullable().default(null) }).parse(d))
  .handler(async ({ data }) => {
    const { signedIn, dbReady, clientId } = await identity(data.initData);
    const thread = clientId
      ? await managerChatMessages(clientId, data.before)
      : { messages: [], hasMore: false };
    return { signedIn, dbReady, ...thread };
  });

export const readManagerChat = createServerFn({ method: "POST" })
  .validator((d: unknown) => managerReadInput.parse(d))
  .handler(async ({ data }) => {
    const { signedIn, dbReady, clientId } = await identity(data.initData);
    if (!signedIn) throw new Error("UNAUTHORIZED");
    if (!dbReady) throw new Error("NO_DB");
    if (clientId) await markManagerChatRead(clientId, data.messageIds);
    return { ok: true as const };
  });
