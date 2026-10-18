import { describe, expect, it, vi } from "vitest";
import { chunkFavorites, liveFavorites, mergeFavorites, parseFavorites } from "./favorites";

const T = Math.floor(Date.now() / 1000);

describe("favourites merge", () => {
  it("migrates the old array format keeping its order", () => {
    const m = parseFavorites(JSON.stringify(["c", "b", "a"]));
    expect(liveFavorites(m)).toEqual(["c", "b", "a"]);
  });

  it("lets a removal on another device win over an older saved copy", () => {
    const phone = parseFavorites(JSON.stringify(["a", "b"]));
    const laptop = { a: -(T - 10) };
    expect(liveFavorites(mergeFavorites(phone, laptop))).toEqual(["b"]);
    expect(liveFavorites(mergeFavorites(laptop, phone))).toEqual(["b"]);
  });

  it("lets a later re-save win over an older removal", () => {
    expect(liveFavorites(mergeFavorites({ a: -(T - 10) }, { a: T }))).toEqual(["a"]);
  });

  it("prefers the removal on an exact tie", () => {
    expect(liveFavorites(mergeFavorites({ a: T }, { a: -T }))).toEqual([]);
  });

  it("drops tombstones older than the retention window", () => {
    expect(mergeFavorites({ a: -(T - 365 * 24 * 3600) })).toEqual({});
  });

  it("splits into CloudStorage-sized chunks that round-trip", () => {
    const m: Record<string, number> = {};
    for (let i = 0; i < 100; i++)
      m[`00000000-0000-4000-8000-${String(i).padStart(12, "0")}`] = T - i;
    for (let i = 0; i < 100; i++)
      m[`11111111-0000-4000-8000-${String(i).padStart(12, "0")}`] = -(T - i);
    const chunks = chunkFavorites(m);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(4096);
    expect(mergeFavorites(...chunks.map(parseFavorites))).toEqual(mergeFavorites(m));
  });
});

describe("favourites from the client card", () => {
  it("adds the card's saves and keeps a removal made on this device", async () => {
    const store = new Map<string, string>();
    const g = globalThis as unknown as { window?: unknown; localStorage?: unknown };
    g.window = {};
    g.localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    };
    store.set("vh:favorites:v2", JSON.stringify({ local: T, gone: -T }));
    vi.resetModules();
    const sync = vi.fn();
    vi.doMock("./activity", () => ({ syncFavorites: sync }));
    const fav = await import("./favorites");
    fav.adoptServerFavorites(["card", "gone"]);
    const ids = liveFavorites(parseFavorites(store.get("vh:favorites:v2")));
    expect(ids).toEqual(["local", "card"]);
    expect(fav.favoriteRemoved("gone")).toBe(true);
    // "local" is missing on the card: the union goes back to it.
    expect(sync).toHaveBeenCalledWith(["local", "card"], true);
    vi.doUnmock("./activity");
    delete g.window;
    delete g.localStorage;
  });
});
