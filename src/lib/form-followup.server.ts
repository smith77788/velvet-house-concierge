import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { verifyInitData } from "@/server/telegram-auth";
import { noteFormOpen } from "@/server/form-followup";

/** The Mini App reports that a signed-in guest opened the request form. */
export const noteInquiryOpen = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        initData: z.string().max(8192),
        profileId: z.string().max(64).nullable(),
      })
      .parse(d),
  )
  .handler(async ({ data }): Promise<{ ok: boolean }> => {
    const user = verifyInitData(data.initData);
    if (!user) return { ok: false };
    try {
      await noteFormOpen(user.id, data.profileId);
      return { ok: true };
    } catch (e) {
      console.error("[followup] noteFormOpen failed:", e);
      return { ok: false };
    }
  });
