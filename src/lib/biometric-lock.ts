import { useSyncExternalStore } from "react";
import { tg, type TelegramBiometricManager } from "./telegram";

// Biometric lock: the guest's own Face ID / fingerprint stands between an
// unlocked phone and the app. Telegram's BiometricManager (Bot API 7.2+) asks
// the device; the app only learns "passed" or "not passed", never anything
// about the face or finger. The switch lives on this device only.
//
// • Locked when the Mini App opens, and again when it comes back after being
//   minimised for longer than AWAY_MS.
// • The page is covered from the first paint (an inline script in the root
//   shell reads LOCK_STORAGE_KEY and sets html.bio-locked), so nothing shows
//   before the bundle loads.
// • Outside Telegram (a plain browser) there is nothing to ask, so no lock.
// • If the device loses biometrics or the guest takes the permission back,
//   the cover says so and offers Telegram's settings or switching it off.

export const LOCK_STORAGE_KEY = "vh_lock";
/** Minimised longer than this: ask again on return. */
export const AWAY_MS = 60_000;
/** Class on <html> that covers the page until the lock decides. */
export const LOCKED_CLASS = "bio-locked";
/** Telegram callbacks must not be allowed to hold the app hostage. */
export const BIOMETRIC_TIMEOUT_MS = 5_000;

/** Inline script for the root shell: cover the page before the first paint. */
// Same "is this Telegram" test as the SDK loader in __root.tsx.
export const BIO_LOCK_SCRIPT = `try{if(localStorage.getItem("${LOCK_STORAGE_KEY}")==="1"){var t=/tgWebApp/.test(location.hash+location.search)||!!window.TelegramWebviewProxy||window.parent!==window||!!sessionStorage.getItem("__telegram__initParams");t&&document.documentElement.classList.add("${LOCKED_CLASS}")}}catch(e){}`;

export type BioKind = "face" | "finger" | "unknown";
export type BioState = {
  /** The guest switched the lock on (this device). */
  enabled: boolean;
  /** The app is covered right now. */
  locked: boolean;
  /** null until Telegram answered; false when this device cannot do it. */
  available: boolean | null;
  /** The guest took the permission back in Telegram's settings. */
  denied: boolean;
  kind: BioKind;
  /** The last check did not pass (cancelled, timed out, Telegram silent). */
  failed: boolean;
};

/** Ask again after coming back? */
export function shouldRelock(enabled: boolean, awayMs: number): boolean {
  return enabled && awayMs > AWAY_MS;
}

/**
 * A persisted lock must fail open when Telegram can no longer perform the
 * check. Keeping the cover in that state would make the app unrecoverable if
 * the guest removed biometric permission or the device lost biometrics.
 */
export function shouldFailOpen(
  enabled: boolean,
  available: boolean,
  accessGranted: boolean,
): boolean {
  return enabled && (!available || !accessGranted);
}

export function kindOf(type: string | undefined): BioKind {
  return type === "face" || type === "finger" ? type : "unknown";
}

const SERVER_STATE: BioState = {
  enabled: false,
  locked: false,
  available: null,
  denied: false,
  kind: "unknown",
  failed: false,
};
let state: BioState = SERVER_STATE;
let loaded = false;
const listeners = new Set<() => void>();

function set(patch: Partial<BioState>) {
  state = { ...state, ...patch };
  if (typeof document !== "undefined")
    document.documentElement.classList.toggle(LOCKED_CLASS, state.locked);
  for (const l of listeners) l();
}

function manager(): TelegramBiometricManager | null {
  const w = tg();
  if (!w || !w.platform || w.platform === "unknown") return null;
  if (!w.isVersionAtLeast?.("7.2")) return null;
  return w.BiometricManager ?? null;
}

