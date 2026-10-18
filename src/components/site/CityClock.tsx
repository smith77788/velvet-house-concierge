import { Clock3 } from "lucide-react";
import { useEffect, useState } from "react";
import { cityClock, clockDiffLabel, type CityClock as Clock } from "@/lib/city-time";
import { useI18n } from "@/lib/i18n";

const NOW_IN: Record<string, (city: string) => string> = {
  ru: (city) => `Сейчас ${city}`,
  en: (city) => `Now in ${city}`,
  ar: (city) => `الآن في ${city}`,
};

/**
 * "Now in Dubai 21:04 · 1 h ahead of you". Rendered only after mount: the
 * server does not know the viewer's clock, and a guessed time would flash.
 * `place` is "в Дубае" for Russian (City.ruIn) and the plain name otherwise.
 */
export function CityClock({
  timezone,
  place,
  className = "",
}: {
  timezone: string;
  place: string;
  className?: string;
}) {
  const { locale } = useI18n();
  const [clock, setClock] = useState<Clock | null>(null);

  useEffect(() => {
    const tick = () => setClock(cityClock(timezone));
    tick();
    const id = window.setInterval(tick, 30_000);
    return () => window.clearInterval(id);
  }, [timezone]);

  if (!clock) return null;
  const lead = (NOW_IN[locale] ?? NOW_IN.en)(place);
  return (
    <p className={`city-clock ${className}`}>
      <Clock3 aria-hidden="true" />
      <span>
        {lead}{" "}
        <time className="tabular-nums text-ink" aria-live="off">
          {clock.time}
        </time>
        <span className="text-ink-muted"> · {clockDiffLabel(clock.diffMinutes, locale)}</span>
      </span>
    </p>
  );
}
