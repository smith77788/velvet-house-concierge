import { describe, expect, it } from "vitest";
import {
  APP_SHELL_DEFAULTS,
  normalizeAppShellSafeArea,
  resolveAppShellDirection,
  resolveAppShellLayout,
  resolveAppShellRuntime,
  resolveAppShellState,
  resolveAppShellViewport,
} from "./app-shell";

describe("app-first shell contract", () => {
  it("uses the agreed viewport tiers and mobile-first SSR fallback", () => {
    expect(resolveAppShellViewport()).toBe("phone");
    expect(resolveAppShellViewport(359)).toBe("compact");
    expect(resolveAppShellViewport(360)).toBe("phone");
    expect(resolveAppShellViewport(412)).toBe("phone");
    expect(resolveAppShellViewport(768)).toBe("tablet");
    expect(resolveAppShellViewport(1440)).toBe("desktop");
  });

  it("normalizes hostile or missing safe-area measurements", () => {
    expect(
      normalizeAppShellSafeArea({ top: 12, right: -4, bottom: Number.POSITIVE_INFINITY }),
    ).toEqual({ top: 12, right: 0, bottom: 0, left: 0 });
    expect(normalizeAppShellSafeArea({ left: 600 })).toEqual({
      top: 0,
      right: 0,
      bottom: 0,
      left: 512,
    });
  });

  it("keeps Telegram native controls without treating an unsigned launch as signed", () => {
    expect(resolveAppShellRuntime()).toMatchObject({
      mode: "browser",
      auth: "anonymous",
      nativeBackButton: false,
      nativeMainButton: false,
    });
    expect(resolveAppShellRuntime({ sdkDetected: true })).toMatchObject({
      mode: "telegram",
      auth: "anonymous",
      reason: "sdk-without-init-data",
    });
    expect(resolveAppShellRuntime({ sdkDetected: true, initDataPresent: true })).toMatchObject({
      mode: "telegram",
      auth: "signed",
      reason: "signed-init-data",
    });
  });

  it("maps Arabic and locale direction consistently", () => {
    expect(resolveAppShellDirection("ar")).toBe("rtl");
    expect(resolveAppShellDirection("ar-AE")).toBe("rtl");
    expect(resolveAppShellDirection("AR-ae")).toBe("rtl");
    expect(resolveAppShellDirection("RTL")).toBe("rtl");
    expect(resolveAppShellDirection("en")).toBe("ltr");
    expect(resolveAppShellDirection("rtl")).toBe("rtl");
  });

  it("reserves CTA above the tab bar and both above the safe area", () => {
    const layout = resolveAppShellLayout({
      viewportWidth: 390,
      safeArea: { top: 24, bottom: 12 },
      topBarVisible: true,
      tabBarVisible: true,
      ctaVisible: true,
    });
    expect(layout.topInsetPx).toBe(24 + APP_SHELL_DEFAULTS.topBarHeightPx);
    expect(layout.ctaBottomOffsetPx).toBe(
      12 + APP_SHELL_DEFAULTS.tabBarHeightPx + APP_SHELL_DEFAULTS.layerGapPx,
    );
    expect(layout.bottomReservePx).toBe(
      12 +
        APP_SHELL_DEFAULTS.tabBarHeightPx +
        APP_SHELL_DEFAULTS.ctaHeightPx +
        APP_SHELL_DEFAULTS.layerGapPx,
    );
    expect(layout.contentBottomPaddingPx).toBe(layout.bottomReservePx + 16);
    expect(layout.cssVars["--app-shell-safe-bottom"]).toContain("env(safe-area-inset-bottom");
    expect(layout.cssVars["--app-shell-cta-bottom"]).toContain("--app-shell-tabbar-height");
  });

  it("does not reserve a mobile tab bar on desktop", () => {
    const layout = resolveAppShellLayout({ viewportWidth: 1440, ctaVisible: true });
    expect(layout.viewport).toBe("desktop");
    expect(layout.tabBarVisible).toBe(false);
    expect(layout.ctaBottomOffsetPx).toBe(APP_SHELL_DEFAULTS.layerGapPx);
  });

  it("makes all non-ready primary actions safe by default", () => {
    expect(resolveAppShellState("loading")).toMatchObject({
      ariaBusy: true,
      actionDisabled: true,
      showSkeleton: true,
      showRetry: false,
    });
    expect(resolveAppShellState("error", { retryAvailable: true })).toMatchObject({
      actionDisabled: true,
      showError: true,
      showRetry: true,
    });
    expect(resolveAppShellState("disabled")).toMatchObject({
      actionDisabled: true,
      interactive: false,
      showDisabled: true,
    });
    expect(resolveAppShellState("ready")).toMatchObject({
      actionDisabled: false,
      interactive: true,
    });
  });
});