function readEnabled(): boolean {
  try {
    return window.localStorage.getItem(LOCK_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function writeEnabled(on: boolean) {
  try {
    if (on) window.localStorage.setItem(LOCK_STORAGE_KEY, "1");
    else window.localStorage.removeItem(LOCK_STORAGE_KEY);
  } catch {
    /* this visit only */
  }
}

function syncFrom(m: TelegramBiometricManager) {
  set({
    available: m.isBiometricAvailable,
    denied: m.isAccessRequested && !m.isAccessGranted,
    kind: kindOf(m.biometricType),
  });
}

let initPromise: Promise<TelegramBiometricManager | null> | null = null;

/** Initialise Telegram's BiometricManager once; null where there is none. */
function ready(): Promise<TelegramBiometricManager | null> {
  if (initPromise) return initPromise;
  const m = manager();
  if (!m || m.isInited) return Promise.resolve(m);

  let timedOut = false;
  const attempt = new Promise<TelegramBiometricManager | null>((resolve) => {
    let settled = false;
    const finish = (value: TelegramBiometricManager | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      finish(null);
    }, BIOMETRIC_TIMEOUT_MS);
    try {
      m.init(() => finish(m));
    } catch {
      finish(null);
    }
  });
  initPromise = attempt;
  // A timed-out/failed init must not poison every later retry in this visit.
  void attempt.then((result) => {
    if (initPromise === attempt && (timedOut || !result)) initPromise = null;
  });
  return attempt;
}

/** Start: read the switch, cover the app if it is on, ask Telegram what the device can do. */
export function startBiometricLock(): () => void {
  if (typeof window === "undefined") return () => {};
  if (!loaded) {
    loaded = true;
    const enabled = readEnabled();
    // In a plain browser nothing can unlock it: never cover there.
    set({ enabled, locked: enabled && !!manager() });
  }
  void ready().then((m) => {
    if (!m) {
      set({ available: false, locked: false });
      return;
    }
    syncFrom(m);
    if (shouldFailOpen(state.enabled, m.isBiometricAvailable, m.isAccessGranted)) {
      disableBiometricLock();
      return;
    }
    if (state.locked) void unlock();
  });

  let hiddenAt: number | null = null;
  const away = () => {
    hiddenAt ??= Date.now();
  };
  const back = () => {
    const since = hiddenAt;
    hiddenAt = null;
    if (since !== null && !state.locked && shouldRelock(state.enabled, Date.now() - since)) {
      set({ locked: true, failed: false });
      void unlock();
    }
  };
  const onVisibility = () => (document.visibilityState === "hidden" ? away() : back());
  document.addEventListener("visibilitychange", onVisibility);
  const w = tg();
  const onUpdated = () => {
    const m = manager();
    if (!m) return;
    syncFrom(m);
    if (shouldFailOpen(state.enabled, m.isBiometricAvailable, m.isAccessGranted)) {
      disableBiometricLock();
    }
  };
  try {
    w?.onEvent("deactivated", away);
    w?.onEvent("activated", back);
    w?.onEvent("biometricManagerUpdated", onUpdated);
  } catch {
    /* older clients: visibilitychange only */
  }
  return () => {
    document.removeEventListener("visibilitychange", onVisibility);
    try {
      w?.offEvent("deactivated", away);
      w?.offEvent("activated", back);
      w?.offEvent("biometricManagerUpdated", onUpdated);
    } catch {
      /* ignore */
    }
  };
}

/** "error": Telegram threw, e.g. an earlier prompt it never closed blocks every new one. */
function authenticate(
  m: TelegramBiometricManager,
  reason: string,
  onLate?: (ok: boolean) => void,
): Promise<boolean | "error"> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      settled = true;
      resolve(false);
    }, BIOMETRIC_TIMEOUT_MS);
    try {
      m.authenticate({ reason }, (ok) => {
        // A slow finger after the timeout still counts.
        if (settled) return onLate?.(!!ok);
        settled = true;
        clearTimeout(timer);
        resolve(!!ok);
      });
    } catch {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve("error");
    }
  });
}

function requestAccess(m: TelegramBiometricManager, reason: string): Promise<boolean> {
  if (m.isAccessGranted) return Promise.resolve(true);
  return callbackResult<boolean>(
    (done) => m.requestAccess({ reason }, (granted) => done(!!granted)),
    false,
  );
}

function callbackResult<T>(
  invoke: (done: (value: T) => void) => void,
  timeoutValue: T,
): Promise<T> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      settled = true;
      resolve(timeoutValue);
    }, BIOMETRIC_TIMEOUT_MS);
    const finish = (value: T) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    try {
      invoke(finish);
    } catch {
      finish(timeoutValue);
    }
  });
}

let reasonText = "";
/** The line Telegram shows in its biometric prompt, in the guest's language. */
export function setBiometricReason(text: string) {
  reasonText = text;
}

let unlocking: Promise<boolean> | null = null;

/**
 * Ask for Face ID / fingerprint; uncovers the app when it passes. A tap
 * (fromTap) always asks Telegram again instead of waiting on an earlier
 * prompt: the guest cannot tap while a real prompt is up.
 */
export function unlock(fromTap = false): Promise<boolean> {
  if (unlocking && !fromTap) return unlocking;
  const attempt = (async () => {
    const m = await ready();
    if (!m) {
      set({ locked: false });
      return true;
    }
    syncFrom(m);
    if (shouldFailOpen(state.enabled, m.isBiometricAvailable, m.isAccessGranted)) {
      disableBiometricLock();
      return false;
    }
    const ok = await authenticate(
      m,
      reasonText,
      (late) => late && set({ locked: false, failed: false }),
    );
    if (ok === "error") {
      // Telegram refuses every prompt now: the cover offers switching the lock off.
      set({ available: false, failed: true });
      return false;
    }
    // A check that did not pass (or a prompt Telegram never showed) must not
    // leave the guest facing a dead button: the cover offers a way out.
    set(ok ? { locked: false, failed: false } : { failed: true });
    return ok;
  })().finally(() => {
    if (unlocking === attempt) unlocking = null;
  });
  unlocking = attempt;
  return attempt;
}

/** Switch the lock on: Telegram asks for permission, then one check to be sure it works. */
export async function enableBiometricLock(reason: string): Promise<"on" | "denied" | "failed"> {
  const m = await ready();
  if (!m || !m.isBiometricAvailable) return "failed";
  const granted = await requestAccess(m, reason);
  syncFrom(m);
  if (!granted) return "denied";
  if ((await authenticate(m, reason)) !== true) return "failed";
  writeEnabled(true);
  set({ enabled: true });
  return "on";
}

/**
 * Switch it off. The cover offers this only while the device cannot check
 * (no biometrics, permission taken back), so the guest is never locked out.
 */
export function disableBiometricLock() {
  writeEnabled(false);
  set({ enabled: false, locked: false, failed: false });
}

export function openBiometricSettings() {
  void ready().then((m) => {
    try {
      m?.openSettings();
    } catch {
      /* older clients */
    }
  });
}

export function getBioLock(): BioState {
  return state;
}

export function useBioLock(): BioState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    getBioLock,
    () => SERVER_STATE,
  );
}
