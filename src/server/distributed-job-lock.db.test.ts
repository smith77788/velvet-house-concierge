import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// Scheduled-job locks against a real Postgres ("<name>_job_lock").

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("distributed job lock (real DB)", () => {
  let lock: typeof import("./distributed-job-lock");
  let db: typeof import("./db");

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "job_lock");
    db = await import("./db");
    lock = await import("./distributed-job-lock");
  });

  afterAll(async () => {
    await db.closeDb();
  });

  it("lets more concurrent jobs than the query pool holds still run their queries", async () => {
    const jobs = Array.from({ length: 8 }, (_, i) =>
      lock.withDistributedJobLock(`test-job-${i}`, async () => {
        await new Promise((r) => setTimeout(r, 50));
        const [row] = await db.sql()<{ n: number }[]>`SELECT ${i}::int AS n`;
        return row.n;
      }),
    );
    const results = await Promise.race([
      Promise.all(jobs),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("deadlock")), 8_000)),
    ]);
    expect(results.map((r) => (r.acquired ? r.value : null))).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it("runs a job on only one caller at a time", async () => {
    let release!: () => void;
    const held = lock.withDistributedJobLock(
      "single",
      () => new Promise<void>((r) => (release = r)),
    );
    await new Promise((r) => setTimeout(r, 100));
    expect(await lock.withDistributedJobLock("single", async () => 1)).toEqual({ acquired: false });
    release();
    expect(await held).toEqual({ acquired: true, value: undefined });
  });
});
