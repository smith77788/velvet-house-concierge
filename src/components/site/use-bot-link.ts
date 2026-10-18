import { useQuery } from "@tanstack/react-query";
import { fetchBotUsername } from "@/lib/catalog.server";
import { haptic, isTelegram, tg } from "@/lib/telegram";

/** Opens the bot with a ?start= payload (inside Telegram without leaving the app). */
export function useBotLink() {
  const { data: bot } = useQuery({
    queryKey: ["bot-username"],
    queryFn: () => fetchBotUsername(),
    staleTime: Infinity,
  });
  return (start: string) => {
    if (!bot) return;
    haptic.tap();
    const url = `https://t.me/${bot}?start=${start}`;
    const w = tg();
    if (isTelegram() && w) w.openTelegramLink(url);
    else window.open(url, "_blank", "noopener");
  };
}
