import { useEffect, useRef, useState } from "react";
import { Check, Fingerprint, ScanFace, ShieldCheck } from "lucide-react";
import { toast } from "@/lib/toast";
import { useI18n } from "@/lib/i18n";
import { haptic, setChromeTone, setMainButtonBlocked, tg } from "@/lib/telegram";
import {
  doublePressDetector,
  setPanic,
  setShieldPref,
  useShield,
  type ShieldPrefs,
} from "@/lib/privacy-shield";
import {
  disableBiometricLock,
  enableBiometricLock,
  openBiometricSettings,
  setBiometricReason,
  startBiometricLock,
  unlock,
  useBioLock,
} from "@/lib/biometric-lock";
import type { DictKey } from "@/lib/locales/ru";

const COVER_BG = "#f2f2f7";
const HOLD_MS = 1000;

/**
 * Global part of the privacy shield (mounted once in the root): keyboard
 * shortcut, background veil, discreet-photo mode and the "Notes" cover.
 */
export function PrivacyShield() {
  const { t } = useI18n();
  const { prefs, panic } = useShield();
  const panicRef = useRef(panic);
  panicRef.current = panic;

  // Discreet photos and the background veil are plain classes on <html>.
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("shield-blur-photos", prefs.blurPhotos);
    if (!prefs.veil) root.classList.remove("shield-veiled");
  }, [prefs.blurPhotos, prefs.veil]);

  // Veil while the app is in the background. Set synchronously in the event,
  // before the OS takes the app-switcher snapshot.
  useEffect(() => {
    if (!prefs.veil) return;
    const root = document.documentElement;
    const hide = () => root.classList.add("shield-veiled");
    const show = () => root.classList.remove("shield-veiled");
    const onVisibility = () => (document.visibilityState === "hidden" ? hide() : show());
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", show);
    const w = tg();
    try {
      w?.onEvent("deactivated", hide);
      w?.onEvent("activated", show);
    } catch {
      /* older clients: visibilitychange only */
    }
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", show);
      try {
        w?.offEvent("deactivated", hide);
        w?.offEvent("activated", show);
      } catch {
        /* ignore */
      }
      show();
    };
  }, [prefs.veil]);

  // Discreet tab: a neutral title and icon, kept even as pages change the title.
  const coverTitle = t("shield.coverTitle");
  useEffect(() => {
    if (!prefs.discreetTab) return;
    return discreetTab(coverTitle);
  }, [prefs.discreetTab, coverTitle]);

  // Esc twice: hide or bring back the app (desktop).
  useEffect(() => {
    const isDouble = doublePressDetector();
    const onKey = (e: KeyboardEvent) => {
      if (isDouble(e.key, e.timeStamp)) setPanic(!panicRef.current);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
      <BiometricLock />
      {panic ? <Cover /> : null}
    </>
  );
}

/** Face ID / fingerprint cover (src/lib/biometric-lock.ts). */
function BiometricLock() {
  const { t } = useI18n();
  const bio = useBioLock();
  const reason = t("lock.reason");
  useEffect(() => setBiometricReason(reason), [reason]);
  useEffect(() => startBiometricLock(), []);

  useEffect(() => {
    if (!bio.locked) return;
    setMainButtonBlocked(true, "lock");
    const w = tg();
    const back = w?.BackButton.isVisible ?? false;
    try {
      w?.BackButton.hide();
    } catch {
      /* older clients */
    }
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
      setMainButtonBlocked(false, "lock");
      try {
        if (back) w?.BackButton.show();
      } catch {
        /* ignore */
      }
    };
  }, [bio.locked]);

  if (!bio.locked) return null;
  const stuck = bio.available === false || bio.denied;
  const Icon = bio.kind === "finger" ? Fingerprint : ScanFace;
  return (
    <div className="bio-lock" role="dialog" aria-modal="true" aria-label={t("lock.title")}>
      <button
        type="button"
        className="bio-lock-key"
        onClick={() => {
          haptic.tap();
          void unlock(true).then((ok) => ok && haptic.success());
        }}
        aria-label={t("lock.open")}
        disabled={stuck}
      >
        <Icon aria-hidden="true" strokeWidth={1.2} />
      </button>
      <p className="bio-lock-title">{t("lock.title")}</p>
      {stuck ? (
        <div className="bio-lock-stuck">
          <p>{t(bio.denied ? "lock.denied" : "lock.unavailable")}</p>
          <div className="flex flex-wrap justify-center gap-2">
            {bio.denied && (
              <button
                type="button"
                className="btn-secondary btn-compact"
                onClick={openBiometricSettings}
              >
                {t("lock.settings")}
              </button>
            )}
            <button
              type="button"
              className="btn-secondary btn-compact"
              onClick={() => {
                disableBiometricLock();
                toast(t("lock.offToast"));
              }}
            >
              {t("lock.off")}
            </button>
          </div>
        </div>
      ) : (
        <>
          <button
            type="button"
            className="btn-primary btn-compact"
            onClick={() => {
              haptic.tap();
              void unlock(true).then((ok) => ok && haptic.success());
            }}
          >
            {t("lock.open")}
          </button>
          {bio.failed && (
            <div className="bio-lock-stuck">
              <p>{t("lock.failed")}</p>
              <div className="flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  className="btn-secondary btn-compact"
                  onClick={() => {
                    disableBiometricLock();
                    toast(t("lock.offToast"));
                  }}
                >
                  {t("lock.off")}
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Settings row: shown only where Telegram can ask the device. */
function BiometricLockSetting() {
  const { t } = useI18n();
  const bio = useBioLock();
  const [busy, setBusy] = useState(false);
  if (!bio.available && !bio.enabled) return null;
  const toggle = async () => {
    haptic.select();
    if (bio.enabled) {
      disableBiometricLock();
      toast(t("lock.offToast"));
      return;
    }
    setBusy(true);
    const res = await enableBiometricLock(t("lock.reason")).finally(() => setBusy(false));
    if (res === "on") {
      haptic.success();
      toast(t("lock.on"));
    } else if (res === "denied") {
      toast(t("lock.denyToast"), {
        action: { label: t("lock.settings"), onClick: openBiometricSettings },
      });
    } else toast(t("lock.failToast"));
  };
  return (
    <div>
      <button
        type="button"
        onClick={toggle}
        disabled={busy}
        className="flex items-center gap-3 text-start text-[14px] text-ink-2"
        role="switch"
        aria-checked={bio.enabled}
      >
        <span
          className={`w-5 h-5 shrink-0 rounded-md border grid place-items-center ${bio.enabled ? "border-brand bg-brand text-paper" : "border-line-strong"}`}
        >
          {bio.enabled && <Check className="w-3.5 h-3.5" />}
        </span>
        {t("lock.toggle")}
      </button>
      <p className="ms-8 mt-1 text-[12px] text-ink-muted leading-relaxed">{t("lock.hint")}</p>
    </div>
  );
}

// A plain grey note icon, so the tab strip shows nothing recognisable.
const NEUTRAL_ICON =
  "data:image/svg+xml," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect x="5" y="3" width="22" height="26" rx="4" fill="#d8d8dc"/><path d="M10 11h12M10 16h12M10 21h8" stroke="#8e8e93" stroke-width="2" stroke-linecap="round"/></svg>',
  );

/** Hold the tab title and icon neutral until the returned cleanup runs. */
function discreetTab(title: string): () => void {
  const icons = [...document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]')];
  const prevIcons = icons.map((l) => l.href);
  const prevTitle = document.title;
  const apply = () => {
    if (document.title !== title) document.title = title;
    for (const l of document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]'))
      if (l.href !== NEUTRAL_ICON) l.href = NEUTRAL_ICON;
  };
  apply();
  // Route changes rewrite <title>; put it back right away.
  const observer = new MutationObserver(apply);
  observer.observe(document.head, { childList: true, subtree: true, characterData: true });
  return () => {
    observer.disconnect();
    icons.forEach((l, i) => (l.href = prevIcons[i]));
    document.title = prevTitle;
  };
}

/** A plain, ordinary-looking notes screen that replaces the app on panic. */
function Cover() {
  const { t } = useI18n();
  const [hint, setHint] = useState(true);
  const timer = useRef<number | undefined>(undefined);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const prevTitle = document.title;
    document.title = t("shield.coverTitle");
    const w = tg();
    const back = w?.BackButton.isVisible ?? false;
    setMainButtonBlocked(true, "shield");
    try {
      w?.BackButton.hide();
    } catch {
      /* older clients */
    }
    setChromeTone(COVER_BG);
    const theme = document.querySelector('meta[name="theme-color"]');
    const prevTheme = theme?.getAttribute("content");
    theme?.setAttribute("content", COVER_BG);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    ref.current?.focus();
    const fade = window.setTimeout(() => setHint(false), 3000);
    return () => {
      window.clearTimeout(fade);
      document.title = prevTitle;
      document.body.style.overflow = prevOverflow;
      if (prevTheme) theme?.setAttribute("content", prevTheme);
      setMainButtonBlocked(false, "shield");
      setChromeTone(null);
      try {
        if (back) w?.BackButton.show();
      } catch {
        /* ignore */
      }
    };
    // The title is taken once, when the cover opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const start = () => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      haptic.success();
      setPanic(false);
    }, HOLD_MS);
  };
  const stop = () => window.clearTimeout(timer.current);
  useEffect(() => stop, []);

  const notes: [DictKey, DictKey][] = [
    ["shield.note1", "shield.note1sub"],
    ["shield.note2", "shield.note2sub"],
    ["shield.note3", "shield.note3sub"],
  ];

  return (
    <div
      ref={ref}
      tabIndex={-1}
      className="shield-cover"
      onPointerDown={start}
      onPointerUp={stop}
      onPointerCancel={stop}
      onPointerLeave={stop}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="shield-cover-inner">
        <p className="shield-cover-title">{t("shield.coverTitle")}</p>
        <div className="shield-cover-search">{t("shield.coverSearch")}</div>
        <ul className="shield-cover-list">
          {notes.map(([title, sub]) => (
            <li key={title}>
              <strong>{t(title)}</strong>
              <span>{t(sub)}</span>
            </li>
          ))}
        </ul>
        <p className={`shield-cover-hint ${hint ? "" : "is-gone"}`}>{t("shield.holdHint")}</p>
      </div>
    </div>
  );
}

/** Top-bar button: hides the app at once. */
export function ShieldButton() {
  const { t } = useI18n();
  return (
    <button
      type="button"
      onClick={() => {
        haptic.tap();
        setPanic(true);
      }}
      aria-label={t("shield.panic")}
      title={t("shield.panic")}
      className="app-icon-button"
    >
      <ShieldCheck aria-hidden="true" />
    </button>
  );
}

/** Settings block for "My profile"; works without signing in. */
export function ShieldSettings() {
  const { t } = useI18n();
  const { prefs } = useShield();
  const rows: [keyof ShieldPrefs, DictKey][] = [
    ["veil", "shield.veil"],
    ["blurPhotos", "shield.blurPhotos"],
    ["discreetTab", "shield.discreetTab"],
  ];
  return (
    <section className="me-card">
      <h2 className="me-card-title meta">
        <ShieldCheck aria-hidden="true" strokeWidth={1.5} />
        {t("shield.settings")}
      </h2>
      <p className="text-[14px] text-ink-2 leading-relaxed mb-4">{t("shield.howto")}</p>
      <div className="space-y-2">
        {rows.map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => {
              haptic.select();
              setShieldPref(k, !prefs[k]);
            }}
            className="flex w-full min-h-11 items-center gap-3 text-start text-[14px] text-ink-2"
            role="switch"
            aria-checked={prefs[k]}
          >
            <span
              className={`w-5 h-5 shrink-0 rounded-md border grid place-items-center ${prefs[k] ? "border-brand bg-brand text-paper" : "border-line-strong"}`}
            >
              {prefs[k] && <Check className="w-3.5 h-3.5" />}
            </span>
            {t(label)}
          </button>
        ))}
        <BiometricLockSetting />
        <button
          type="button"
          className="btn-secondary btn-compact"
          onClick={() => {
            haptic.tap();
            setPanic(true);
          }}
        >
          <ShieldCheck className="w-4 h-4" aria-hidden="true" /> {t("shield.try")}
        </button>
      </div>
    </section>
  );
}
