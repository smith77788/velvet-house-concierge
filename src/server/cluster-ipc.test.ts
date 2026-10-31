import { afterEach, describe, expect, it, vi } from "vitest";
import {
  broadcast,
  isClusterMessage,
  leaderState,
  mirrorLeaderState,
  onBroadcast,
  processRole,
  publishLeaderState,
  runsBackgroundWork,
} from "./cluster-ipc";

const originalRole = process.env.APP_ROLE;
const originalSend = process.send;
const originalConnected = Object.getOwnPropertyDescriptor(process, "connected");

function setRole(role: string | undefined) {
  if (role === undefined) delete process.env.APP_ROLE;
  else process.env.APP_ROLE = role;
}

function fakeChannel() {
  const sent: unknown[] = [];
  process.send = ((message: unknown) => {
    sent.push(message);
    return true;
  }) as typeof process.send;
  Object.defineProperty(process, "connected", { value: true, configurable: true });
  return sent;
}

afterEach(() => {
  setRole(originalRole);
  process.send = originalSend;
  if (originalConnected) Object.defineProperty(process, "connected", originalConnected);
  vi.useRealTimers();
});

describe("process roles", () => {
  it("is a single process unless the launcher set a known role", () => {
    expect(processRole({})).toBe("single");
    expect(processRole({ APP_ROLE: "something" })).toBe("single");
    expect(processRole({ APP_ROLE: "leader" })).toBe("leader");
    expect(processRole({ APP_ROLE: "web" })).toBe("web");
  });

  it("runs the bot and jobs everywhere except in web processes", () => {
    setRole(undefined);
    expect(runsBackgroundWork()).toBe(true);
    setRole("leader");
    expect(runsBackgroundWork()).toBe(true);
    setRole("web");
    expect(runsBackgroundWork()).toBe(false);
  });
});

describe("change notices", () => {
  it("sends nothing from a single process", () => {
    setRole(undefined);
    const sent = fakeChannel();
    broadcast("settings-changed");
    expect(sent).toEqual([]);
  });

  it("sends a tagged message from a cluster process", () => {
    setRole("web");
    const sent = fakeChannel();
    broadcast("settings-changed", { a: 1 });
    expect(sent).toEqual([{ __tc: 1, type: "settings-changed", payload: { a: 1 } }]);
    expect(isClusterMessage(sent[0])).toBe(true);
  });

  it("delivers relayed notices to the matching handlers only", () => {
    const seen: unknown[] = [];
    const off = onBroadcast("test-notice", (payload) => seen.push(payload));
    process.emit("message", { __tc: 1, type: "test-notice", payload: 7 }, undefined);
    process.emit("message", { __tc: 1, type: "other", payload: 8 }, undefined);
    process.emit("message", { type: "test-notice", payload: 9 }, undefined);
    off();
    process.emit("message", { __tc: 1, type: "test-notice", payload: 10 }, undefined);
    expect(seen).toEqual([7]);
  });
});

describe("leader state", () => {
  it("is reported by the leader only when it changes", () => {
    vi.useFakeTimers();
    setRole("leader");
    const sent = fakeChannel();
    let jobs = 1;
    const stop = publishLeaderState(() => ({ bot: { polling: true }, relay: {}, jobs }), 1000);
    vi.advanceTimersByTime(3000);
    expect(sent).toHaveLength(1);
    jobs = 2;
    vi.advanceTimersByTime(1000);
    stop();
    expect(sent).toHaveLength(2);
    expect((sent[1] as { payload: { jobs: number } }).payload.jobs).toBe(2);
  });

  it("is mirrored in a web process and ignored elsewhere", () => {
    setRole("web");
    const applied: unknown[] = [];
    mirrorLeaderState((state) => applied.push(state.bot));
    const state = { bot: { polling: true }, relay: {}, jobs: [], at: "now" };
    process.emit("message", { __tc: 1, type: "leader-state", payload: state }, undefined);
    expect(applied).toEqual([{ polling: true }]);
    expect(leaderState()).toEqual(state);
    setRole("leader");
    expect(leaderState()).toBeNull();
  });
});
