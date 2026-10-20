import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { MansionGate } from "@/components/mansion/MansionGate";
import { MansionHall } from "@/components/mansion/MansionHall";
import { useCatalogWithClosed } from "@/lib/useClosedCatalog";
import { useFavorites } from "@/lib/favorites";
import { rankProfiles } from "@/lib/recommendations";
import { useI18n } from "@/lib/i18n";
import { BRAND, localeFromSearch } from "@/lib/site";
import { PRIVATE_TITLE } from "@/lib/locales/seo";
import { getTelegramUser } from "@/lib/telegram";
import { useAppBack } from "@/lib/use-app-back";
import { useFullscreen } from "@/lib/telegram-sensors";
import {
  arrangeDoors,
  mansionLang,
  readVisited,
  saveVisit,
  timePhase,
  type Door,
} from "@/lib/mansion";

// «Особняк»: the catalogue as a place (see src/lib/mansion.ts). The gate asks
// for the guest's key once per session; coming back from a profile returns
// straight to the hall.

const OPEN_KEY = "mansion:open";

export const Route = createFileRoute("/mansion")({
  head: ({ match }) => ({
    meta: [
      { title: `${PRIVATE_TITLE.mansion[localeFromSearch(match.search)]} — ${BRAND.name}` },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: MansionPage,
});

function sessionOpen(): boolean {
  try {
    return window.sessionStorage.getItem(OPEN_KEY) === "1";
  } catch {
    return false;
  }
}

function MansionPage() {
  const { locale } = useI18n();
  const lang = mansionLang(locale);
  const nav = useNavigate();
  const { profiles } = useCatalogWithClosed();
  const favorites = useFavorites();
  const [stage, setStage] = useState<"gate" | "hall">("gate");
  const [hour, setHour] = useState(() => new Date().getHours());
  const [visited, setVisited] = useState<string[]>([]);
  const [name, setName] = useState("");

  useAppBack(() => nav({ to: "/" }));
  useFullscreen(true);

  useEffect(() => {
    // Client-only: the session key, the device's memory and Telegram's name.
    setVisited(readVisited());
    setName(getTelegramUser()?.first_name?.trim() ?? "");
    if (sessionOpen()) setStage("hall");
    // The hall follows the clock: candles at dusk, the night wing at 22:00.
    const id = window.setInterval(() => setHour(new Date().getHours()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const { hall, nightWing } = useMemo(() => {
    const favoriteProfiles = profiles.filter((p) => favorites.ids.includes(p.id));
    const ranked = rankProfiles(profiles, { locale, favoriteProfiles }).map((r) => r.profile);
    return arrangeDoors(ranked, { visited, favorites: favorites.ids, hour });
  }, [profiles, favorites.ids, visited, hour, locale]);

  const opened = () => {
    try {
      window.sessionStorage.setItem(OPEN_KEY, "1");
    } catch {
      /* the gate will simply ask again next time */
    }
    setStage("hall");
  };

  const enter = (door: Door) => {
    saveVisit(door.profile.id);
    void nav({ to: "/profiles/$id", params: { id: door.profile.id } });
  };

  return (
    <div className="mansion" dir={lang === "ar" ? "rtl" : "ltr"}>
      {stage === "gate" ? (
        <MansionGate lang={lang} name={name} onOpen={opened} />
      ) : (
        <MansionHall
          lang={lang}
          phase={timePhase(hour)}
          name={name}
          hall={hall}
          nightWing={nightWing}
          onEnter={enter}
          onLeave={() => void nav({ to: "/" })}
          onCatalogue={() => void nav({ to: "/profiles" })}
          onNightWing={() => void nav({ to: "/premium" })}
        />
      )}
    </div>
  );
}
