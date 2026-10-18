export type AppShellDirection = "ltr" | "rtl";
export type AppShellViewport = "compact" | "phone" | "tablet" | "desktop";
export type AppShellAsyncState = "loading" | "ready" | "error" | "disabled";

export type AppShellRuntimeInput = {
  /** Whether the Telegram WebApp SDK object was detected. */
  sdkDetected?: boolean;
  /** Whether the launch contains signed Telegram initData. */
  initDataPresent?: boolean;
};

export type AppShellRuntime = {
  mode: "telegram" | "browser";
  auth: "signed" | "anonymous";
  nativeBackButton: boolean;
  nativeMainButton: boolean;
  reason: "signed-init-data" | "sdk-without-init-data" | "no-sdk";
};

export type AppShellSafeAreaInsets = {
  top: number;
  right: number;
  bottom: number;
  left: number;
};

export type AppShellLayoutOptions = {
  viewportWidth?: number | null;
  direction?: AppShellDirection | "ar" | "en" | "ru" | string | null;
  safeArea?: Partial<AppShellSafeAreaInsets> | null;
  topBarVisible?: boolean;
  tabBarVisible?: boolean;
  ctaVisible?: boolean;
  topBarHeightPx?: number;
  tabBarHeightPx?: number;
  ctaHeightPx?: number;
  layerGapPx?: number;
};

export type AppShellLayout = {
  viewport: AppShellViewport;
  direction: AppShellDirection;
  safeArea: AppShellSafeAreaInsets;
  topBarVisible: boolean;
  tabBarVisible: boolean;
  ctaVisible: boolean;
  topBarHeightPx: number;
  tabBarHeightPx: number;
  ctaHeightPx: number;
  layerGapPx: number;
  topInsetPx: number;
  ctaBottomOffsetPx: number;
  bottomReservePx: number;
  contentBottomPaddingPx: number;
  cssVars: Record<`--${string}`, string>;
};

export type AppShellStateContract = {
  state: AppShellAsyncState;
  ariaBusy: boolean;
  ariaLive: "off" | "polite" | "assertive";
  actionDisabled: boolean;
  interactive: boolean;
  showSkeleton: boolean;
  showError: boolean;
  showDisabled: boolean;
  showRetry: boolean;
};

/** The shared breakpoints used by the shell and its visual QA matrix. */
export const APP_SHELL_BREAKPOINTS = {
  phone: 360,
  tablet: 768,
  desktop: 1024,
} as const;

export const APP_SHELL_DEFAULTS = {
  topBarHeightPx: 70,
  tabBarHeightPx: 73,
  ctaHeightPx: 64,
  layerGapPx: 8,
  contentGapPx: 16,
} as const;

function finiteNonNegative(value: number | null | undefined, fallback: number, max = 512) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(0, value))
    : fallback;
}

/**
 * Normalise device insets supplied by a test/device adapter. CSS env() values
 * are still applied by the component; these numbers are the deterministic
 * browser/SSR fallback and make stacking calculations testable.
 */
export function normalizeAppShellSafeArea(
  input?: Partial<AppShellSafeAreaInsets> | null,
): AppShellSafeAreaInsets {
  return {
    top: finiteNonNegative(input?.top, 0),
    right: finiteNonNegative(input?.right, 0),
    bottom: finiteNonNegative(input?.bottom, 0),
    left: finiteNonNegative(input?.left, 0),
  };
}

/** Mobile-first when width is unknown during SSR/hydration. */
export function resolveAppShellViewport(width?: number | null): AppShellViewport {
  if (typeof width !== "number" || !Number.isFinite(width) || width < 0) return "phone";
  if (width < APP_SHELL_BREAKPOINTS.phone) return "compact";
  if (width < APP_SHELL_BREAKPOINTS.tablet) return "phone";
  if (width < APP_SHELL_BREAKPOINTS.desktop) return "tablet";
  return "desktop";
}

export function resolveAppShellDirection(
  input?: AppShellDirection | "ar" | "en" | "ru" | string | null,
): AppShellDirection {
  const normalized = typeof input === "string" ? input.toLowerCase() : "";
  return normalized === "rtl" || normalized === "ar" || normalized.startsWith("ar-")
    ? "rtl"
    : "ltr";
}

/**
 * Telegram can load the SDK without a signed launch payload (for example a
 * reply-keyboard or browser preview). Keep native affordances in that mode,
 * but never claim that the user is authenticated.
 */
export function resolveAppShellRuntime(input: AppShellRuntimeInput = {}): AppShellRuntime {
  if (!input.sdkDetected) {
    return {
      mode: "browser",
      auth: "anonymous",
      nativeBackButton: false,
      nativeMainButton: false,
      reason: "no-sdk",
    };
  }
  if (input.initDataPresent) {
    return {
      mode: "telegram",
      auth: "signed",
      nativeBackButton: true,
      nativeMainButton: true,
      reason: "signed-init-data",
    };
  }
  return {
    mode: "telegram",
    auth: "anonymous",
    nativeBackButton: true,
    nativeMainButton: true,
    reason: "sdk-without-init-data",
  };
}

