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

export type Orientation = { alpha: number | null; beta: number; gamma: number };

// One sensor feed shared by every screen that listens: Telegram's own
// DeviceOrientation (radians) where the client has it, the browser's
// deviceorientation event (degrees) otherwise. Telegram's sensor is started
// for the first listener and stopped after the last one.
const listeners = new Set<(o: Orientation) => void>();
let stopFeed: (() => void) | null = null;

function startFeed(): () => void {
  let tgSeen = false;
  const emit = (o: Orientation) => listeners.forEach((cb) => cb(o));
  const w = app();
  const orientation = w?.DeviceOrientation;
  const useTg = !!orientation && atLeast("8.0");
  const onTg = () => {
    const o = app()?.DeviceOrientation;
    if (o?.beta == null || o?.gamma == null) return;
    tgSeen = true;
    emit({
      alpha: o.alpha == null ? null : o.alpha * RAD,
      beta: o.beta * RAD,
      gamma: o.gamma * RAD,
    });
  };
  if (useTg) {
    w!.onEvent("deviceOrientationChanged", onTg);
    try {
      orientation.start({ refresh_rate: 50, need_absolute: false });
    } catch {
      /* not allowed on this client */
    }
  }
  const onDevice = (e: DeviceOrientationEvent) => {
    if (tgSeen || e.beta == null || e.gamma == null) return;
    emit({ alpha: e.alpha, beta: e.beta, gamma: e.gamma });
  };
  window.addEventListener("deviceorientation", onDevice);
  return () => {
    window.removeEventListener("deviceorientation", onDevice);
    if (useTg) {
      w!.offEvent("deviceOrientationChanged", onTg);
      try {
        orientation.stop();
      } catch {
        /* already stopped */
      }
    }
  };
}

/** Listen to the phone's orientation (degrees). Returns the unsubscribe. */
export function subscribeOrientation(cb: (o: Orientation) => void): () => void {
  listeners.add(cb);
  stopFeed ??= startFeed();
  return () => {
    listeners.delete(cb);
    if (!listeners.size && stopFeed) {
      stopFeed();
      stopFeed = null;
    }
  };
}

const deg = (r: number) => r / RAD;

/**
 * Which way the phone is looking, in degrees around the vertical axis
 * (clockwise when the guest turns right). It is the same whether the phone is
 * held upright, flat or anything between, and in portrait or landscape: the
 * back of an upright phone and the top of a flat one both point ahead.
 */
export function headingDeg(alpha: number, beta: number, gamma: number): number {
  const [a, b, g] = [deg(alpha), deg(beta), deg(gamma)];
  // World x/y of the screen's back (-z) and of the phone's top (y), per the
  // W3C rotation Rz(alpha)·Rx(beta)·Ry(gamma).
  const backX = -(Math.cos(a) * Math.sin(g) + Math.sin(a) * Math.sin(b) * Math.cos(g));
  const backY = -(Math.sin(a) * Math.sin(g) - Math.cos(a) * Math.sin(b) * Math.cos(g));
  const topX = -Math.sin(a) * Math.cos(b);
  const topY = Math.cos(a) * Math.cos(b);
  return Math.atan2(backX + topX, backY + topY) * RAD;
}

/** The shortest signed turn from one heading to another, in (-180, 180]. */
export function turnDeg(from: number, to: number): number {
  const d = ((((to - from) % 360) + 540) % 360) - 180;
  return d === -180 ? 180 : d;
}

/**
 * Sideways tilt as the guest sees the screen, in degrees (right side down =
 * positive), whatever way the screen is rotated (screen.orientation.angle,
 * 90 = turned counter-clockwise) and however steeply the phone is held.
 */
export function screenRoll(beta: number, gamma: number, screenAngle: number): number {
  const quarter = ((Math.round(screenAngle / 90) % 4) + 4) % 4;
  // Held more upright: where "up" falls on the screen. World up in the
  // phone's own axes is the third row of Rz·Rx·Ry.
  const [b, g] = [deg(beta), deg(gamma)];
  const ux = -Math.cos(b) * Math.sin(g);
  const uy = Math.sin(b);
  // The screen's up and right in the phone's axes, per rotation.
  const [upX, upY, rightX, rightY] = [
    [0, 1, 1, 0],
    [1, 0, 0, -1],
    [0, -1, -1, 0],
    [-1, 0, 0, 1],
  ][quarter];
  const upright = Math.atan2(-(ux * rightX + uy * rightY), ux * upX + uy * upY) * RAD;
  // Held nearly flat: "up" points out of the screen, so the plain sideways
  // angle of the phone says it better.
  const flat = [gamma, beta, -gamma, -beta][quarter];
  const w = Math.max(0, Math.min(1, (Math.hypot(ux, uy) - 0.35) / 0.3));
  return w * upright + (1 - w) * flat;
}

