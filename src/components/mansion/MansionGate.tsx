import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { KeyRound } from "lucide-react";
import { haptic } from "@/lib/telegram";
import { biometricState, biometricUnlock, type BiometricState } from "@/lib/telegram-sensors";
import { MANSION_TEXT, type MansionLang } from "@/lib/mansion";

// The gate: the guest's own key with their name on it. Face ID / the
// fingerprint opens it where Telegram offers biometrics; otherwise holding
// the key for a moment does, with the phone ticking like a turning lock.

const HOLD_MS = 1100;

export function MansionGate({
  lang,
  name,
  onOpen,
}: {
  lang: MansionLang;
  name: string;
  onOpen: () => void;
}) {
  const t = MANSION_TEXT[lang];
  const [bio, setBio] = useState<BiometricState | "checking">("checking");
  const [progress, setProgress] = useState(0);
  const [opening, setOpening] = useState(false);
  const hold = useRef<{ start: number; raf: number; ticks: number } | null>(null);

  useEffect(() => {
    let alive = true;
    void biometricState().then((s) => alive && setBio(s));
    return () => {
      alive = false;
      if (hold.current) cancelAnimationFrame(hold.current.raf);
    };
  }, []);

  const open = () => {
    if (opening) return;
    setOpening(true);
    haptic.success();
    window.setTimeout(onOpen, 1300);
  };

  const unlockWithBiometrics = async () => {
    haptic.tap();
    if (await biometricUnlock(t.bioReason)) open();
    else setBio("denied");
  };

  const startHold = () => {
    if (opening) return;
    const state = { start: performance.now(), raf: 0, ticks: 0 };
    hold.current = state;
    const step = () => {
      const p = Math.min(1, (performance.now() - state.start) / HOLD_MS);
      setProgress(p);
      // A lock's clicks: a light tick every quarter turn.
      const ticks = Math.floor(p * 4);
      if (ticks > state.ticks) {
        state.ticks = ticks;
        haptic.select();
      }
      if (p >= 1) {
        hold.current = null;
        open();
        return;
      }
      state.raf = requestAnimationFrame(step);
    };
    state.raf = requestAnimationFrame(step);
  };

  const endHold = () => {
    if (!hold.current) return;
    cancelAnimationFrame(hold.current.raf);
    hold.current = null;
    if (!opening) setProgress(0);
  };

  const useBio = bio === "ready";

  return (
    <div className="mansion-gate" aria-live="polite">
      {/* The two wings of the gate swing apart when it opens. */}
      <motion.div
        className="mansion-gate-wing mansion-gate-wing-left"
        animate={opening ? { rotateY: -96, opacity: 0.2 } : { rotateY: 0, opacity: 1 }}
        transition={{ duration: 1.2, ease: [0.7, 0, 0.2, 1] }}
      />
      <motion.div
        className="mansion-gate-wing mansion-gate-wing-right"
        animate={opening ? { rotateY: 96, opacity: 0.2 } : { rotateY: 0, opacity: 1 }}
        transition={{ duration: 1.2, ease: [0.7, 0, 0.2, 1] }}
      />
      <motion.div
        className="mansion-gate-center"
        animate={opening ? { opacity: 0, scale: 1.08 } : { opacity: 1, scale: 1 }}
        transition={{ duration: 0.6 }}
      >
        <p className="mansion-eyebrow">{t.title}</p>
        <button
          type="button"
          className="mansion-key"
          style={{ ["--hold" as string]: progress }}
          aria-label={useBio ? t.gateBio : t.gateHint}
          onClick={useBio ? unlockWithBiometrics : undefined}
          onPointerDown={useBio ? undefined : startHold}
          onPointerUp={useBio ? undefined : endHold}
          onPointerLeave={useBio ? undefined : endHold}
          onPointerCancel={useBio ? undefined : endHold}
          onContextMenu={(e) => e.preventDefault()}
        >
          <span className="mansion-key-ring" />
          <KeyRound className="mansion-key-icon" aria-hidden />
        </button>
        <p className="mansion-key-name">{t.keyOf(name)}</p>
        <p className="mansion-hint">
          {opening ? t.gateOpening : useBio ? t.gateBio : progress > 0 ? t.gateHold : t.gateHint}
        </p>
      </motion.div>
    </div>
  );
}
