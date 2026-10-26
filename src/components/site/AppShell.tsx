import {
  useEffect,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  resolveAppShellDirection,
  resolveAppShellLayout,
  resolveAppShellRuntime,
  resolveAppShellState,
  type AppShellAsyncState,
  type AppShellDirection,
  type AppShellRuntime,
} from "@/lib/app-shell";
import { tg } from "@/lib/telegram";

const APP_SHELL_STYLES = `
[data-app-shell] {
  --app-shell-safe-top: env(safe-area-inset-top, 0px);
  --app-shell-safe-right: env(safe-area-inset-right, 0px);
  --app-shell-safe-bottom: env(safe-area-inset-bottom, 0px);
  --app-shell-safe-left: env(safe-area-inset-left, 0px);
  box-sizing: border-box;
  display: flex;
  min-height: 100vh;
  min-height: 100dvh;
  flex-direction: column;
  overflow-x: clip;
  direction: var(--app-shell-direction, ltr);
  background: var(--paper, #111318);
  color: var(--ink, #f3efe7);
}

[data-app-shell] *,
[data-app-shell] *::before,
[data-app-shell] *::after {
  box-sizing: border-box;
}

[data-app-shell-topbar] {
  position: sticky;
  top: 0;
  z-index: 40;
  min-height: calc(var(--app-shell-topbar-reserve) + var(--app-shell-safe-top));
  padding-top: var(--app-shell-safe-top);
  background: color-mix(in srgb, var(--paper, #111318) 96%, transparent);
  border-bottom: 1px solid var(--line, rgb(255 255 255 / 0.12));
  backdrop-filter: blur(18px);
}

/* Focused only by the skip link: no ring around the whole page. */
[data-app-shell-main]:focus {
  outline: none;
}

[data-app-shell-main] {
  flex: 1 1 auto;
  min-height: max(
    calc(100dvh - var(--app-shell-topbar-reserve) - var(--app-shell-safe-top)),
    0px
  );
  padding-inline-start: max(1rem, var(--app-shell-safe-left));
  padding-inline-end: max(1rem, var(--app-shell-safe-right));
  padding-bottom: var(--app-shell-content-bottom);
}

[data-app-shell-cta] {
  position: fixed;
  inset-inline: 0;
  bottom: var(--app-shell-cta-bottom);
  z-index: 50;
  display: flex;
  justify-content: center;
  padding-inline-start: max(1rem, var(--app-shell-safe-left));
  padding-inline-end: max(1rem, var(--app-shell-safe-right));
  pointer-events: none;
}

[data-app-shell-cta] > * {
  width: min(100%, 36rem);
  min-height: var(--app-shell-cta-height);
  pointer-events: auto;
}

[data-app-shell-bottom] {
  position: fixed;
  inset-inline: 0;
  bottom: 0;
  z-index: 40;
  height: calc(var(--app-shell-tabbar-height) + var(--app-shell-safe-bottom));
  padding-inline-start: var(--app-shell-safe-left);
  padding-inline-end: var(--app-shell-safe-right);
  padding-bottom: var(--app-shell-safe-bottom);
  background: color-mix(in srgb, var(--paper, #111318) 97%, transparent);
  border-top: 1px solid var(--line, rgb(255 255 255 / 0.12));
  backdrop-filter: blur(18px);
}

[data-app-shell-bottom] > * {
  width: 100%;
  min-height: var(--app-shell-tabbar-height);
}

[data-app-shell-state] {
  min-height: min(32rem, 70dvh);
  display: grid;
  place-items: center;
  align-content: center;
  gap: 0.75rem;
  padding: 2rem 0;
  text-align: center;
}

[data-app-shell-state-message] {
  max-width: 32rem;
  color: var(--ink-muted, rgb(243 239 231 / 0.68));
}

[data-app-shell-skeleton] {
  width: min(100%, 28rem);
  height: 1rem;
  border-radius: 999px;
  background: linear-gradient(
    90deg,
    rgb(255 255 255 / 0.06),
    rgb(255 255 255 / 0.14),
    rgb(255 255 255 / 0.06)
  );
  background-size: 220% 100%;
  animation: app-shell-shimmer 1.4s ease-in-out infinite;
}

[data-app-shell-state="disabled"] [data-app-shell-disabled-content] {
  opacity: 0.58;
  pointer-events: none;
}

[data-app-shell-retry] {
  min-height: 2.75rem;
  padding: 0.625rem 1rem;
  border: 1px solid var(--brand, #c4a56b);
  border-radius: 999px;
  color: var(--ink, #f3efe7);
  background: transparent;
  cursor: pointer;
}

[data-app-shell-retry]:focus-visible,
[data-app-shell-action]:focus-visible {
  outline: 2px solid var(--brand, #c4a56b);
  outline-offset: 3px;
}

@keyframes app-shell-shimmer {
  from { background-position: 100% 0; }
  to { background-position: -100% 0; }
}

@media (max-width: 22.5rem) {
  [data-app-shell] {
    --app-shell-cta-height: 56px;
  }

  [data-app-shell-label] {
    display: none;
  }

  [data-app-shell-main] {
    padding-inline-start: max(0.75rem, var(--app-shell-safe-left));
    padding-inline-end: max(0.75rem, var(--app-shell-safe-right));
  }
}

@media (min-width: 48rem) {
  [data-app-shell-main] {
    padding-inline-start: max(2rem, var(--app-shell-safe-left));
    padding-inline-end: max(2rem, var(--app-shell-safe-right));
  }

  [data-app-shell-cta] > * {
    width: min(100%, 32rem);
  }
}

@media (min-width: 64rem) {
  [data-app-shell] {
    --app-shell-bottom-reserve: 1rem;
    --app-shell-content-bottom: 2rem;
  }

  [data-app-shell-bottom] {
    position: static;
    order: 3;
    height: auto;
    padding: 0;
    border-top: 0;
    backdrop-filter: none;
  }

  [data-app-shell-bottom] > * {
    min-height: 0;
  }

  [data-app-shell-cta] {
    position: sticky;
    order: 2;
    bottom: var(--app-shell-safe-bottom);
    padding-inline-start: max(2rem, var(--app-shell-safe-left));
    padding-inline-end: max(2rem, var(--app-shell-safe-right));
  }
}

@supports not (height: 100dvh) {
  [data-app-shell] { min-height: 100vh; }
  [data-app-shell-main] { min-height: max(calc(100vh - var(--app-shell-topbar-reserve) - var(--app-shell-safe-top)), 0px); }
  [data-app-shell-state] { min-height: 60vh; }
}

@media (prefers-reduced-motion: reduce) {
  [data-app-shell-skeleton] { animation: none; }
}
`;

