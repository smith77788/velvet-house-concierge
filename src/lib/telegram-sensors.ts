import { useEffect, useRef, useState } from "react";
import { tg } from "./telegram";

// Telegram's device features for immersive screens: the phone's tilt
// (WebApp.DeviceOrientation, Bot API 8.0) and the biometric key
// (WebApp.BiometricManager, Bot API 7.2). Both fall back gracefully: tilt to
// the browser's own orientation event and then to a finger or mouse, the
// biometric key to holding the key on screen.

type DeviceOrientationApi = {
  isStarted?: boolean;
  alpha?: number | null;
  beta?: number | null;
  gamma?: number | null;
  start: (
    params: { refresh_rate?: number; need_absolute?: boolean },
    cb?: (ok: boolean) => void,
  ) => void;
  stop: (cb?: (ok: boolean) => void) => void;
};

type BiometricApi = {
  isInited: boolean;
  isBiometricAvailable: boolean;
  biometricType?: "finger" | "face" | "unknown";
  isAccessRequested: boolean;
  isAccessGranted: boolean;
  init: (cb?: () => void) => void;
  requestAccess: (params: { reason?: string }, cb?: (granted: boolean) => void) => void;
  authenticate: (params: { reason?: string }, cb?: (ok: boolean, token?: string) => void) => void;
};

type WithSensors = {
  DeviceOrientation?: DeviceOrientationApi;
  BiometricManager?: BiometricApi;
  isVersionAtLeast?: (v: string) => boolean;
  onEvent: (e: string, cb: () => void) => void;
  offEvent: (e: string, cb: () => void) => void;
  requestFullscreen?: () => void;
  exitFullscreen?: () => void;
  isFullscreen?: boolean;
};

const app = () => tg() as unknown as WithSensors | null;
const atLeast = (v: string) => !!app()?.isVersionAtLeast?.(v);

export type Tilt = { beta: number; gamma: number };
export type TiltSource = "telegram" | "device" | "pointer";

const RAD = 180 / Math.PI;

/**
 * The phone's tilt in degrees, and the tilt it had when the screen opened (the
 * neutral pose). On a desktop or a phone without sensors, a finger or the
 * mouse moves the view instead.
 */
export function useTilt(active = true): { tilt: Tilt; base: Tilt; source: TiltSource } {
  const [tilt, setTilt] = useState<Tilt>({ beta: 0, gamma: 0 });
  const [source, setSource] = useState<TiltSource>("pointer");
  const base = useRef<Tilt | null>(null);

  useEffect(() => {
    if (!active || typeof window === "undefined") return;
    let stopped = false;
    let sensorSeen = false;
    const take = (beta: number, gamma: number, from: TiltSource) => {
      if (stopped || !Number.isFinite(beta) || !Number.isFinite(gamma)) return;
      sensorSeen = from !== "pointer" || sensorSeen;
      if (from === "pointer" && sensorSeen) return;
      base.current ??= { beta, gamma };
      setSource(from);
      setTilt({ beta, gamma });
    };

    // 1. Telegram's own sensor API (radians).
    const w = app();
    const orientation = w?.DeviceOrientation;
    const onTg = () => {
      const o = app()?.DeviceOrientation;
      if (o?.beta != null && o?.gamma != null) take(o.beta * RAD, o.gamma * RAD, "telegram");
    };
    if (orientation && atLeast("8.0")) {
      w!.onEvent("deviceOrientationChanged", onTg);
      try {
        orientation.start({ refresh_rate: 50 });
      } catch {
        /* not allowed on this client */
      }
    }

    // 2. The browser's orientation event (degrees), where it fires.
    const onDevice = (e: DeviceOrientationEvent) => {
      if (e.beta != null && e.gamma != null) take(e.beta, e.gamma, "device");
    };
    window.addEventListener("deviceorientation", onDevice);

    // 3. A finger or the mouse: the position on screen stands for the tilt.
    const onPointer = (e: PointerEvent) => {
      const gx = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 60;
      const gy = (e.clientY / Math.max(1, window.innerHeight) - 0.5) * 60;
      if (!base.current) base.current = { beta: 0, gamma: 0 };
      take(gy, gx, "pointer");
    };
    window.addEventListener("pointermove", onPointer);

    return () => {
      stopped = true;
      window.removeEventListener("deviceorientation", onDevice);
      window.removeEventListener("pointermove", onPointer);
      if (orientation && atLeast("8.0")) {
        w!.offEvent("deviceOrientationChanged", onTg);
        try {
          orientation.stop();
        } catch {
          /* already stopped */
        }
      }
    };
  }, [active]);

  return { tilt, base: base.current ?? { beta: 0, gamma: 0 }, source };
}

export type BiometricState = "unavailable" | "ready" | "denied";

/** Whether Telegram's biometric key can be used here. Resolves after init. */
export function biometricState(): Promise<BiometricState> {
  const bm = app()?.BiometricManager;
  if (!bm || !atLeast("7.2")) return Promise.resolve("unavailable");
  return new Promise((resolve) => {
    const settle = () => {
      if (!bm.isBiometricAvailable) resolve("unavailable");
      else if (bm.isAccessRequested && !bm.isAccessGranted) resolve("denied");
      else resolve("ready");
    };
    if (bm.isInited) settle();
    else {
      // Some clients never call back: don't leave the gate waiting.
      const timer = setTimeout(() => resolve("unavailable"), 1500);
      try {
        bm.init(() => {
          clearTimeout(timer);
          settle();
        });
      } catch {
        clearTimeout(timer);
        resolve("unavailable");
      }
    }
  });
}

/** Ask for Face ID / the fingerprint. True when the guest confirmed it. */
export function biometricUnlock(reason: string): Promise<boolean> {
  const bm = app()?.BiometricManager;
  if (!bm) return Promise.resolve(false);
  const auth = () =>
    new Promise<boolean>((resolve) => {
      try {
        bm.authenticate({ reason }, (ok) => resolve(!!ok));
      } catch {
        resolve(false);
      }
    });
  if (bm.isAccessGranted) return auth();
  return new Promise((resolve) => {
    try {
      bm.requestAccess({ reason }, (granted) => (granted ? auth().then(resolve) : resolve(false)));
    } catch {
      resolve(false);
    }
  });
}

/** Full screen while an immersive screen is open (Bot API 8.0), restored after. */
export function useFullscreen(active: boolean): void {
  useEffect(() => {
    const w = app();
    if (!active || !w?.requestFullscreen || !atLeast("8.0") || w.isFullscreen) return;
    try {
      w.requestFullscreen();
    } catch {
      return;
    }
    return () => {
      try {
        app()?.exitFullscreen?.();
      } catch {
        /* the guest may have left full screen already */
      }
    };
  }, [active]);
}
