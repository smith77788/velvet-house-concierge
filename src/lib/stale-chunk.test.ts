import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as StaleChunk from "./stale-chunk";
import { isStaleChunkError } from "./stale-chunk";

describe("isStaleChunkError", () => {
  it("recognises missing-chunk errors across browsers", () => {
    expect(
      isStaleChunkError(
        new TypeError(
          "Failed to fetch dynamically imported module: https://x.app/assets/profiles._id-CUo14QjL.js",
        ),
      ),
    ).toBe(true);
    expect(isStaleChunkError(new TypeError("error loading dynamically imported module"))).toBe(
      true,
    );
    expect(isStaleChunkError(new TypeError("Importing a module script failed."))).toBe(true);
    expect(isStaleChunkError(new Error("Unable to preload CSS for /assets/a.css"))).toBe(true);
  });

  it("ignores other errors", () => {
    expect(isStaleChunkError(new Error("Network request failed"))).toBe(false);
    expect(isStaleChunkError(undefined)).toBe(false);
  });
});

describe("reloadForStaleChunk", () => {
  const store = new Map<string, string>();
  const reload = vi.fn();
  let reloadForStaleChunk: typeof StaleChunk.reloadForStaleChunk;
  let staleChunkReloadPending: typeof StaleChunk.staleChunkReloadPending;

  beforeEach(async () => {
    // Fresh module each time: the pending flag lives for the page.
    vi.resetModules();
    ({ reloadForStaleChunk, staleChunkReloadPending } = await import("./stale-chunk"));
    store.clear();
    reload.mockClear();
    vi.stubGlobal("sessionStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    });
    vi.stubGlobal("location", { reload });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("reloads once, then marks the reload as pending on this page", () => {
    expect(staleChunkReloadPending()).toBe(false);
    expect(reloadForStaleChunk(1_000_000)).toBe(true);
    expect(staleChunkReloadPending()).toBe(true);
    expect(reloadForStaleChunk(1_000_100)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("does not reload again on the page that loaded right after a reload", async () => {
    store.set("stale-chunk-reload-at", "1000000");
    expect(reloadForStaleChunk(1_005_000)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it("recovers again after a later deploy", () => {
    store.set("stale-chunk-reload-at", "1000000");
    expect(reloadForStaleChunk(1_000_000 + 3_600_000)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("does not reload without sessionStorage", () => {
    vi.stubGlobal("sessionStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
    });
    expect(reloadForStaleChunk()).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it("offline: keeps the app instead of reloading into the browser's error page", () => {
    const listeners: Record<string, () => void> = {};
    vi.stubGlobal("navigator", { onLine: false });
    vi.stubGlobal("window", {
      addEventListener: (type: string, fn: () => void) => void (listeners[type] = fn),
    });
    expect(reloadForStaleChunk(1_000_000)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    // Back online: the deferred reload happens once.
    vi.stubGlobal("navigator", { onLine: true });
    listeners.online();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("offline: tells the router its chunk reload already happened", async () => {
    const real = new Map<string, string>();
    class FakeStorage {
      getItem(k: string) {
        return real.get(k) ?? null;
      }
    }
    const session = new FakeStorage();
    vi.stubGlobal("Storage", FakeStorage);
    vi.stubGlobal("window", { sessionStorage: session, addEventListener: () => {} });
    vi.stubGlobal("navigator", { onLine: false });
    const mod = await import("./stale-chunk");
    mod.guardRouterReloadOffline();
    expect(session.getItem("tanstack_router_reload:x")).toBe("1");
    expect(session.getItem("other")).toBeNull();
    vi.stubGlobal("navigator", { onLine: true });
    expect(session.getItem("tanstack_router_reload:x")).toBeNull();
  });
});