export type AppShellProps = {
  children: ReactNode;
  topBar?: ReactNode;
  bottomBar?: ReactNode;
  cta?: ReactNode;
  state?: AppShellAsyncState;
  loadingContent?: ReactNode;
  errorContent?: ReactNode;
  disabledContent?: ReactNode;
  onRetry?: () => void;
  retryLabel?: string;
  loadingLabel?: string;
  errorLabel?: string;
  disabledLabel?: string;
  direction?: AppShellDirection | "ar" | "en" | "ru" | string | null;
  runtime?: AppShellRuntime;
  viewportWidth?: number;
  className?: string;
};

function useViewportWidth(override?: number) {
  const [width, setWidth] = useState<number | null>(() => override ?? null);

  useEffect(() => {
    if (override !== undefined) {
      setWidth(override);
      return;
    }
    const sync = () => setWidth(window.innerWidth);
    sync();
    window.addEventListener("resize", sync, { passive: true });
    return () => window.removeEventListener("resize", sync);
  }, [override]);

  return override ?? width;
}

function useAppShellRuntime(override?: AppShellRuntime): AppShellRuntime {
  const [runtime, setRuntime] = useState<AppShellRuntime>(
    () => override ?? resolveAppShellRuntime(),
  );

  useEffect(() => {
    if (override) {
      setRuntime(override);
      return;
    }
    const webApp = tg();
    setRuntime(
      resolveAppShellRuntime({
        sdkDetected: !!webApp,
        initDataPresent: !!webApp?.initData,
      }),
    );
  }, [override]);

  return override ?? runtime;
}

