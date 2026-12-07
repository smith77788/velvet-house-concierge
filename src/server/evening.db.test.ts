import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";
import { addDays, todayKey } from "@/lib/calendar";

// «Вечер одной фразой» against a real Postgres: one sentence becomes one
// request for the managers, the right profiles' agents are asked, and the
// guest can pick only a model who said yes.

const BASE = process.env.TEST_DATABASE_URL;
const GUEST = 7070;

describe.skipIf(!BASE)("evening in one sentence (real DB)", () => {
  let sql: typeof import("./db").sql;
  let ev: typeof import("./evening");
  let agent: typeof import("./model-agent");
  const ids: Record<string, string> = {};
  const tomorrow = addDays(todayKey(), 1);

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "evening");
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
    ev = await import("./evening");
    agent = await import("./model-agent");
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
      status: "published" as const,
    };
    for (const [name, city] of [
      ["Диана", "moscow"],
      ["Алиса", "moscow"],
      ["Ника", "moscow"],
      ["Мира", "dubai"],
    ])
      ids[name] = await db.insertProfile({ ...base, name, city_slug: city });
    await ev.ensureEveningSchema();
    await sql()`UPDATE profiles SET chat_tg_id = 501 WHERE id = ${ids["Диана"]}`;
    await sql()`UPDATE profiles SET chat_tg_id = 502 WHERE id = ${ids["Алиса"]}`;
    await sql()`
      UPDATE profiles SET price_from = 30000, price_currency = 'RUB', price_unit = '2h'
      WHERE id = ${ids["Диана"]}`;
    await sql()`INSERT INTO profile_busy_days (profile_id, day) VALUES (${ids["Ника"]}, ${tomorrow})`;
    ids["Старая"] = await db.insertProfile({ ...base, name: "Старая", city_slug: "moscow" });
    await sql()`UPDATE profiles SET updated_at = now() - interval '31 days' WHERE id = ${ids["Старая"]}`;
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await sql().end();
  });

  it("reads the sentence with catalogue names and no AI configured", async () => {
    const ask = await ev.readEvening(
      "Завтра в 9 вечера на 3 часа в Москве, хочу Диану",
      todayKey(),
    );
    expect(ask).toMatchObject({
      day: tomorrow,
      time: "21:00",
      duration: "3h",
      citySlug: "moscow",
      names: ["Диана"],
    });
  });

  it("picks free profiles in the city, named and agent-backed first", async () => {
    const ask = await ev.readEvening("завтра в Москве, Алиса", todayKey());
    const c = await ev.pickCandidates(ask, GUEST);
    expect(c.map((x) => x.name)).toEqual(["Алиса", "Диана"]); // Ника busy, Мира elsewhere
    expect(c.every((x) => x.agent)).toBe(true);
    expect(c.find((x) => x.name === "Диана")?.price).toEqual({
      from: 30000,
      currency: "RUB",
      unit: "2h",
    });
    expect(c.find((x) => x.name === "Алиса")?.price).toBeNull();
  });

  it("files one request, asks each agent and lets the guest pick only a yes", async () => {
    const ask = await ev.readEvening("завтра в 21:00 в Москве на 3 часа", todayKey());
    const candidates = await ev.pickCandidates(ask, GUEST);
    const started = await ev.startEvening({
      text: "завтра в 21:00 в Москве на 3 часа",
      ask,
      candidates,
      tg: { id: GUEST, first_name: "Иван", username: "ivan" },
      locale: "ru",
    });
    expect(started).not.toBeNull();
    const [lead] = await sql()`SELECT notes, profile_id FROM leads WHERE id = ${started!.leadId}`;
    expect(lead.notes).toContain("Вечер одной фразой");
    expect(lead.profile_id).toBeNull();

    const tasks = await agent.takeAgentTasks();
    expect(tasks).toHaveLength(2);
    expect(tasks.map((t) => t.time)).toEqual(["21:00", "21:00"]); // she sees the guest's hour
    for (const t of tasks) await agent.settleAgentTask(t.askId, "asked", { messageId: 1 });
    let view = await ev.eveningForLead(started!.leadId);
    expect(view!.rows.map((r) => r.state)).toEqual(["waiting", "waiting"]);
    await ev.setEveningMessage(started!.id, 77, 9);
    expect((await ev.eveningForLead(started!.leadId))!).toMatchObject({
      messageId: 77,
      topicId: 9,
    });

    const diana = tasks.find((t) => t.profileName === "Диана")!;
    const alisa = tasks.find((t) => t.profileName === "Алиса")!;
    await agent.answerAgentAsk(diana.askId, 501, true);
    await agent.answerAgentAsk(alisa.askId, 502, false);
    view = await ev.eveningForLead(started!.leadId);
    expect(Object.fromEntries(view!.rows.map((r) => [r.name, r.state]))).toEqual({
      Диана: "yes",
      Алиса: "no",
    });

    expect(await ev.pickEvening(started!.id, GUEST, ids["Алиса"])).toBeNull(); // said no
    expect(await ev.pickEvening(started!.id, 1, ids["Диана"])).toBeNull(); // not theirs
    expect((await agent.answerAgentAsk(diana.askId, 501, true)) ?? null).toBeNull();
    const picked = await ev.pickEvening(started!.id, GUEST, ids["Диана"]);
    expect(picked?.name).toBe("Диана");
    const [after] = await sql()`SELECT profile_id FROM leads WHERE id = ${started!.leadId}`;
    expect(after.profile_id).toBe(ids["Диана"]);
    expect(await ev.pickEvening(started!.id, GUEST, ids["Диана"])).toBeNull(); // once

    const ok = await ev.confirmEvening(started!.id);
    expect(ok).toMatchObject({ name: "Диана", modelTgId: 501 });
    expect(ok!.view.state).toBe("confirmed");
    expect(await ev.confirmEvening(started!.id)).toBeNull(); // once
  });

  it("is erased with the guest", async () => {
    const { eraseGuest } = await import("./guest-erase");
    await eraseGuest(GUEST);
    const rows = await sql()`SELECT 1 FROM agent_evenings WHERE tg_user_id = ${GUEST}`;
    expect(rows).toHaveLength(0);
  });
});
