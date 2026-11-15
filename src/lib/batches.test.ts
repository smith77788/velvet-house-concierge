import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BatchFailure, PROFILE_BATCH_SIZE, chunk, inBatches } from "./batches";

const ids = (n: number) => Array.from({ length: n }, (_, i) => `p${i}`);

describe("profile batches", () => {
  it("never sends more than the server's limit in one call", async () => {
    const sizes: number[] = [];
    await inBatches(ids(111), async (batch) => {
      sizes.push(batch.length);
    });
    expect(sizes).toEqual([100, 11]);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(PROFILE_BATCH_SIZE);
  });

  it("covers every id exactly once, in order", async () => {
    const seen: string[] = [];
    await inBatches(ids(250), async (batch) => {
      seen.push(...batch);
    });
    expect(seen).toEqual(ids(250));
    expect(chunk(ids(100))).toHaveLength(1);
    expect(chunk([])).toEqual([]);
  });

  it("runs batches one after another, not in parallel", async () => {
    let running = 0;
    let peak = 0;
    await inBatches(ids(301), async () => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
    });
    expect(peak).toBe(1);
  });

  it("stops at the first failure and says how many were already done", async () => {
    const calls: number[] = [];
    const failure = await inBatches(ids(250), async (_batch, i) => {
      calls.push(i);
      if (i === 1) throw new Error("Нет такой анкеты");
    }).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(BatchFailure);
    expect((failure as BatchFailure).done).toBe(100);
    expect((failure as BatchFailure).total).toBe(250);
    expect((failure as BatchFailure).message).toBe("Нет такой анкеты");
    expect(calls).toEqual([0, 1]);
  });
});

// The bug: «Услуги» sent all 111 selected profiles in one call and the server
// answered «Too big: expected array to have <=100 items». Every screen that
// passes a selection (not a single profile) to these functions must batch it.
describe("selection screens batch their profile ids", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const screens = ["components/admin/ServicesAdmin.tsx", "routes/admin.tsx"];
  const fns = ["adminApplyProfileServiceOverrides", "adminListEffectiveProfileServices"];

  for (const file of screens) {
    it(`${file} never passes a whole selection in one call`, () => {
      const src = readFileSync(join(root, file), "utf8");
      let calls = 0;
      for (const fn of fns) {
        for (const m of src.matchAll(new RegExp(`${fn}\\(\\{`, "g"))) {
          calls++;
          const before = src.slice(Math.max(0, (m.index ?? 0) - 120), m.index);
          expect(before, `${fn} in ${file}`).toMatch(/inBatches\([^;]*=>\s*$/);
        }
      }
      expect(calls).toBeGreaterThan(0);
    });
  }
});