export function AppShell({
  children,
  topBar,
  bottomBar,
  cta,
  state = "ready",
  loadingContent,
  errorContent,
  disabledContent,
  onRetry,
  retryLabel = "Retry",
  loadingLabel = "Loading",
  errorLabel = "Something went wrong",
  disabledLabel = "Unavailable",
  direction,
  runtime: runtimeOverride,
  viewportWidth,
  className,
}: AppShellProps) {
  const measuredWidth = useViewportWidth(viewportWidth);
  const runtime = useAppShellRuntime(runtimeOverride);
  const layout = resolveAppShellLayout({
    viewportWidth: measuredWidth,
    direction,
    topBarVisible: !!topBar,
    tabBarVisible: bottomBar ? undefined : false,
    ctaVisible: !!cta,
  });
  const stateContract = resolveAppShellState(state, { retryAvailable: !!onRetry });
  const style = {
    ...layout.cssVars,
    "--app-shell-direction": layout.direction,
    "--app-shell-topbar-reserve": topBar ? `${layout.topBarHeightPx}px` : "0px",
  } as CSSProperties;

  return (
    <div
      data-app-shell
      data-app-shell-runtime={runtime.mode}
      data-app-shell-auth={runtime.auth}
      data-app-shell-viewport={layout.viewport}
      data-app-shell-status={state}
      dir={resolveAppShellDirection(direction)}
      className={className}
      style={style}
    >
      <style data-app-shell-styles>{APP_SHELL_STYLES}</style>
      {topBar && <div data-app-shell-topbar>{topBar}</div>}
      <main
        id="main-content"
        tabIndex={-1}
        data-app-shell-main
        aria-busy={stateContract.ariaBusy || undefined}
        aria-live={stateContract.ariaLive}
      >
        <AppShellStateBoundary
          state={state}
          loadingContent={loadingContent}
          errorContent={errorContent}
          disabledContent={disabledContent}
          onRetry={onRetry}
          retryLabel={retryLabel}
          loadingLabel={loadingLabel}
          errorLabel={errorLabel}
          disabledLabel={disabledLabel}
        >
          {children}
        </AppShellStateBoundary>
      </main>
      {cta && <AppShellCta>{cta}</AppShellCta>}
      {bottomBar && <AppShellBottomBar>{bottomBar}</AppShellBottomBar>}
    </div>
  );
}

export type AppShellStateBoundaryProps = {
  state: AppShellAsyncState;
  children: ReactNode;
  loadingContent?: ReactNode;
  errorContent?: ReactNode;
  disabledContent?: ReactNode;
  onRetry?: () => void;
  retryLabel?: string;
  loadingLabel?: string;
  errorLabel?: string;
  disabledLabel?: string;
};

export function AppShellStateBoundary({
  state,
  children,
  loadingContent,
  errorContent,
  disabledContent,
  onRetry,
  retryLabel = "Retry",
  loadingLabel = "Loading",
  errorLabel = "Something went wrong",
  disabledLabel = "Unavailable",
}: AppShellStateBoundaryProps) {
  const contract = resolveAppShellState(state, { retryAvailable: !!onRetry });
  if (contract.showSkeleton) {
    return (
      <section
        data-app-shell-state={state}
        role="status"
        aria-busy="true"
        aria-label={loadingLabel}
      >
        {loadingContent ?? <span data-app-shell-skeleton aria-hidden="true" />}
      </section>
    );
  }
  if (contract.showError) {
    return (
      <section data-app-shell-state={state} role="alert" aria-live="assertive">
        <div data-app-shell-state-message>{errorContent ?? errorLabel}</div>
        {contract.showRetry && (
          <button type="button" data-app-shell-retry onClick={onRetry}>
            {retryLabel}
          </button>
        )}
      </section>
    );
  }
  if (contract.showDisabled) {
    return (
      <section data-app-shell-state={state} aria-disabled="true" aria-label={disabledLabel}>
        <div data-app-shell-disabled-content>
          {disabledContent ?? <div data-app-shell-state-message>{disabledLabel}</div>}
        </div>
      </section>
    );
  }
  return <>{children}</>;
}

export function AppShellCta({ children }: { children: ReactNode }) {
  return <div data-app-shell-cta>{children}</div>;
}

export function AppShellBottomBar({ children }: { children: ReactNode }) {
  return <div data-app-shell-bottom>{children}</div>;
}

export type AppShellActionProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  state?: AppShellAsyncState;
};

/** Primary actions inherit the same disabled rule as the shell's state view. */
export function AppShellAction({ state = "ready", disabled, ...props }: AppShellActionProps) {
  const contract = resolveAppShellState(state);
  const actionDisabled = disabled || contract.actionDisabled;
  return (
    <button
      {...props}
      data-app-shell-action
      data-app-shell-action-state={state}
      disabled={actionDisabled}
      aria-busy={contract.ariaBusy || undefined}
      aria-disabled={actionDisabled || undefined}
    />
  );
}
