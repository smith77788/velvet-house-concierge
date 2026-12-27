import { useEffect, useRef, useSyncExternalStore } from "react";
import type { ConciergeBrief } from "./concierge-brief";

// Minimal typing of the Telegram WebApp API surface we use.
// Full API: https://core.telegram.org/bots/webapps
type ThemeParams = Record<string, string>;

export type TelegramUser = {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  language_code?: string;
  photo_url?: string;
  /** Whether the bot may write to this user (they started it or allowed it). */
  allows_write_to_pm?: boolean;
};

type WebAppButton = {
  text: string;
  isVisible: boolean;
  isActive: boolean;
  show: () => void;
  hide: () => void;
  enable: () => void;
  disable: () => void;
  setText: (t: string) => void;
  setParams: (p: Record<string, unknown>) => void;
  onClick: (cb: () => void) => void;
  offClick: (cb: () => void) => void;
  showProgress?: (leaveActive?: boolean) => void;
  hideProgress?: () => void;
};

type BackButton = {
  isVisible: boolean;
  show: () => void;
  hide: () => void;
  onClick: (cb: () => void) => void;
  offClick: (cb: () => void) => void;
};

/** Bot API 7.2+: the device's Face ID / fingerprint, as Telegram exposes it. */
export type TelegramBiometricManager = {
  isInited: boolean;
  isBiometricAvailable: boolean;
  biometricType: "finger" | "face" | "unknown";
  isAccessRequested: boolean;
  isAccessGranted: boolean;
  init: (cb?: () => void) => void;
  requestAccess: (p: { reason?: string }, cb?: (granted: boolean) => void) => void;
  authenticate: (p: { reason?: string }, cb?: (ok: boolean, token?: string) => void) => void;
  openSettings: () => void;
};

/** Bot API 8.0+: coarse device location, after Telegram asks the guest. */
export type TelegramLocationManager = {
  isInited: boolean;
  isLocationAvailable: boolean;
  isAccessRequested: boolean;
  isAccessGranted: boolean;
  init: (cb?: () => void) => void;
  getLocation: (cb: (data: { latitude: number; longitude: number } | null) => void) => void;
  openSettings: () => void;
};

export type TelegramWebApp = {
  initData: string;
  initDataUnsafe: { user?: TelegramUser; [k: string]: unknown };
  version: string;
  platform: string;
  colorScheme: "light" | "dark";
  themeParams: ThemeParams;
  isExpanded: boolean;
  /** Bot API 8.0+: the Mini App covers the whole screen. */
  isFullscreen?: boolean;
  viewportHeight: number;
  viewportStableHeight: number;
  headerColor: string;
  backgroundColor: string;
  MainButton: WebAppButton;
  SecondaryButton?: WebAppButton;
  BackButton: BackButton;
  HapticFeedback?: {
    impactOccurred: (s: "light" | "medium" | "heavy" | "rigid" | "soft") => void;
    notificationOccurred: (t: "error" | "success" | "warning") => void;
    selectionChanged: () => void;
  };
  ready: () => void;
  expand: () => void;
  close: () => void;
  sendData: (data: string) => void;
  openLink: (url: string, opts?: { try_instant_view?: boolean }) => void;
  openTelegramLink: (url: string) => void;
  /** Bot API 6.1+: opens an invoice link; status is "paid" | "cancelled" | "failed" | "pending". */
  openInvoice?: (url: string, cb?: (status: string) => void) => void;
  setHeaderColor: (c: string) => void;
  setBackgroundColor: (c: string) => void;
  /** Bot API 7.10+: colour of the bottom bar that holds Main/SecondaryButton. */
  setBottomBarColor?: (c: string) => void;
  /** Bot API 6.2+: native confirm popup; the callback gets true on "OK". */
  showConfirm?: (message: string, cb?: (ok: boolean) => void) => void;
  /** Bot API 7.7+: stop the swipe-down gesture from minimising the Mini App. */
  disableVerticalSwipes?: () => void;
  enableVerticalSwipes?: () => void;
  enableClosingConfirmation?: () => void;
  disableClosingConfirmation?: () => void;
  CloudStorage?: {
    getItem: (key: string, cb: (err: unknown, value?: string) => void) => void;
    setItem: (key: string, value: string, cb?: (err: unknown, ok?: boolean) => void) => void;
    getItems?: (
      keys: string[],
      cb: (err: unknown, values?: Record<string, string>) => void,
    ) => void;
  };
  BiometricManager?: TelegramBiometricManager;
  LocationManager?: TelegramLocationManager;
  /** Bot API 7.8+: post a story with this picture (and a link for Premium users). */
  shareToStory?: (
    mediaUrl: string,
    params?: { text?: string; widget_link?: { url: string; name?: string } },
  ) => void;
  /**
   * Bot API 6.7+: puts «@bot <query>» into the input field — of the chat the
   * app was opened from (inline mode button), or of a chat the user picks.
   */
  switchInlineQuery?: (
    query: string,
    chooseChatTypes?: Array<"users" | "bots" | "groups" | "channels">,
  ) => void;
  isVersionAtLeast?: (v: string) => boolean;
  /** Bot API 6.9+: asks the user to let the bot write to them. */
  requestWriteAccess?: (callback?: (granted: boolean) => void) => void;
  onEvent: (e: string, cb: () => void) => void;
  offEvent: (e: string, cb: () => void) => void;
};

declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWebApp };
  }
}

export function tg(): TelegramWebApp | null {
  if (typeof window === "undefined") return null;
  return window.Telegram?.WebApp ?? null;
}

/**
 * Raw signed initData for server-side verification. Primary source is
 * WebApp.initData; as a fallback we read the launch params Telegram puts in
 * the URL hash (#tgWebAppData=…) or that telegram-web-app.js persists in
 * sessionStorage — this covers the SDK executing late or client-side routing
 * having dropped the hash before the SDK parsed it. Query-string data is not
 * accepted because it can leak through referrers and browser history.
 */
export function getInitData(): string {
  if (typeof window === "undefined") return "";
  const webApp = tg();
  const fromSdk = webApp?.initData;
  if (fromSdk) return fromSdk;
  // URL/sessionStorage fallbacks are launch plumbing, not a browser login
  // mechanism. Only trust them when the SDK identifies a real Telegram client;
  // otherwise a normal page could replay data injected into its URL/storage.
  if (!webApp || !webApp.platform || webApp.platform === "unknown") return "";
  try {
    // Preserve the raw signed hash value until the SDK is ready.
    for (const source of [window.location.hash]) {
      const params = source.replace(/^[#?]/, "");
      const v = params ? new URLSearchParams(params).get("tgWebAppData") : null;
      if (v) return v;
    }
  } catch {
    /* ignore */
  }
  try {
    const raw = window.sessionStorage.getItem("__telegram__initParams");
    if (raw && raw.length <= 32_768) {
      try {
        const parsed = JSON.parse(raw) as Record<string, unknown> | string;
        const v = typeof parsed === "string" ? parsed : parsed?.tgWebAppData;
        if (typeof v === "string" && v) return v;
      } catch {
        const v = new URLSearchParams(raw.replace(/^[#?]/, "")).get("tgWebAppData");
        if (v) return v;
      }
    }
  } catch {
    /* ignore */
  }
  return "";
}

/**
 * Wait (briefly) for telegram-web-app.js to execute and for initData to be
 * populated. Resolves with the initData, or "" after timeoutMs.
 */
export function waitForInitData(timeoutMs = 3000, stepMs = 100): Promise<string> {
  if (typeof window === "undefined") return Promise.resolve("");
  // A normal browser cannot become authenticated later in this lifecycle.
  // Do not make public pages wait several seconds for a Telegram SDK that is
  // not present; only a real Telegram WebApp may be initialized lazily.
  const webApp = tg();
  if (!webApp || !webApp.platform || webApp.platform === "unknown") return Promise.resolve("");
  const now = getInitData();
  if (now) return Promise.resolve(now);
  // The SDK fills initData while it constructs WebApp, so once it exists an
  // empty value means this launch carries no signed data (e.g. a reply-keyboard
  // button). Re-check briefly for the URL/session fallback instead of making
  // the guest stare at a skeleton for the whole timeout.
  timeoutMs = Math.min(timeoutMs, 600);
  return new Promise((resolve) => {
    const started = Date.now();
    const timer = window.setInterval(() => {
      const v = getInitData();
      if (v || Date.now() - started >= timeoutMs) {
        window.clearInterval(timer);
        resolve(v);
      }
    }, stepMs);
  });
}

/** How the page is running — used to explain an empty initData. */
export function launchContext(): "no_sdk" | "browser" | "telegram" {
  const w = tg();
  if (!w) return "no_sdk";
  if (!w.platform || w.platform === "unknown") return "browser";
  return "telegram";
}

/** True when running inside the real Telegram client (not a plain browser). */
export function isTelegram(): boolean {
  const w = tg();
  // A browser can have the SDK loaded without Telegram launch data. Such a
  // page cannot authenticate server actions or create a user-bound invoice.
  return !!w && typeof w.initData === "string" && w.initData.length > 0 && w.platform !== "unknown";
}

// Brand ground tone: matches the page so the Telegram header never flashes light.
const PAPER = "#111318";

// Native MainButton in the site's primary-button colours (champagne on onyx),
// not the guest's Telegram theme (often blue on white).
const BUTTON_COLOR = "#c4a56b";
const BUTTON_TEXT = "#111318";

// A screen that must not look like the app (the privacy cover) holds its own
// tone here, so a repaint after a theme change cannot give it away.
let chromeTone: string | null = null;

/** Hold Telegram's chrome in `tone` until called again with null. */
export function setChromeTone(tone: string | null) {
  chromeTone = tone;
  applyBrandChrome();
}

/**
 * Paint Telegram's native chrome (header, background, bottom bar) in the brand
 * tone. Each call is guarded on its own: older clients reject some of them
 * (hex colours need 6.1+, the bottom bar 7.10+), and one rejection must not
 * skip the rest.
 */
export function applyBrandChrome() {
  const w = tg();
  if (!w) return;
  const tone = chromeTone ?? PAPER;
  const calls: [string, () => void][] = [
    ["6.1", () => w.setHeaderColor(tone)],
    ["6.1", () => w.setBackgroundColor(tone)],
    ["7.10", () => w.setBottomBarColor?.(tone)],
  ];
  for (const [v, call] of calls) {
    if (!w.isVersionAtLeast?.(v)) continue;
    try {
      call();
    } catch {
      /* older clients */
    }
  }
}

let fullscreenSync: (() => void) | null = null;

/**
 * Mark <html data-tg-fullscreen> while the Mini App runs fullscreen (launched
 * so from BotFather or a ?mode=fullscreen link): styles.css then reserves room
 * for Telegram's overlaid controls from the SDK's --tg-*-safe-area-inset-*
 * variables. Registered once; the attribute follows fullscreenChanged.
 */
function trackFullscreen(w: TelegramWebApp) {
  if (fullscreenSync) return;
  fullscreenSync = () =>
    document.documentElement.toggleAttribute("data-tg-fullscreen", w.isFullscreen === true);
  fullscreenSync();
  try {
    w.onEvent("fullscreenChanged", fullscreenSync);
  } catch {
    /* older clients never go fullscreen */
  }
}

let themeTracked = false;

/**
 * Some clients repaint the header and background in the guest's Telegram theme
 * when it changes (night mode at sunset): paint the brand tone back on.
 */
function trackTheme(w: TelegramWebApp) {
  if (themeTracked) return;
  themeTracked = true;
  try {
    w.onEvent("themeChanged", applyBrandChrome);
  } catch {
    /* older clients */
  }
}

/**
 * Report Telegram's own minimise/restore (Bot API 8.0 "deactivated" and
 * "activated") as focus changes: a minimised Mini App can stay "visible" to
 * the page, so without this a guest coming back would look at stale chats and
 * request states until the next poll. `undefined` hands focus back to the
 * page's visibility once the app is restored.
 */
export function onTelegramFocus(setFocused: (focused: boolean | undefined) => void): () => void {
  const w = tg();
  if (!w) return () => {};
  const off = () => setFocused(false);
  const on = () => setFocused(undefined);
  try {
    w.onEvent("deactivated", off);
    w.onEvent("activated", on);
  } catch {
    return () => {};
  }
  return () => {
    try {
      w.offEvent("deactivated", off);
      w.offEvent("activated", on);
    } catch {
      /* ignore */
    }
  };
}

/** Initialise the WebApp: expand, brand colors, native link handling. */
export function initTelegram() {
  const w = tg();
  if (!w) return;
  try {
    w.ready();
    w.expand();
  } catch {
    /* ignore */
  }
  applyBrandChrome();
  trackFullscreen(w);
  trackTheme(w);
  interceptExternalLinks();
}

// Hosts whose links Telegram opens natively (a chat, a channel, an invoice).
// openTelegramLink accepts t.me only, so the old aliases are rewritten to it.
const TG_HOSTS = new Set(["t.me", "www.t.me", "telegram.me", "www.telegram.me"]);

/**
 * Open a link the way the current client expects. Inside Telegram, t.me links
 * go through openTelegramLink (stays in the app) and http(s) links through
 * openLink; both throw on any other scheme, so mailto:/tel: are opened by
 * navigation. In a plain browser (where telegram-web-app.js is loaded too but
 * cannot open anything natively) web links open in a new tab.
 *
 * The native route is chosen by the client, not by signed launch data: a Mini
 * App opened from a reply-keyboard button has no initData, yet window.open
 * there leaves the guest in a bare webview with no way back to the app.
 */
export function openExternal(url: string) {
  let parsed: URL;
  try {
    parsed = new URL(url, window.location.href);
  } catch {
    return;
  }
  const web = parsed.protocol === "https:" || parsed.protocol === "http:";
  const w = tg();
  if (w && web && launchContext() === "telegram") {
    try {
      if (TG_HOSTS.has(parsed.hostname.toLowerCase())) {
        parsed.protocol = "https:";
        parsed.hostname = "t.me";
        w.openTelegramLink(parsed.href);
      } else w.openLink(parsed.href);
      return;
    } catch {
      /* fall back to the browser below */
    }
  }
  if (web) window.open(parsed.href, "_blank", "noopener");
  else window.location.href = parsed.href;
}

/**
 * The link a click inside the Mini App should hand to openExternal, or null to
 * let the browser follow it: a t.me link, another site, or a page meant for a
 * new tab. In-app routes, downloads, mailto:/tel: and clicks a handler already
 * took care of keep their default behaviour.
 */
export function externalLinkTarget(e: MouseEvent, origin: string): string | null {
  if (e.defaultPrevented || e.button !== 0) return null;
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return null;
  const target = e.target as Element | null;
  const el = typeof target?.closest === "function" ? target.closest("a[href]") : null;
  if (!el || el.hasAttribute("download")) return null;
  const raw = el.getAttribute("href") ?? "";
  if (!raw || raw.startsWith("#")) return null;
  let url: URL;
  try {
    url = new URL(raw, origin);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const newTab = (el.getAttribute("target") ?? "").toLowerCase() === "_blank";
  if (url.origin === origin && !TG_HOSTS.has(url.hostname.toLowerCase()) && !newTab) return null;
  return url.href;
}

let linksIntercepted = false;

/**
 * Inside Telegram, route plain <a> clicks to other sites and t.me through the
 * native openers. A bare link there either navigates the Mini App itself away
 * (the guest loses the app and its Back button) or does nothing at all for
 * target="_blank". Registered once; runs after React's handlers, so a link
 * whose onClick already prevented the default is left alone.
 */
export function interceptExternalLinks() {
  if (linksIntercepted || typeof document === "undefined") return;
  if (launchContext() !== "telegram") return;
  linksIntercepted = true;
  document.addEventListener("click", (e) => {
    const href = externalLinkTarget(e, window.location.origin);
    if (!href) return;
    e.preventDefault();
    openExternal(href);
  });
}

// Telegram shows one popup at a time and throws on a second; its text is
// capped at 256 characters.
const POPUP_MESSAGE_MAX = 256;
let popupOpen = false;

function popupMessage(text: string): string {
  if (text.length <= POPUP_MESSAGE_MAX) return text;
  let out = "";
  for (const ch of text) {
    if (out.length + ch.length > POPUP_MESSAGE_MAX - 1) break;
    out += ch;
  }
  return out.trimEnd() + "…";
}

/**
 * Ask a yes/no question. Inside the Telegram client the native popup is used
 * (window.confirm is blocked or looks foreign in some clients); everywhere
 * else, or if the popup cannot open, it falls back to window.confirm. A second
 * question while the first popup is still open (a double tap on "Delete")
 * resolves false instead of stacking a foreign browser dialog on top.
 */
export function confirmAction(message: string): Promise<boolean> {
  const w = tg();
  if (typeof window === "undefined") return Promise.resolve(false);
  const show = w?.showConfirm;
  if (show && launchContext() === "telegram" && w.isVersionAtLeast?.("6.2")) {
    if (popupOpen) return Promise.resolve(false);
    return new Promise((resolve) => {
      popupOpen = true;
      try {
        show.call(w, popupMessage(message), (ok) => {
          popupOpen = false;
          resolve(!!ok);
        });
      } catch {
        // The client refused the popup: use the browser dialog.
        popupOpen = false;
        resolve(window.confirm(message));
      }
    });
  }
  return Promise.resolve(window.confirm(message));
}

let invoiceOpen = false;

/** True while a Telegram Stars invoice opened by openInvoice is on screen. */
export function invoiceIsOpen(): boolean {
  return invoiceOpen;
}

/**
 * Open a Stars invoice once. Returns false when another invoice is still on
 * screen (a double tap: Telegram would throw) or this client cannot open one;
 * `onStatus` gets "paid" | "cancelled" | "failed" | "pending" when it closes.
 * Throws only if the client rejects the link itself, as before.
 */
export function openInvoice(url: string, onStatus: (status: string) => void): boolean {
  const w = tg();
  // A plain browser has the SDK too, but nothing there would ever close the
  // sheet: the guard would stay up for good.
  if (!w?.openInvoice || invoiceOpen || launchContext() !== "telegram") return false;
  invoiceOpen = true;
  try {
    w.openInvoice(url, (status) => {
      invoiceOpen = false;
      onStatus(status);
    });
    return true;
  } catch (e) {
    invoiceOpen = false;
    throw e;
  }
}

const HAPTIC_PREFERENCE_KEY = "vh:preference:haptic";

export function hapticEnabled(): boolean {
  if (typeof window === "undefined") return true;
  try {
    return window.localStorage.getItem(HAPTIC_PREFERENCE_KEY) !== "off";
  } catch {
    return true;
  }
}

export function setHapticEnabled(enabled: boolean) {
  if (typeof window === "undefined") return;
  try {
    if (enabled) window.localStorage.removeItem(HAPTIC_PREFERENCE_KEY);
    else window.localStorage.setItem(HAPTIC_PREFERENCE_KEY, "off");
  } catch {
    /* private mode */
  }
}

export const haptic = {
  tap() {
    if (!hapticEnabled()) return;
    tg()?.HapticFeedback?.impactOccurred("light");
  },
  success() {
    if (!hapticEnabled()) return;
    tg()?.HapticFeedback?.notificationOccurred("success");
  },
  error() {
    if (!hapticEnabled()) return;
    tg()?.HapticFeedback?.notificationOccurred("error");
  },
  select() {
    if (!hapticEnabled()) return;
    tg()?.HapticFeedback?.selectionChanged();
  },
  /** A heavy thud: a door swinging open, a lock giving way. */
  heavy() {
    if (!hapticEnabled()) return;
    tg()?.HapticFeedback?.impactOccurred("heavy");
  },
};

// A full-screen overlay (the 18+ gate, the privacy cover) hides the native
// MainButton: it lives outside the DOM, so `inert` on the page cannot stop it,
// and a first-time guest opening a shared profile must not send a request past
// the gate. Each overlay blocks under its own reason, so one closing does not
// bring the button back over another.
const mainButtonBlocks = new Set<string>();
let mainButtonBlocked = false;
const mainButtonBlockListeners = new Set<() => void>();

export function setMainButtonBlocked(blocked: boolean, reason = "gate") {
  if (blocked) mainButtonBlocks.add(reason);
  else mainButtonBlocks.delete(reason);
  const next = mainButtonBlocks.size > 0;
  if (next === mainButtonBlocked) return;
  mainButtonBlocked = next;
  for (const listener of mainButtonBlockListeners) listener();
}

function useMainButtonBlocked(): boolean {
  return useSyncExternalStore(
    (listener) => {
      mainButtonBlockListeners.add(listener);
      return () => mainButtonBlockListeners.delete(listener);
    },
    () => mainButtonBlocked,
    () => false,
  );
}

const MAIN_BUTTON_MAX = 64;

/**
 * A label Telegram accepts: trimmed, never empty, at most 64 UTF-16 units (the
 * SDK checks String#length). Cut on whole characters, so an emoji is never split.
 */
export function mainButtonLabel(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= MAIN_BUTTON_MAX) return clean;
  let out = "";
  for (const ch of clean) {
    if (out.length + ch.length > MAIN_BUTTON_MAX - 1) break;
    out += ch;
  }
  return out.trimEnd() + "…";
}

/**
 * Drive the native Telegram MainButton. Renders nothing; controls the button
 * for the lifetime of the calling component.
 */
export function useMainButton(
  text: string,
  onClick: () => void,
  opts: { visible?: boolean; active?: boolean; progress?: boolean } = {},
) {
  const { active = true, progress = false } = opts;
  const blocked = useMainButtonBlocked();
  const visible = (opts.visible ?? true) && !blocked;
  const cbRef = useRef(onClick);
  cbRef.current = onClick;

  useEffect(() => {
    const w = tg();
    if (!w) return;
    const mb = w.MainButton;
    const handler = () => cbRef.current();
    try {
      mb.setParams({ color: BUTTON_COLOR, text_color: BUTTON_TEXT });
    } catch {
      /* older clients keep the theme colour */
    }
    // Telegram throws on an empty label or one over 64 characters, and a throw
    // here would take the whole screen down with it.
    const label = mainButtonLabel(text);
    if (label) mb.setText(label);
    mb.onClick(handler);
    if (visible && label) mb.show();
    else mb.hide();
    if (active) mb.enable();
    else mb.disable();
    return () => {
      mb.offClick(handler);
      mb.hide();
    };
  }, [text, visible, active]);

  useEffect(() => {
    const w = tg();
    if (!w) return;
    if (progress) w.MainButton.showProgress?.();
    else w.MainButton.hideProgress?.();
  }, [progress]);
}

/**
 * Ask before closing the Mini App only while `active` (e.g. a half-filled
 * form), so plain browsing closes without a prompt.
 */
export function useClosingConfirmation(active: boolean) {
  useEffect(() => {
    const w = tg();
    if (!w || !active) return;
    try {
      w.enableClosingConfirmation?.();
    } catch {
      /* older clients */
    }
    return () => {
      try {
        w.disableClosingConfirmation?.();
      } catch {
        /* older clients */
      }
    };
  }, [active]);
}

// Screens and overlays stack their back handlers: a photo viewer opened over a
// profile takes Telegram's BackButton while it is open, and closing it hands
// the button back to the profile instead of hiding it.
const backStack: { current: () => void }[] = [];
let backNative: (() => void) | null = null;

function syncBackButton() {
  const w = tg();
  if (!w) return;
  if (backStack.length > 0 && !backNative) {
    backNative = () => {
      const top = backStack[backStack.length - 1];
      if (!top) return;
      haptic.tap();
      top.current();
    };
    w.BackButton.onClick(backNative);
    w.BackButton.show();
  } else if (backStack.length === 0 && backNative) {
    w.BackButton.offClick(backNative);
    backNative = null;
    w.BackButton.hide();
  }
}

/**
 * Drive the native Telegram BackButton while `active`; the most recently
 * mounted caller wins and the button hides once nobody needs it.
 */
export function useBackButton(onClick: () => void, active = true) {
  const cbRef = useRef(onClick);
  cbRef.current = onClick;
  useEffect(() => {
    if (!active || !tg()) return;
    const entry = {
      current: () => cbRef.current(),
    };
    backStack.push(entry);
    syncBackButton();
    return () => {
      const i = backStack.indexOf(entry);
      if (i >= 0) backStack.splice(i, 1);
      syncBackButton();
    };
  }, [active]);
}

// Several surfaces can hold the lock at once (a filter sheet, then the photo
// viewer): swipes come back only when the last of them lets go.
let swipeLocks = 0;

function syncVerticalSwipes(w: TelegramWebApp) {
  try {
    if (swipeLocks > 0) w.disableVerticalSwipes?.();
    else w.enableVerticalSwipes?.();
  } catch {
    /* older clients */
  }
}

/** Keep Telegram's swipe-to-minimise off while `active` (own swipe gestures). */
export function useVerticalSwipesLock(active: boolean) {
  useEffect(() => {
    const w = tg();
    if (!w || !active || !w.isVersionAtLeast?.("7.7")) return;
    swipeLocks++;
    syncVerticalSwipes(w);
    return () => {
      swipeLocks = Math.max(0, swipeLocks - 1);
      syncVerticalSwipes(w);
    };
  }, [active]);
}

export type InquiryPayload = {
  type: "inquiry";
  /** Stable per-composer retry key; never shown to the guest or managers. */
  idempotencyKey?: string;
  profileId?: string | null;
  profileName?: string | null;
  name: string;
  city: string;
  date?: string;
  duration?: string;
  language?: string;
  method: string;
  contact: string;
  notes?: string;
  brief?: ConciergeBrief | null;
  locale: string;
};

/** Small synchronous hash for a client retry token; no contact data is stored. */
export function inquiryPayloadKey(payload: InquiryPayload): string {
  const canonical = [
    payload.profileId ?? "",
    payload.profileName ?? "",
    payload.name,
    payload.city,
    payload.date ?? "",
    payload.duration ?? "",
    payload.language ?? "",
    payload.method,
    payload.contact,
    payload.notes ?? "",
    JSON.stringify(payload.brief ?? null),
    payload.locale,
  ]
    .map((value) => value.trim().normalize("NFKC").toLocaleLowerCase("en-US"))
    .join("\u001f");
  let hash = 2166136261;
  for (const byte of new TextEncoder().encode(canonical)) {
    hash ^= byte;
    hash = Math.imul(hash, 16777619);
  }
  return `composer:${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

const TELEGRAM_SEND_DATA_LIMIT = 4096;

function utf8Bytes(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

/** Serialize sendData without exceeding Telegram's byte (not character) cap. */
export function serializeInquiry(payload: InquiryPayload): string | null {
  const encode = (value: InquiryPayload) => JSON.stringify(value);
  const fits = (value: InquiryPayload) => {
    const json = encode(value);
    return utf8Bytes(json) <= TELEGRAM_SEND_DATA_LIMIT ? json : null;
  };

  const full = fits(payload);
  if (full) return full;

  // Notes are the only large free-form field. Trim by Unicode code points so
  // an emoji is never split in half, while retaining as much of the message
  // as Telegram's 4096-byte limit allows.
  const notes = Array.from(payload.notes ?? "");
  let low = 0;
  let high = notes.length;
  let best: string | null = null;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const candidate = fits({ ...payload, notes: notes.slice(0, mid).join("") });
    if (candidate) {
      best = candidate;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return best;
}

/**
 * @deprecated The inquiry form must not use this transport. Uses Telegram
 * WebApp.sendData, which delivers a
 * service message to the bot and closes the Mini App. sendData only works when
 * the Mini App was opened from a reply-keyboard button (see /bot/README.md).
 * Kept only for legacy integrations that explicitly opt into that one-shot
 * Telegram protocol; it is not a reliable fallback for server actions.
 */
export function sendInquiry(payload: InquiryPayload): boolean {
  const w = tg();
  if (!w || typeof w.sendData !== "function") return false;
  // Signed initData means an inline/menu-button launch, where Telegram drops
  // sendData silently: claiming success there would lose the lead.
  if (w.initData) return false;
  try {
    const json = serializeInquiry(payload);
    if (!json) return false;
    w.sendData(json);
    return true;
  } catch {
    return false;
  }
}

/**
 * Make sure the bot may write to this guest before they send a request.
 * A guest who opened the Mini App from a link, but never pressed «Start» in
 * the bot, is unknown to the bot: every reply then fails with «chat not
 * found» although the guest sees a chat with the bot. Telegram's own prompt
 * fixes that in one tap. Resolves true when the bot can write, false when
 * the guest declined, null outside Telegram or on an old client.
 */
const writeAccessPending = new WeakMap<
  TelegramWebApp,
  { userId: number; result: Promise<boolean | null> }
>();
const writeAccessAskedOnEntry = new WeakMap<TelegramWebApp, number>();
const writeAccessGranted = new WeakMap<TelegramWebApp, number>();

// A guest who said «no» is not asked again on entry for a few days; pressing
// Submit still asks, because then a reply is what they want.
const WRITE_DECLINED_KEY = "vh:write-access-declined";
const WRITE_ASK_AGAIN_MS = 3 * 24 * 60 * 60 * 1000;

function declinedRecently(userId: number): boolean {
  try {
    const [id, at] = (window.localStorage?.getItem(WRITE_DECLINED_KEY) ?? "").split(":");
    return Number(id) === userId && Date.now() - Number(at) < WRITE_ASK_AGAIN_MS;
  } catch {
    return false;
  }
}

function rememberEntryAnswer(userId: number, granted: boolean | null): void {
  try {
    if (granted === false)
      window.localStorage?.setItem(WRITE_DECLINED_KEY, `${userId}:${Date.now()}`);
    else if (granted) window.localStorage?.removeItem(WRITE_DECLINED_KEY);
  } catch {
    /* storage blocked: ask again next launch */
  }
}

/** An app entry asks once; pressing Submit may explicitly retry after refusal. */
export function requestReplyPermissionOnEntry(): void {
  const w = tg();
  const user = w?.initDataUnsafe?.user;
  if (!w || !getInitData() || !user || writeAccessAskedOnEntry.get(w) === user.id) return;
  writeAccessAskedOnEntry.set(w, user.id);
  if (declinedRecently(user.id)) return;
  void ensureBotCanWrite().then((granted) => rememberEntryAnswer(user.id, granted));
}

export function ensureBotCanWrite(timeoutMs = 60_000): Promise<boolean | null> {
  const w = tg();
  const user = w?.initDataUnsafe?.user;
  if (!w || !user) return Promise.resolve(null);
  if (user.allows_write_to_pm || writeAccessGranted.get(w) === user.id)
    return Promise.resolve(true);
  if (typeof w.requestWriteAccess !== "function" || !w.isVersionAtLeast?.("6.9"))
    return Promise.resolve(null);
  const pending = writeAccessPending.get(w);
  if (pending?.userId === user.id) return pending.result;

  const result = new Promise<boolean | null>((resolve) => {
    let settled = false;
    const finish = (granted: boolean | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const current = tg() === w && w.initDataUnsafe.user?.id === user.id;
      if (granted && current) writeAccessGranted.set(w, user.id);
      resolve(current ? granted : null);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    try {
      w.requestWriteAccess!((granted) => finish(granted === true));
    } catch {
      finish(null);
    }
  });
  writeAccessPending.set(w, { userId: user.id, result });
  void result.then(() => {
    if (writeAccessPending.get(w)?.result === result) writeAccessPending.delete(w);
  });
  return result;
}

export function getTelegramUser(): TelegramUser | undefined {
  return tg()?.initDataUnsafe?.user;
}
