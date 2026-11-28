import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)("durable autopilot preparation retries", () => {
  let mod: typeof import("./autopilot");
  let db: typeof import("../db");
  const now = new Date("2026-11-25T09:00:00Z");
  const slot = { day: "2026-11-25", time: "13:00", at: new Date("2026-11-25T10:00:00Z") };
  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(url!, "autopilot_retry");
    db = await import("../db");
    mod = await import("./autopilot");
    await mod.preparationRetryReady(slot, now);
  });
  beforeEach(async () => {
    await db.sql()`DELETE FROM ai_post_preparation`;
    await db.sql()`DELETE FROM settings WHERE key LIKE 'ai_staff_slot_%'`;
  });
  const claim = () => db.claimSetting(mod.slotClaimKey(slot.time), slot.day);

  it("releases a failed slot for bounded attempts after 5 and 15 minutes", async () => {
    expect(await claim()).toBe(true);
    expect(await claim()).toBe(false);
    const next = await mod.recordPreparationFailure(slot, true, now);
    expect(next?.toISOString()).toBe("2026-11-25T09:05:00.000Z");
    expect(await mod.preparationRetryReady(slot, now)).toBe(false);
    expect(await mod.preparationRetryReady(slot, next!)).toBe(true);
    expect(await claim()).toBe(true);
    const third = await mod.recordPreparationFailure(slot, true, next!);
    expect(third?.toISOString()).toBe("2026-11-25T09:20:00.000Z");
    expect(await mod.preparationRetryReady(slot, next!)).toBe(false);
    expect(await mod.preparationRetryReady(slot, third!)).toBe(true);
    expect(await claim()).toBe(true);
    expect(await mod.recordPreparationFailure(slot, true, third!)).toBeNull();
    expect(await mod.preparationRetryReady(slot, new Date("2026-11-25T09:40:00Z"))).toBe(false);
    expect(await claim()).toBe(false);
    const [row] = await db.sql()`SELECT failures, retry_at FROM ai_post_preparation`;
    expect(row.failures).toBe(3);
    expect(row.retry_at).toBeNull();
  });

  it("keeps permanent errors claimed and never schedules a retry outside the window", async () => {
    await claim();
    expect(await mod.recordPreparationFailure(slot, false, now)).toBeNull();
    expect(await claim()).toBe(false);
    await db.sql()`DELETE FROM ai_post_preparation`;
    expect(
      await mod.recordPreparationFailure(slot, true, new Date("2026-11-25T09:48:00Z")),
    ).toBeNull();
    expect(await claim()).toBe(false);
  });

  it("does not clear another day's claim or block the next day's slot", async () => {
    await db.claimSetting(mod.slotClaimKey(slot.time), "2026-11-26");
    await mod.recordPreparationFailure(slot, true, now);
    expect(await db.claimSetting(mod.slotClaimKey(slot.time), "2026-11-26")).toBe(false);
    const tomorrow = { ...slot, day: "2026-11-26", at: new Date("2026-11-26T10:00:00Z") };
    expect(await mod.preparationRetryReady(tomorrow, new Date("2026-11-26T09:00:00Z"))).toBe(true);
  });
});
