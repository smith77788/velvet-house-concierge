import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { MansionGate } from "@/components/mansion/MansionGate";
import { MansionHall, type Wing } from "@/components/mansion/MansionHall";
import { getLoyaltyPage } from "@/lib/loyalty.server";
import { LEVELS } from "@/lib/loyalty-levels";
import { useCatalogWithClosed } from "@/lib/useClosedCatalog";
import { useFavorites } from "@/lib/favorites";
import { rankProfiles } from "@/lib/recommendations";
import { useI18n } from "@/lib/i18n";
import { BRAND, localeFromSearch } from "@/lib/site";
import { PRIVATE_TITLE } from "@/lib/locales/seo";
import { getTelegramUser, tg, waitForInitData } from "@/lib/telegram";
import { useAppBack } from "@/lib/use-app-back";
import { useFullscreen } from "@/lib/telegram-sensors";
import {
  MANSION_TEXT,
  arrangeDoors,
  freshDoors,
  mansionLang,
  wingAccess,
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
  // ?wing=new|study|night: an invitation from the chat opens the hall at that wing.
  validateSearch: (search: Record<string, unknown>): { wing?: string } => {
    const wing = typeof search.wing === "string" ? search.wing : "";
    return ["new", "study", "night"].includes(wing) ? { wing } : {};
  },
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
  const search = Route.useSearch();
  const t = MANSION_TEXT[lang];
  const loyalty = useQuery({
    queryKey: ["loyalty-page", locale],
    queryFn: async () =>
      getLoyaltyPage({ data: { initData: await waitForInitData(1500), locale } }),
    staleTime: 60_000,
    retry: false,
  });
  const me = loyalty.data?.me.ok ? loyalty.data.me.state : null;
  const bot = loyalty.data?.bot ?? null;
  const { profiles } = useCatalogWithClosed();
  const favorites = useFavorites();
  const [stage, setStage] = useState<"gate" | "hall">("gate");
  const [hour, setHour] = useState(() => new Date().getHours());
  const [visited, setVisited] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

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

  const { hall, nightWing, all } = useMemo(() => {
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

  const access = wingAccess(me?.level ?? null);
  const goldNeed =
    me && !access.gallery
      ? Math.max(0, (LEVELS.find((l) => l.id === "gold")?.min ?? 3) - me.score)
      : 0;
  const fresh = freshDoors(all);
  const phase = timePhase(hour);
  const wings: Wing[] = [];
  if (fresh.length)
    wings.push({
      key: "new",
      icon: "star",
      title: t.gallery,
      doors: access.gallery ? fresh : [],
      sealed: access.gallery
        ? undefined
        : {
            label: t.gallery,
            note: t.galleryLocked(goldNeed),
            onOpen: () => void nav({ to: "/privileges" }),
          },
    });
  wings.push({
    key: "study",
    icon: "crown",
    title: t.cabinet,
    doors: [],
    sealed: access.cabinet
      ? {
          label: t.cabinet,
          note: t.cabinetNote,
          locked: false,
          onOpen: () => {
            if (!bot) return;
            const url = `https://t.me/${bot}`;
            const app = tg();
            if (app) app.openTelegramLink(url);
            else window.open(url, "_blank", "noopener");
          },
        }
      : { label: t.cabinet, note: t.cabinetLocked, onOpen: () => void nav({ to: "/privileges" }) },
  });
  if (phase === "night")
    wings.push({
      key: "night",
      icon: "moon",
      title: t.nightWing,
      doors: nightWing,
      sealed: nightWing.length
        ? undefined
        : { label: t.sealed, onOpen: () => void nav({ to: "/premium" }) },
    });

  const enter = (door: Door) => {
    saveVisit(door.profile.id);
    void nav({ to: "/profiles/$id", params: { id: door.profile.id } });
  };

  // Rendered straight into <body>: inside the app shell the page wrapper's
  // fade-in transform and the shell's stacking contexts would trap this fixed
  // overlay under the top bar (a black screen in Telegram).
  if (!mounted) return null;
  return createPortal(
    <div className="mansion" dir={lang === "ar" ? "rtl" : "ltr"}>
      {stage === "gate" ? (
        <MansionGate lang={lang} name={name} onOpen={opened} />
      ) : (
        <MansionHall
          lang={lang}
          phase={phase}
          name={name}
          status={me ? t.status(me.levelName) : null}
          hall={hall}
          wings={wings}
          focusWing={search.wing}
          onEnter={enter}
          onLeave={() => void nav({ to: "/" })}
          onCatalogue={() => void nav({ to: "/profiles" })}
        />
      )}
    </div>,
    document.body,
  );
}
