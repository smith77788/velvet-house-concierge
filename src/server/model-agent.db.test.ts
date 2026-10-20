import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";
import { addDays, todayKey } from "@/lib/calendar";
import { DEFAULT_RULES, weekdayOf } from "@/lib/model-agent";

// «Агент модели» against a real Postgres: a request for a profile whose model
// linked her account is queued, decided by her rules and answered once.

const BASE = process.env.TEST_DATABASE_URL;
const MODEL = 5151;

describe.skipIf(!BASE)("model agent (real DB)", () => {
  let sql: typeof import("./db").sql;
  let agent: typeof import("./model-agent");
  let inquiry: typeof import("./inquiry");
  let profileId = "";
  let agencyProfileId = "";
  const day = addDays(todayKey(), 3);

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "model_agent");
    process.env.BOT_TOKEN = "123:test";
    process.env.ADMIN_IDS = "999";
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { status: 200 }),
      ),
    );
    const db = await import("./db");
    ({ sql } = db);
    await (await import("./crm")).ensureCrmSchema();
    agent = await import("./model-agent");
    inquiry = await import("./inquiry");
    const base = {
      age: 25,
      languages: ["ru"],
      interests: [],
      short_intro: "",
      bio: "",
      height_cm: null,
      availability: "available" as const,
      travel_available: false,
      featured: false,
      city_slug: "moscow",
      status: "published" as const,
    };
    profileId = await db.insertProfile({ ...base, name: "Diana" });
    agencyProfileId = await db.insertProfile({ ...base, name: "Agency" });
    await agent.ensureModelAgentSchema();
    await sql()`UPDATE profiles SET chat_tg_id = ${MODEL} WHERE id = ${profileId}`;
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await sql().end();
  });

  const request = (pid: string, contact: string, extra: Record<string, unknown> = {}) =>
    inquiry.deliverInquiry({
      profileId: pid,
      name: "Гость",
      city: "Москва",
      method: "telegram",
      contact,
      locale: "ru",
      date: day,
      duration: "3 часа",
      ...extra,
    });

  it("queues only profiles whose model linked her own account", async () => {
    await request(agencyProfileId, "@a1");
    const r = await request(profileId, "@a2");
    expect(r.ok).toBe(true);
    const tasks = await agent.takeAgentTasks();
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({
      profileName: "Diana",
      responder: MODEL,
      day,
      decision: { kind: "ask" },
    });
    // Claimed: a second sweep does not take it again.
    expect(await agent.takeAgentTasks()).toHaveLength(0);
  });

  it("takes her one answer, then refuses a second", async () => {
    const [row] = await sql()<{ id: string }[]>`
      SELECT id FROM model_agent_asks WHERE state = 'deciding'`;
    await agent.settleAgentTask(row.id, "asked", { messageId: 77 });
    expect(await agent.answerAgentAsk(row.id, 1234, true)).toBeNull(); // not her
    const yes = await agent.answerAgentAsk(row.id, MODEL, true);
    expect(yes).toMatchObject({ profileName: "Diana", guestName: "Гость", messageId: 77 });
    expect(await agent.answerAgentAsk(row.id, MODEL, false)).toBeNull();
  });

  it("declines by her rules and her calendar", async () => {
    await agent.saveAgentRules(profileId, {
      ...DEFAULT_RULES,
      days: DEFAULT_RULES.days.filter((d) => d !== weekdayOf(day)),
    });
    await request(profileId, "@a3");
    const [t] = await agent.takeAgentTasks();
    expect(t.decision.kind).toBe("decline");

    await agent.saveAgentRules(profileId, DEFAULT_RULES);
    await sql()`INSERT INTO profile_busy_days (profile_id, day) VALUES (${profileId}, ${day})`;
    await request(profileId, "@a4");
    const [busy] = await agent.takeAgentTasks();
    expect(busy.decision).toMatchObject({ kind: "decline" });
  });

  it("closes questions left unanswered", async () => {
    await sql()`DELETE FROM profile_busy_days`;
    await request(profileId, "@a5", { duration: "2 часа" });
    const [t] = await agent.takeAgentTasks();
    await agent.settleAgentTask(t.askId, "asked", { messageId: 9 });
    await sql()`UPDATE model_agent_asks SET asked_at = now() - interval '1 hour' WHERE id = ${t.askId}`;
    const expired = await agent.expireAgentAsks();
    expect(expired).toEqual([expect.objectContaining({ responder: MODEL, messageId: 9 })]);
    expect(await agent.answerAgentAsk(t.askId, MODEL, true)).toBeNull();
  });
});
