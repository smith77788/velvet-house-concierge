import { toast } from "@/lib/toast";
import { isTelegram, tg } from "./telegram";

/**
 * Share a link the way the current surface expects: Telegram's share sheet in
 * the Mini App, the system sheet in a mobile browser, else the clipboard.
 * `copied` is the toast shown after a clipboard copy.
 */
export async function shareLink({
  url,
  title,
  copied,
}: {
  url: string;
  title: string;
  copied: string;
}): Promise<void> {
  const w = tg();
  if (isTelegram() && w) {
    w.openTelegramLink(
      `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(title)}`,
    );
    return;
  }
  if (typeof navigator.share === "function") {
    try {
      await navigator.share({ title, url });
      return;
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    toast(copied);
  } catch {
    window.prompt(title, url);
  }
}
