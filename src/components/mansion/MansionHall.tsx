import { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import { Lock, Moon } from "lucide-react";
import { haptic } from "@/lib/telegram";
import { useTilt } from "@/lib/telegram-sensors";
import { photoSrc } from "@/lib/image";
import {
  MANSION_TEXT,
  tiltShift,
  type Door,
  type MansionLang,
  type TimePhase,
} from "@/lib/mansion";

// The hall: a far wall, a row of arched doors and the nearest candles, each
// layer moving with the phone's tilt at its own depth, so the screen reads as
// a window into a room. Opening a door swings its two halves apart before the
// profile opens.

const DOOR_OPEN_MS = 700;

function Typed({ text }: { text: string }) {
  // The concierge's line appears letter by letter, as if written now.
  const [n, setN] = useState(0);
  useEffect(() => {
    setN(0);
    const id = window.setInterval(() => {
      setN((v) => {
        if (v >= text.length) {
          window.clearInterval(id);
          return v;
        }
        return v + 1;
      });
    }, 34);
    return () => window.clearInterval(id);
  }, [text]);
  return (
    <span aria-label={text}>
      <span aria-hidden>{text.slice(0, n)}</span>
      <span aria-hidden className="mansion-caret" />
    </span>
  );
}

function DoorView({
  door,
  lang,
  opening,
  onOpen,
}: {
  door: Door;
  lang: MansionLang;
  opening: boolean;
  onOpen: () => void;
}) {
  const t = MANSION_TEXT[lang];
  const { profile } = door;
  const img = profile.heroImageUrl ? photoSrc(profile.heroImageUrl, 480) : null;
  return (
    <button
      type="button"
      className={`mansion-door${door.visited ? " is-visited" : ""}${door.night ? " is-night" : ""}`}
      onClick={onOpen}
      aria-label={`${profile.name}, ${profile.age}${door.visited ? ` · ${t.visited}` : ""}`}
    >
      <span className="mansion-door-arch">
        {img ? (
          <img src={img} alt="" className="mansion-door-room" loading="lazy" decoding="async" />
        ) : (
          <span className="mansion-door-room mansion-door-room-empty">
            {profile.name.slice(0, 1)}
          </span>
        )}
        <motion.span
          className="mansion-door-leaf mansion-door-leaf-left"
          animate={opening ? { rotateY: -105 } : { rotateY: 0 }}
          transition={{ duration: DOOR_OPEN_MS / 1000, ease: [0.6, 0, 0.2, 1] }}
        />
        <motion.span
          className="mansion-door-leaf mansion-door-leaf-right"
          animate={opening ? { rotateY: 105 } : { rotateY: 0 }}
          transition={{ duration: DOOR_OPEN_MS / 1000, ease: [0.6, 0, 0.2, 1] }}
        />
        {door.night && (
          <span className="mansion-door-seal" title={t.sealed}>
            <Lock className="w-3.5 h-3.5" aria-hidden />
          </span>
        )}
      </span>
      <span className="mansion-door-plaque">
        {profile.name}
        <span className="mansion-door-age">{profile.age}</span>
      </span>
    </button>
  );
}

export function MansionHall({
  lang,
  phase,
  name,
  hall,
  nightWing,
  onEnter,
  onLeave,
  onCatalogue,
  onNightWing,
}: {
  lang: MansionLang;
  phase: TimePhase;
  name: string;
  hall: Door[];
  nightWing: Door[];
  onEnter: (door: Door) => void;
  onLeave: () => void;
  onCatalogue: () => void;
  /** At night, for a guest without the private catalogue: the sealed wing. */
  onNightWing: () => void;
}) {
  const t = MANSION_TEXT[lang];
  const { tilt, base, source } = useTilt(true);
  const [opening, setOpening] = useState<string | null>(null);
  const far = tiltShift(tilt, base, 0.25);
  const mid = tiltShift(tilt, base, 0.6);
  const near = tiltShift(tilt, base, 1, 40);
  const greeting = useMemo(() => t.greet[phase](name), [t, phase, name]);

  const enter = (door: Door) => {
    if (opening) return;
    haptic.heavy();
    setOpening(door.profile.id);
    window.setTimeout(() => onEnter(door), DOOR_OPEN_MS);
  };

  return (
    <div className={`mansion-hall phase-${phase}`}>
      <div
        className="mansion-layer mansion-far"
        style={{ transform: `translate3d(${far.x}px, ${far.y}px, 0) scale(1.08)` }}
        aria-hidden
      >
        <span className="mansion-chandelier" />
        <span className="mansion-window mansion-window-left" />
        <span className="mansion-window mansion-window-right" />
      </div>

      <header className="mansion-top">
        <button type="button" className="mansion-chip" onClick={onLeave}>
          {t.leave}
        </button>
        <span className="mansion-eyebrow">{t.title}</span>
        <button type="button" className="mansion-chip" onClick={onCatalogue}>
          {t.toCatalogue}
        </button>
      </header>

      <p className="mansion-greeting">
        <Typed text={greeting} />
      </p>

      <div
        className="mansion-layer mansion-mid"
        style={{ transform: `translate3d(${mid.x}px, ${mid.y}px, 0)` }}
      >
        {hall.length === 0 && nightWing.length === 0 && phase !== "night" ? (
          <p className="mansion-empty">{t.empty}</p>
        ) : (
          <div className="mansion-doors" role="list">
            {hall.map((d) => (
              <div role="listitem" key={d.profile.id}>
                <DoorView
                  door={d}
                  lang={lang}
                  opening={opening === d.profile.id}
                  onOpen={() => enter(d)}
                />
              </div>
            ))}
            {phase === "night" && (
              <div role="listitem" className="mansion-wing-sign">
                <Moon className="w-4 h-4" aria-hidden />
                {t.nightWing}
              </div>
            )}
            {phase === "night" && nightWing.length === 0 && (
              <div role="listitem">
                <button
                  type="button"
                  className="mansion-door is-night"
                  onClick={() => {
                    haptic.heavy();
                    onNightWing();
                  }}
                  aria-label={t.sealed}
                >
                  <span className="mansion-door-arch">
                    <span className="mansion-door-room mansion-door-room-empty" />
                    <span className="mansion-door-leaf mansion-door-leaf-left" />
                    <span className="mansion-door-leaf mansion-door-leaf-right" />
                    <span className="mansion-door-seal">
                      <Lock className="w-3.5 h-3.5" aria-hidden />
                    </span>
                  </span>
                  <span className="mansion-door-plaque">{t.sealed}</span>
                </button>
              </div>
            )}
            {nightWing.map((d) => (
              <div role="listitem" key={d.profile.id}>
                <DoorView
                  door={d}
                  lang={lang}
                  opening={opening === d.profile.id}
                  onOpen={() => enter(d)}
                />
              </div>
            ))}
          </div>
        )}
      </div>

      <div
        className="mansion-layer mansion-near"
        style={{ transform: `translate3d(${near.x}px, ${near.y}px, 0)` }}
        aria-hidden
      >
        <span className="mansion-candle mansion-candle-left" />
        <span className="mansion-candle mansion-candle-right" />
      </div>

      <p className="mansion-hint mansion-hint-bottom">
        {phase !== "night" ? `${t.nightClosed} · ` : ""}
        {source === "pointer" ? t.drag : t.tilt}
      </p>
    </div>
  );
}
