// Admin server functions accept at most this many profile ids per call
// (`z.array(ENTITY_ID).max(100)` in admin.server.ts). A screen that lets the
// owner select every profile must split the selection, not send it whole.
export const PROFILE_BATCH_SIZE = 100;

/** Split `items` into consecutive slices of at most `size`. */
export function chunk<T>(items: readonly T[], size = PROFILE_BATCH_SIZE): T[][] {
  if (!Number.isInteger(size) || size < 1) throw new Error("Размер пачки должен быть больше нуля");
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * A batch failed after `done` of `total` items were already processed. The
 * earlier batches are not rolled back, so the owner must be told how far it got.
 */
export class BatchFailure extends Error {
  constructor(
    readonly done: number,
    readonly total: number,
    override readonly cause: unknown,
  ) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.name = "BatchFailure";
  }
}

/**
 * Run `run` on each slice one after another (never in parallel: every call is
 * its own transaction on the server, and a burst of them would fight over the
 * same rows). Stops at the first failure and throws BatchFailure.
 */
export async function inBatches<T, R>(
  items: readonly T[],
  run: (batch: T[], index: number) => Promise<R>,
  size = PROFILE_BATCH_SIZE,
): Promise<R[]> {
  const results: R[] = [];
  let done = 0;
  const batches = chunk(items, size);
  for (let i = 0; i < batches.length; i++) {
    try {
      results.push(await run(batches[i], i));
    } catch (error) {
      throw new BatchFailure(done, items.length, error);
    }
    done += batches[i].length;
  }
  return results;
}
