import { useEffect, useRef } from "react";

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

export type TelegramWebApp = {
  initData: string;
  initDataUnsafe: { user?: TelegramUser; [k: string]: unknown };
  version: string;
  platform: string;
  colorScheme: "light" | "dark";
  themeParams: ThemeParams;
  isExpanded: boolean;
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
  setHeaderColor: (c: string) => void;
  setBackgroundColor: (c: string) => void;
  enableClosingConfirmation?: () => void;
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

/** True when running inside the real Telegram client (not a plain browser). */
export function isTelegram(): boolean {
  const w = tg();
  return !!w && typeof w.initData === "string" && w.platform !== "unknown";
}

const ONYX = "#0a0a0b";

/** Initialise the WebApp: expand, brand colors, closing confirmation. */
export function initTelegram() {
  const w = tg();
  if (!w) return;
  try {
    w.ready();
    w.expand();
    w.setHeaderColor(ONYX);
    w.setBackgroundColor(ONYX);
    w.enableClosingConfirmation?.();
  } catch {
    /* ignore */
  }
}

export const haptic = {
  tap() {
    tg()?.HapticFeedback?.impactOccurred("light");
  },
  success() {
    tg()?.HapticFeedback?.notificationOccurred("success");
  },
  error() {
    tg()?.HapticFeedback?.notificationOccurred("error");
  },
  select() {
    tg()?.HapticFeedback?.selectionChanged();
  },
};

/**
 * Drive the native Telegram MainButton. Renders nothing; controls the button
 * for the lifetime of the calling component.
 */
export function useMainButton(
  text: string,
  onClick: () => void,
  opts: { visible?: boolean; active?: boolean; progress?: boolean } = {},
) {
  const { visible = true, active = true, progress = false } = opts;
  const cbRef = useRef(onClick);
  cbRef.current = onClick;

  useEffect(() => {
    const w = tg();
    if (!w) return;
    const mb = w.MainButton;
    const handler = () => cbRef.current();
    mb.setText(text);
    mb.onClick(handler);
    if (visible) mb.show();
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

/** Drive the native Telegram BackButton; hidden automatically on unmount. */
export function useBackButton(onClick: () => void) {
  const cbRef = useRef(onClick);
  cbRef.current = onClick;
  useEffect(() => {
    const w = tg();
    if (!w) return;
    const handler = () => cbRef.current();
    w.BackButton.onClick(handler);
    w.BackButton.show();
    return () => {
      w.BackButton.offClick(handler);
      w.BackButton.hide();
    };
  }, []);
}

export type InquiryPayload = {
  type: "inquiry";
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
  locale: string;
};

/**
 * Send an inquiry to the bot. Uses Telegram WebApp.sendData, which delivers a
 * service message to the bot and closes the Mini App. sendData only works when
 * the Mini App was opened from a reply-keyboard button (see /bot/README.md).
 * Returns false when not available so the caller can show a fallback.
 */
export function sendInquiry(payload: InquiryPayload): boolean {
  const w = tg();
  if (!w || typeof w.sendData !== "function") return false;
  try {
    const json = JSON.stringify(payload);
    // sendData is capped at 4096 bytes; trim notes defensively.
    const safe = json.length > 4096 ? JSON.stringify({ ...payload, notes: "" }) : json;
    w.sendData(safe);
    return true;
  } catch {
    return false;
  }
}

export function getTelegramUser(): TelegramUser | undefined {
  return tg()?.initDataUnsafe?.user;
}
