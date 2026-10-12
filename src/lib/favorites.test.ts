import { describe, expect, it } from "vitest";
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
