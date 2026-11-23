import { beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";
import { CHANNEL_POSTS } from "@/lib/channel-post-copy";

// Real Postgres only when TEST_DATABASE_URL is set (own empty database).
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("post reach (per-post shares and opens) on Postgres", () => {
  let mod: typeof import("./post-reach");
  const [a, b] = [CHANNEL_POSTS[0].key, CHANNEL_POSTS[1].key];

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(url!, "post_reach");
    await import("./db");
    mod = await import("./post-reach");
  });

  it("counts shares and opens per post", async () => {
    await mod.recordPostReach(a, "share");
    await mod.recordPostReach(a, "open");
    await mod.recordPostReach(a, "open");
    const row = (await mod.postReachStats(30)).find((r) => r.postKey === a);
    expect(row).toEqual({ postKey: a, shares: 1, opens: 2 });
  });

  it("ignores unknown post keys and bad actions", async () => {
    await mod.recordPostReach("not_a_real_post", "open");
    // @ts-expect-error — an action outside the allowed set is rejected.
    await mod.recordPostReach(a, "click");
    const row = (await mod.postReachStats(30)).find((r) => r.postKey === "not_a_real_post");
    expect(row).toBeUndefined();
  });

  it("orders by opens then shares, busiest first", async () => {
    await mod.recordPostReach(b, "open");
    await mod.recordPostReach(b, "open");
    await mod.recordPostReach(b, "open");
    const stats = await mod.postReachStats(30);
    // b now has 3 opens, a has 2 — b comes first.
    expect(stats[0]!.postKey).toBe(b);
  });
});
