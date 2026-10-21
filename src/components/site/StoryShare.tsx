import { Clapperboard } from "lucide-react";
import { useCatalog } from "@/lib/useCatalog";
import { haptic, tg } from "@/lib/telegram";

// "Post to my story" in the model's cabinet: Telegram's own story editor opens
// with the profile's cover as a story picture (/story/<id>.jpg, see
// src/server/story-card.ts) and a link to the profile in the bot. Only for a
// published public profile with a photo, and only where Telegram can do it.

const COPY = {
  ru: {
    button: "Поделиться в сторис",
    hint: "Обложка анкеты станет сторис; ссылку на анкету Telegram добавит виджетом (для Premium) или в подписи.",
    link: "Моя анкета",
    text: (name: string, url: string) => `${name} · ${url}`,
  },
  en: {
    button: "Post to my story",
    hint: "The profile's cover becomes a story; Telegram adds the profile link as a widget (Premium) or in the caption.",
    link: "My profile",
    text: (name: string, url: string) => `${name} · ${url}`,
  },
  ar: {
    button: "انشري في القصص",
    hint: "تصبح صورة الغلاف قصة؛ ويضيف تيليغرام رابط الملف كأداة (لمشتركي Premium) أو في التعليق.",
    link: "ملفي",
    text: (name: string, url: string) => `${name} · ${url}`,
  },
};

function canShareToStory(): boolean {
  const w = tg();
  return !!w?.shareToStory && !!w.isVersionAtLeast?.("7.8") && w.platform !== "unknown";
}

export function StoryShareButton({
  profileId,
  name,
  botUsername,
  locale,
}: {
  profileId: string;
  name: string;
  botUsername: string | null;
  locale: "ru" | "en" | "ar";
}) {
  const { profiles } = useCatalog();
  const t = COPY[locale];
  const pub = profiles.find((p) => p.id === profileId);
  // Public, not closed, with a stored photo: exactly what /story/<id>.jpg serves.
  const ready = !!pub && !pub.closed && !!pub.heroImageUrl?.startsWith("/uploads/");
  if (!ready || !botUsername || !canShareToStory()) return null;
  const share = () => {
    haptic.tap();
    const link = `https://t.me/${botUsername}?start=p_${profileId}`;
    try {
      tg()?.shareToStory?.(`${window.location.origin}/story/${profileId}.jpg`, {
        text: t.text(name, link).slice(0, 200),
        widget_link: { url: link, name: t.link },
      });
    } catch {
      /* the client refused: nothing to undo */
    }
  };
  return (
    <div className="mt-3">
      <button type="button" className="btn-secondary btn-compact" onClick={share}>
        <Clapperboard className="h-4 w-4" aria-hidden="true" /> {t.button}
      </button>
      <p className="mt-2 text-[11px] leading-relaxed text-ink-muted">{t.hint}</p>
    </div>
  );
}