const screenAngle = () =>
  typeof screen !== "undefined" && screen.orientation ? screen.orientation.angle : 0;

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
    let sensorSeen = false;
    const unsubscribe = subscribeOrientation((o) => {
      if (!Number.isFinite(o.beta) || !Number.isFinite(o.gamma)) return;
      sensorSeen = true;
      // Parallax follows the screen as the guest sees it, in any rotation.
      const t = { beta: o.beta, gamma: screenRoll(o.beta, o.gamma, screenAngle()) };
      base.current ??= t;
      setSource("device");
      setTilt(t);
    });

    // A finger or the mouse: the position on screen stands for the tilt.
    const onPointer = (e: PointerEvent) => {
      if (sensorSeen) return;
      const gx = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 60;
      const gy = (e.clientY / Math.max(1, window.innerHeight) - 0.5) * 60;
      base.current ??= { beta: 0, gamma: 0 };
      setTilt({ beta: gy, gamma: gx });
    };
    window.addEventListener("pointermove", onPointer);

    return () => {
      unsubscribe();
      window.removeEventListener("pointermove", onPointer);
    };
  }, [active]);

  return { tilt, base: base.current ?? { beta: 0, gamma: 0 }, source };
}

/** Degrees of turning that walk the guest one door along. */
export const DEG_PER_DOOR = 28;
/** Sideways tilt below this does nothing, so a hand's tremor never moves the hall. */
export const ROLL_DEADZONE = 7;

/**
 * Look around by moving the phone: turning with it (as with a panorama) walks
 * along the doors, and tilting it sideways glides the hall that way. A finger
 * still scrolls as usual; the sensors add to wherever the hall is. `step` is
 * the distance between two doors in pixels. Calls `onMove(true)` while the
 * phone is moving the hall and `onMove(false)` once it settles.
 */
export function useLookAround(
  scroller: { current: HTMLElement | null },
  step: () => number,
  onMove: (moving: boolean) => void,
  active = true,
): void {
  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;
  const stepRef = useRef(step);
  stepRef.current = step;

  useEffect(() => {
    if (!active || typeof window === "undefined") return;
    let lastHeading: number | null = null;
    let roll = 0;
    let rollBase: number | null = null;
    let pending = 0;
    let raf = 0;
    let last = performance.now();
    let moving = false;
    let settle = 0;
    let carry = 0;

    const unsubscribe = subscribeOrientation((o) => {
      if (o.alpha != null && Number.isFinite(o.alpha)) {
        const h = headingDeg(o.alpha, o.beta, o.gamma);
        if (lastHeading != null) {
          const d = turnDeg(lastHeading, h);
          // Ignore jumps (a sensor reset, a phone flipped over).
          if (Math.abs(d) < 25) pending += d;
        }
        lastHeading = h;
      }
      const r = screenRoll(o.beta, o.gamma, screenAngle());
      rollBase ??= r;
      roll = r - rollBase;
    });

    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const el = scroller.current;
      const px = stepRef.current();
      let dx = (pending * px) / DEG_PER_DOOR;
      pending = 0;
      const over = Math.abs(roll) - ROLL_DEADZONE;
      if (over > 0) dx += Math.sign(roll) * Math.min(1.6, over / 14) * px * dt;
      // Whole pixels only: the browser drops a fraction of a pixel, which
      // would stall a slow glide, so the remainder is carried over.
      carry += dx;
      const whole = Math.trunc(carry);
      if (el && whole !== 0) {
        carry -= whole;
        const rtl = getComputedStyle(el).direction === "rtl";
        el.scrollLeft += rtl ? -whole : whole;
        if (!moving) {
          moving = true;
          onMoveRef.current(true);
        }
        window.clearTimeout(settle);
        settle = window.setTimeout(() => {
          moving = false;
          onMoveRef.current(false);
        }, 450);
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    return () => {
      unsubscribe();
      cancelAnimationFrame(raf);
      window.clearTimeout(settle);
    };
  }, [active, scroller]);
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
