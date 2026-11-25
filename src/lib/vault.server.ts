import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { isOwnerId, requirePerm } from "@/server/telegram-auth";
import { vaultOf, type VaultMessage } from "@/server/business-vault";
import { listAdmins } from "@/server/crm-plus";

// «Хранилище» in the client card: the managers' own chats with this client.

export type ClientVault = { messages: VaultMessage[]; managers: Record<number, string> };

export const adminClientVault = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z.object({ initData: z.string().max(8192).default(""), id: z.string().uuid() }).parse(d),
  )
  .handler(async ({ data }): Promise<ClientVault> => {
    const admin = requirePerm(data.initData, "leads");
    const messages = await vaultOf(data.id, { id: admin.id, owner: isOwnerId(admin.id) });
    const managers: Record<number, string> = {};
    if (messages.length)
      for (const a of await listAdmins().catch(() => [])) managers[a.id] = a.name;
    return { messages, managers };
  });
