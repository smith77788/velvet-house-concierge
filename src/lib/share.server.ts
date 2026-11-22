import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { verifyInitData } from "@/server/telegram-auth";
import { dbAvailable } from "@/server/db";
import { webAppUrl } from "@/server/webapp-url";
import { guestLocale } from "@/server/inquiry";
import { getBotStatus } from "@/bot/status";
import { shareSections, type ShareSection } from "@/bot/inline";

export type ShareCatalogResult =
  | { ok: true; bot: string; sections: ShareSection[] }
  | { ok: false; reason: "unauthorized" | "unavailable" };

/**
 * The share catalogue (/share): the posts inline mode can send, by section.
 * Signed Telegram launch data only — the catalogue carries the guest's
 * referral in its buttons, so it is built for that guest.
 */
export const shareCatalog = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ initData: z.string().max(8192) }).parse(d))
  .handler(async ({ data }): Promise<ShareCatalogResult> => {
    const user = verifyInitData(data.initData);
    if (!user) return { ok: false, reason: "unauthorized" };
    const app = webAppUrl();
    const bot = getBotStatus().username;
    if (!app || !bot || !dbAvailable()) return { ok: false, reason: "unavailable" };
    try {
      const sections = await shareSections({
        userId: user.id,
        lang: guestLocale(user.language_code),
        bot,
        app,
      });
      return { ok: true, bot, sections };
    } catch (e) {
      console.error("[share] catalogue failed:", e);
      return { ok: false, reason: "unavailable" };
    }
  });
