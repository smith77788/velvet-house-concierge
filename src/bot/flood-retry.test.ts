/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from "vitest";
import { floodRetry } from "./flood-retry";

const flood = (after: number) => ({
  ok: false,
  error_code: 429,
  description: `Too Many Requests: retry after ${after}`,
  parameters: { retry_after: after },
});

function run(answers: any[], method = "sendMessage", maxRetries = 3, maxWait = 30) {
  const waits: number[] = [];
  let calls = 0;
  const t = floodRetry(maxRetries, maxWait, async (ms) => void waits.push(ms));
  const prev: any = async () => answers[Math.min(calls++, answers.length - 1)];
  return t(prev, method as any, {} as any).then((res) => ({ res, calls, waits }));
}

describe("floodRetry", () => {
  it("waits out a short flood limit and sends again", async () => {
    const { res, calls, waits } = await run([flood(2), { ok: true, result: 1 }]);
    expect(res.ok).toBe(true);
    expect(calls).toBe(2);
    expect(waits[0]).toBeGreaterThanOrEqual(2000);
    expect(waits[0]).toBeLessThan(2300);
  });

  it("gives up after the retry limit and returns the 429", async () => {
    const { res, calls } = await run([flood(1)], "sendMessage", 2);
    expect(res.ok).toBe(false);
    expect(calls).toBe(3);
  });

  it("doesn't sit through a long ban", async () => {
    const { res, calls } = await run([flood(600)]);
    expect(res.ok).toBe(false);
    expect(calls).toBe(1);
  });

  it("leaves other errors and getUpdates alone", async () => {
    expect((await run([{ ok: false, error_code: 400, description: "bad" }])).calls).toBe(1);
    expect((await run([flood(1)], "getUpdates")).calls).toBe(1);
  });
});
