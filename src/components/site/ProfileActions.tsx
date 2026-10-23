import { useState } from "react";
import { Heart, Share2 } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "@/lib/toast";
import { useFavorites } from "@/lib/favorites";
import { fetchBotUsername } from "@/lib/catalog.server";
import { useI18n } from "@/lib/i18n";
import { haptic, isTelegram, tg } from "@/lib/telegram";
import { track } from "@/lib/track";

/** Heart toggle that saves a profile to the guest's favourites. */
export function FavoriteButton({
  id,
  variant = "inline",
  className = "",
}: {
  id: string;
  variant?: "overlay" | "inline";
  className?: string;
}) {
  const { t } = useI18n();
  const { has, toggle } = useFavorites();
  const on = has(id);
  // Bumped on every save so the heart replays its pop.
  const [pops, setPops] = useState(0);
  const label = on ? t("fav.remove") : t("fav.add");
  const shape =
    variant === "overlay"
      ? "hit-44 w-10 h-10 rounded-full bg-paper/70 backdrop-blur-sm text-ink hover:bg-paper/90"
      : "w-11 h-11 rounded-full border border-line-strong text-ink hover:bg-paper-2";
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (on) haptic.select();
        else {
          haptic.success();
          track("favorite", { profileId: id });
          setPops((n) => n + 1);
          toast(t("fav.saved"), { id: "fav-saved", duration: 2200 });
        }
        toggle(id);
      }}
      className={`grid place-items-center transition-colors ${shape} ${className}`}
    >
      <Heart
        key={pops}
        className={`w-[18px] h-[18px] transition-transform ${on ? "fill-brand text-brand scale-110" : ""} ${pops > 0 && on ? "heart-pop" : ""}`}
        strokeWidth={1.5}
        aria-hidden="true"
      />
    </button>
  );
}

/**
 * Share a profile. Inside Telegram the link opens the bot, which answers with a
 * button straight to this profile in the Mini App; elsewhere it is the web page.
 */
export function ShareButton({ id, name }: { id: string; name: string }) {
  const { t } = useI18n();
  const { data: bot } = useQuery({
    queryKey: ["bot-username"],
    queryFn: () => fetchBotUsername(),
    staleTime: Infinity,
  });

  const share = async () => {
    haptic.tap();
    track("share", { profileId: id });
    const webUrl = `${window.location.origin}/profiles/${id}`;
    const w = tg();
    if (isTelegram() && w) {
      const url = bot ? `https://t.me/${bot}?start=p_${id}` : webUrl;
      w.openTelegramLink(
        `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(name)}`,
      );
      return;
    }
    if (navigator.share) {
      try {
        await navigator.share({ title: name, url: webUrl });
        return;
      } catch (e) {
        if ((e as Error).name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(webUrl);
      toast(t("share.copied"));
    } catch {
      window.prompt(t("share.button"), webUrl);
    }
  };

  return (
    <button
      type="button"
      onClick={share}
      aria-label={t("share.button")}
      title={t("share.button")}
      className="w-11 h-11 grid place-items-center rounded-full border border-line-strong text-ink hover:bg-paper-2 transition-colors"
    >
      <Share2 className="w-[18px] h-[18px]" strokeWidth={1.5} aria-hidden="true" />
    </button>
  );
}
