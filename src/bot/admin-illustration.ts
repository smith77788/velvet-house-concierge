import type { Context, InlineKeyboard } from "grammy";
import type { Message } from "grammy/types";

// Static, generated administrative artwork: no generation API, secret or
// per-message cost. Telegram keeps a reusable file_id after the first upload.
export function adminIllustrationUrl(
  webAppUrl: string,
  section: "menu" | "settings" = "menu",
): string | undefined {
  try {
    const url = new URL(webAppUrl);
    if (url.protocol !== "https:") return undefined;
    return new URL(
      section === "menu" ? "/bot-ui/admin-menu-v1.png" : "/bot-ui/sections/admin-settings-v1.png",
      url.origin,
    ).href;
  } catch {
    return undefined;
  }
}

const files = new Map<string, string>();

/** False means the caller must render its normal text screen instead. */
export async function showAdminIllustration(
  ctx: Context,
  screen: { text: string; kb: InlineKeyboard; image?: string },
  edit: boolean,
): Promise<boolean> {
  // Conservative limit: HTML source is at least as long as the parsed caption.
  // Never truncate administrative data just to fit a decorative image.
  if (!screen.image || screen.text.length > 1024) return false;
  const key = `${ctx.me.id}:${screen.image}`;
  const photo = files.get(key) ?? screen.image;
  const opts = { caption: screen.text, parse_mode: "HTML" as const, reply_markup: screen.kb };
  const remember = (message: Message | true) => {
    if (message === true) return;
    const id = message.photo?.at(-1)?.file_id;
    if (!id) return;
    files.delete(key);
    files.set(key, id);
    if (files.size > 100) files.delete(files.keys().next().value!);
  };

  if (edit && ctx.callbackQuery?.message && "photo" in ctx.callbackQuery.message) {
    try {
      remember(
        await ctx.editMessageMedia(
          { type: "photo", media: photo, caption: opts.caption, parse_mode: opts.parse_mode },
          { reply_markup: screen.kb },
        ),
      );
      return true;
    } catch (e) {
      if (String(e).includes("message is not modified")) return true;
      // An old/deleted message cannot be edited. Send the replacement first;
      // screen.ts removes the previous screen only after a successful send.
    }
  }
  try {
    remember(await ctx.replyWithPhoto(photo, opts));
    return true;
  } catch {
    // A stale file_id or unavailable asset must never strand navigation.
    files.delete(key);
    console.warn("[admin-illustration] photo unavailable; using text screen");
    return false;
  }
}
