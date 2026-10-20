import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// Announcing a profile in the info channel races with taking it down: the
// photo upload takes a second or two. Telegram is faked; each send waits for
// the test to let it through, so the race is reproduced on purpose.
const url = process.env.TEST_DATABASE_URL;

type Call = { method: string; body: Record<string, unknown> };

describe.skipIf(!url)("channel announcement races (real DB)", () => {
  let db: typeof import("./db");
  let channel: typeof import("./channel");
  const calls: Call[] = [];
  let gate: Promise<void> = Promise.resolve();
  let nextId = 100;

  const profile = () =>
    db.insertProfile({
      name: "Анна",
      age: 24,
      city_slug: "moscow",
      languages: [],
      interests: [],
      short_intro: "",
      bio: "",
      height_cm: null,
      availability: "available",
      travel_available: true,
      featured: false,
      status: "published",
    });

  const postId = async (id: string) =>
    Number((await db.getProfileById(id))?.channel_message_id ?? 0) || null;

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(url!, "channel_announce");
    process.env.BOT_TOKEN = "123:fake";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (u: string, init?: RequestInit) => {
        const method = String(u).split("/").pop()!;
        calls.push({ method, body: JSON.parse(String(init?.body ?? "{}")) });
        if (method === "sendMessage") await gate;
        return new Response(JSON.stringify({ ok: true, result: { message_id: nextId++ } }));
      }),
    );
    db = await import("./db");
    channel = await import("./channel");
    await db.setSetting("info_channel", "@vh_test_channel");
  });

  beforeEach(() => {
    calls.length = 0;
    gate = Promise.resolve();
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await db.sql().end();
  });

  it("posts once when publish and announce are pressed together", async () => {
    const id = await profile();
    const results = await Promise.all([channel.announceProfile(id), channel.announceProfile(id)]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(calls.filter((c) => c.method === "sendMessage")).toHaveLength(1);
    expect(await postId(id)).toBeGreaterThan(0);
  });

  it("takes the post down when the profile goes private while it uploads", async () => {
    const id = await profile();
    let release!: () => void;
    gate = new Promise((r) => (release = r));
    const posting = channel.announceProfile(id);
    await vi.waitFor(() => expect(calls.some((c) => c.method === "sendMessage")).toBe(true));
    await db.updateProfile(id, { private: true });
    expect(await channel.retractOrAlert(id, "closed")).toBe(true);
    release();
    expect(await posting).toBe(false);
    expect(calls.map((c) => c.method)).toEqual(["sendMessage", "deleteMessage"]);
    expect(await postId(id)).toBeNull();
  });

  it("does not leave an orphan post when the profile is deleted while it uploads", async () => {
    const id = await profile();
    let release!: () => void;
    gate = new Promise((r) => (release = r));
    const posting = channel.announceProfile(id);
    await vi.waitFor(() => expect(calls.some((c) => c.method === "sendMessage")).toBe(true));
    await channel.retractOrAlert(id, "deleted");
    await db.deleteProfile(id);
    release();
    expect(await posting).toBe(false);
    expect(calls.map((c) => c.method)).toEqual(["sendMessage", "deleteMessage"]);
  });

  it("lets a claim left by a crashed process be taken again", async () => {
    const id = await profile();
    const stale = -(Math.floor(Date.now() / 1000) - 3600);
    await db.sql()`UPDATE profiles SET channel_message_id = ${stale} WHERE id = ${id}`;
    expect(await channel.announceProfile(id)).toBe(true);
    expect(await postId(id)).toBeGreaterThan(0);
  });
});
