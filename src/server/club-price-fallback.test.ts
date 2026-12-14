import { beforeEach, describe, expect, it, vi } from "vitest";

// A failed read of the owner's prices must never sell access at the built-in
// default (12 000 ★, a tiny fraction of the owner's 650 000 ₽).
const db = vi.hoisted(() => ({
  available: true,
  settings: vi.fn<() => Promise<Record<string, string>>>(),
}));

vi.mock("./db", () => ({
  dbAvailable: () => db.available,
  getSettings: db.settings,
  // copyForeverPrices: the copy is already done, so it touches nothing else.
  sql: () => async () => [{ 1: 1 }],
  ensureSchema: async () => {},
  claimSetting: async () => true,
  setSetting: async () => {},
}));

import { ClubPricesUnavailableError, clubPrices, resetClubPricesMemo } from "./club";

const OWNER = { club_price_forever: "625000", club_price_city_forever: "192308" };

describe("clubPrices when the settings can't be read", () => {
  beforeEach(() => {
    db.available = true;
    db.settings.mockReset();
    resetClubPricesMemo();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("reads the owner's prices", async () => {
    db.settings.mockResolvedValue(OWNER);
    const p = await clubPrices();
    expect(p.all.forever).toBe(625000);
    expect(p.city.forever).toBe(192308);
  });

  it("refuses to price anything rather than fall back to the defaults", async () => {
    db.settings.mockRejectedValue(new Error("db down"));
    await expect(clubPrices()).rejects.toBeInstanceOf(ClubPricesUnavailableError);
  });

  it("keeps the last prices read through a short failure", async () => {
    db.settings.mockResolvedValueOnce(OWNER).mockRejectedValue(new Error("db down"));
    await clubPrices();
    const p = await clubPrices();
    expect(p.all.forever).toBe(625000);
    expect(p.city.forever).toBe(192308);
  });

  it("hands out a copy, so a caller can't change the kept prices", async () => {
    db.settings.mockResolvedValueOnce(OWNER).mockRejectedValue(new Error("db down"));
    (await clubPrices()).all.forever = 1;
    expect((await clubPrices()).all.forever).toBe(625000);
  });

  it("uses the defaults only where there is no database at all", async () => {
    db.available = false;
    const p = await clubPrices();
    expect(p.all.forever).toBe(12000);
    expect(db.settings).not.toHaveBeenCalled();
  });
});