/**
 * Convert a screen state into one contract shared by loading/error/disabled
 * views and primary actions. Error retry is the only action allowed while an
 * error state is displayed; callers provide the localized retry control.
 */
export function resolveAppShellState(
  state: AppShellAsyncState,
  options: { retryAvailable?: boolean } = {},
): AppShellStateContract {
  switch (state) {
    case "loading":
      return {
        state,
        ariaBusy: true,
        ariaLive: "polite",
        actionDisabled: true,
        interactive: false,
        showSkeleton: true,
        showError: false,
        showDisabled: false,
        showRetry: false,
      };
    case "error":
      return {
        state,
        ariaBusy: false,
        ariaLive: "assertive",
        actionDisabled: true,
        interactive: false,
        showSkeleton: false,
        showError: true,
        showDisabled: false,
        showRetry: options.retryAvailable === true,
      };
    case "disabled":
      return {
        state,
        ariaBusy: false,
        ariaLive: "off",
        actionDisabled: true,
        interactive: false,
        showSkeleton: false,
        showError: false,
        showDisabled: true,
        showRetry: false,
      };
    case "ready":
      return {
        state,
        ariaBusy: false,
        ariaLive: "off",
        actionDisabled: false,
        interactive: true,
        showSkeleton: false,
        showError: false,
        showDisabled: false,
        showRetry: false,
      };
  }
}

/**
 * Calculate the fixed-layer stack. The CTA always sits above the tab bar and
 * safe area; content reserves the sum so a focused field or last card cannot
 * hide underneath either layer.
 */
export function resolveAppShellLayout(options: AppShellLayoutOptions = {}): AppShellLayout {
  const viewport = resolveAppShellViewport(options.viewportWidth);
  const safeArea = normalizeAppShellSafeArea(options.safeArea);
  const topBarVisible = options.topBarVisible !== false;
  const tabBarVisible = options.tabBarVisible ?? viewport !== "desktop";
  const ctaVisible = options.ctaVisible !== false;
  const topBarHeightPx = finiteNonNegative(
    options.topBarHeightPx,
    APP_SHELL_DEFAULTS.topBarHeightPx,
  );
  const tabBarHeightPx = finiteNonNegative(
    options.tabBarHeightPx,
    APP_SHELL_DEFAULTS.tabBarHeightPx,
  );
  const ctaHeightPx = finiteNonNegative(options.ctaHeightPx, APP_SHELL_DEFAULTS.ctaHeightPx);
  const layerGapPx = finiteNonNegative(options.layerGapPx, APP_SHELL_DEFAULTS.layerGapPx, 96);
  const topInsetPx = safeArea.top + (topBarVisible ? topBarHeightPx : 0);
  const ctaBottomOffsetPx =
    safeArea.bottom + (tabBarVisible ? tabBarHeightPx : 0) + (ctaVisible ? layerGapPx : 0);
  const bottomReservePx =
    safeArea.bottom +
    (tabBarVisible ? tabBarHeightPx : 0) +
    (ctaVisible ? ctaHeightPx + layerGapPx : 0);
  const contentBottomPaddingPx = bottomReservePx + APP_SHELL_DEFAULTS.contentGapPx;

  return {
    viewport,
    direction: resolveAppShellDirection(options.direction),
    safeArea,
    topBarVisible,
    tabBarVisible,
    ctaVisible,
    topBarHeightPx,
    tabBarHeightPx,
    ctaHeightPx,
    layerGapPx,
    topInsetPx,
    ctaBottomOffsetPx,
    bottomReservePx,
    contentBottomPaddingPx,
    cssVars: {
      "--app-shell-topbar-height": `${topBarHeightPx}px`,
      "--app-shell-topbar-reserve": `${topBarVisible ? topBarHeightPx : 0}px`,
      "--app-shell-tabbar-height": `${tabBarHeightPx}px`,
      "--app-shell-cta-height": `${ctaHeightPx}px`,
      "--app-shell-layer-gap": `${layerGapPx}px`,
      "--app-shell-safe-top": `max(${safeArea.top}px, env(safe-area-inset-top, 0px))`,
      "--app-shell-safe-right": `max(${safeArea.right}px, env(safe-area-inset-right, 0px))`,
      "--app-shell-safe-bottom": `max(${safeArea.bottom}px, env(safe-area-inset-bottom, 0px))`,
      "--app-shell-safe-left": `max(${safeArea.left}px, env(safe-area-inset-left, 0px))`,
      "--app-shell-cta-bottom": `calc(${tabBarVisible ? "var(--app-shell-tabbar-height) + " : ""}var(--app-shell-safe-bottom)${ctaVisible ? " + var(--app-shell-layer-gap)" : ""})`,
      "--app-shell-bottom-reserve": `calc(var(--app-shell-safe-bottom)${tabBarVisible ? " + var(--app-shell-tabbar-height)" : ""}${ctaVisible ? " + var(--app-shell-cta-height) + var(--app-shell-layer-gap)" : ""})`,
      "--app-shell-content-bottom": `calc(var(--app-shell-bottom-reserve) + ${APP_SHELL_DEFAULTS.contentGapPx}px)`,
    },
  };
}
