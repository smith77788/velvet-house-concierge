import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AWAY_MS,
  BIOMETRIC_TIMEOUT_MS,
  BIO_LOCK_SCRIPT,
  LOCK_STORAGE_KEY,
  kindOf,
  shouldFailOpen,
  shouldRelock,
} from "./biometric-lock";

async function freshTelegramLock() {
  vi.resetModules();
  const values = new Map<string, string>();
  const manager = {
    isInited: false,
    isBiometricAvailable: true,
    biometricType: "face" as const,
    isAccessRequested: true,
    isAccessGranted: true,
    init: vi.fn<(cb?: () => void) => void>(),
    requestAccess: vi.fn<(p: { reason?: string }, cb?: (granted: boolean) => void) => void>(),
    authenticate: vi.fn<(p: { reason?: string }, cb?: (ok: boolean) => void) => void>(),
    openSettings: vi.fn(),
  };
  const webApp = {
    platform: "ios",
    isVersionAtLeast: () => true,
    BiometricManager: manager,
    onEvent: vi.fn(),
    offEvent: vi.fn(),
  };
  vi.stubGlobal("window", {
    Telegram: { WebApp: webApp },
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    },
  });
  vi.stubGlobal("document", {
    visibilityState: "visible",
    documentElement: { classList: { toggle: vi.fn() } },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  const lock = await import("./biometric-lock");
  return { lock, manager, values };
}

describe("biometric lock", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("asks again only after a real absence, and only when on", () => {
    expect(shouldRelock(true, AWAY_MS + 1)).toBe(true);
    expect(shouldRelock(true, 5_000)).toBe(false);
    expect(shouldRelock(false, AWAY_MS * 10)).toBe(false);
  });

  it("fails open when an enabled lock loses biometric capability or permission", () => {
    expect(shouldFailOpen(true, false, true)).toBe(true);
    expect(shouldFailOpen(true, true, false)).toBe(true);
    expect(shouldFailOpen(true, true, true)).toBe(false);
    expect(shouldFailOpen(false, false, false)).toBe(false);
  });

  it("knows the kinds Telegram reports", () => {
    expect(kindOf("face")).toBe("face");
    expect(kindOf("finger")).toBe("finger");
    expect(kindOf(undefined)).toBe("unknown");
  });

  it("covers the page before paint only inside Telegram with the switch on", () => {
    const run = (stored: string | null, hash: string) => {
      const classes = new Set<string>();
      const env = {
        localStorage: { getItem: (k: string) => (k === LOCK_STORAGE_KEY ? stored : null) },
        sessionStorage: { getItem: () => null },
        location: { hash, search: "" },
        document: { documentElement: { classList: { add: (c: string) => classes.add(c) } } },
      };
      const win = { parent: null as unknown };
      win.parent = win;
      new Function(
        "localStorage",
        "sessionStorage",
        "location",
        "document",
        "window",
        BIO_LOCK_SCRIPT,
      )(env.localStorage, env.sessionStorage, env.location, env.document, win);
      return classes.has("bio-locked");
    };
    expect(run("1", "#tgWebAppData=x")).toBe(true);
    expect(run(null, "#tgWebAppData=x")).toBe(false);
    expect(run("1", "")).toBe(false);
  });

  it("times out a hung init and retries it on the next request", async () => {
    vi.useFakeTimers();
    const { lock, manager } = await freshTelegramLock();
    const first = lock.enableBiometricLock("Unlock");
    await vi.advanceTimersByTimeAsync(BIOMETRIC_TIMEOUT_MS);
    await expect(first).resolves.toBe("failed");

    manager.init.mockImplementation((done) => done?.());
    manager.authenticate.mockImplementation((_params, done) => done?.(true));
    const second = lock.enableBiometricLock("Unlock");
    await expect(second).resolves.toBe("on");
    expect(manager.init).toHaveBeenCalledTimes(2);
  });

  it("bounds requestAccess and allows a retry without reloading", async () => {
    vi.useFakeTimers();
    const { lock, manager } = await freshTelegramLock();
    manager.isInited = true;
    manager.isAccessGranted = false;
    manager.requestAccess.mockImplementation(() => undefined);
    const first = lock.enableBiometricLock("Unlock");
    await vi.advanceTimersByTimeAsync(BIOMETRIC_TIMEOUT_MS);
    await expect(first).resolves.toBe("denied");

    manager.requestAccess.mockImplementation((_params, done) => {
      manager.isAccessGranted = true;
      done?.(true);
    });
    manager.authenticate.mockImplementation((_params, done) => done?.(true));
    await expect(lock.enableBiometricLock("Unlock")).resolves.toBe("on");
  });

  it("resets a hung authenticate so the locked screen can retry", async () => {
    vi.useFakeTimers();
    const { lock, manager, values } = await freshTelegramLock();
    manager.isInited = true;
    manager.authenticate.mockImplementation((_params, done) => done?.(true));
    await expect(lock.enableBiometricLock("Unlock")).resolves.toBe("on");

    manager.authenticate.mockImplementation(() => undefined);
    const cleanup = lock.startBiometricLock();
    await Promise.resolve();
    const first = lock.unlock();
    await vi.advanceTimersByTimeAsync(BIOMETRIC_TIMEOUT_MS);
    await expect(first).resolves.toBe(false);
    expect(lock.getBioLock().locked).toBe(true);
    expect(values.get(LOCK_STORAGE_KEY)).toBe("1");

    manager.authenticate.mockImplementation((_params, done) => done?.(true));
    await expect(lock.unlock()).resolves.toBe(true);
    expect(lock.getBioLock().locked).toBe(false);
    cleanup();
  });
  it("unlocks on a slow finger that answers after the timeout", async () => {
    vi.useFakeTimers();
    const { lock, manager } = await freshTelegramLock();
    manager.isInited = true;
    manager.authenticate.mockImplementation((_params, done) => done?.(true));
    await expect(lock.enableBiometricLock("Unlock")).resolves.toBe("on");

    let answer: ((ok: boolean) => void) | undefined;
    manager.authenticate.mockImplementation((_params, done) => {
      answer = done;
    });
    const cleanup = lock.startBiometricLock();
    await Promise.resolve();
    const first = lock.unlock();
    await vi.advanceTimersByTimeAsync(BIOMETRIC_TIMEOUT_MS);
    await expect(first).resolves.toBe(false);
    answer?.(true);
    expect(lock.getBioLock().locked).toBe(false);
    cleanup();
  });

  it("offers switching the lock off when Telegram refuses every prompt", async () => {
    const { lock, manager } = await freshTelegramLock();
    manager.isInited = true;
    manager.authenticate.mockImplementation((_params, done) => done?.(true));
    await expect(lock.enableBiometricLock("Unlock")).resolves.toBe("on");

    manager.authenticate.mockImplementation(() => {
      throw new Error("WebAppBiometricManagerAuthenticationAlreadyInProgress");
    });
    const cleanup = lock.startBiometricLock();
    await expect(lock.unlock(true)).resolves.toBe(false);
    expect(lock.getBioLock()).toMatchObject({ locked: true, available: false });
    cleanup();
  });

  it("a tap asks again instead of waiting on a prompt Telegram dropped", async () => {
    const { lock, manager } = await freshTelegramLock();
    manager.isInited = true;
    manager.authenticate.mockImplementation((_params, done) => done?.(true));
    await expect(lock.enableBiometricLock("Unlock")).resolves.toBe("on");

    manager.authenticate.mockImplementation(() => undefined);
    const cleanup = lock.startBiometricLock();
    void lock.unlock();
    manager.authenticate.mockImplementation((_params, done) => done?.(true));
    await expect(lock.unlock(true)).resolves.toBe(true);
    expect(lock.getBioLock().locked).toBe(false);
    cleanup();
  });

  it("offers a way out after a check that did not pass, never a dead button", async () => {
    const { lock, manager, values } = await freshTelegramLock();
    manager.isInited = true;
    manager.authenticate.mockImplementation((_params, done) => done?.(true));
    await expect(lock.enableBiometricLock("Unlock")).resolves.toBe("on");

    manager.authenticate.mockImplementation((_params, done) => done?.(false));
    const cleanup = lock.startBiometricLock();
    await expect(lock.unlock(true)).resolves.toBe(false);
    expect(lock.getBioLock()).toMatchObject({ locked: true, failed: true });

    lock.disableBiometricLock();
    expect(lock.getBioLock()).toMatchObject({ locked: false, failed: false, enabled: false });
    expect(values.has(LOCK_STORAGE_KEY)).toBe(false);
    cleanup();
  });
});
