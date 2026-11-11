import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// "Пора написать моделям" against a real Postgres.

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("fading models (real DB)", () => {
  let db: typeof import("./db");
  let fm: typeof import("./fading-models");

  async function profile(name: string) {
    return db.insertProfile({
      age: 25,
      languages: ["ru"],
      interests: [],
      short_intro: "",
      bio: "",
      height_cm: null,
      availability: "available",
      travel_available: false,
      featured: false,
      status: "published",
      name,
      city_slug: "moscow",
    });
  }
  async function lead(profileId: string) {
    const id = await db.insertLead({
      name: "x",
      city: "moscow",
      method: "telegram",
      contact: "@x",
      locale: "ru",
      tg_user_id: 50,
    });
    await db.sql()`UPDATE leads SET profile_id = ${profileId} WHERE id = ${id}`;
    return id;
  }
  async function ask(profileId: string, state: string) {
    const leadId = await lead(profileId);
    await db.sql()`INSERT INTO model_agent_asks (lead_id, profile_id, responder_tg_id, state)
      VALUES (${leadId}, ${profileId}, 7, ${state})`;
  }
  let guest = 100;
  async function chat(profileId: string, lastSender: string, hoursAgo: number) {
    const [c] = await db.sql()<{ id: string }[]>`
      INSERT INTO model_chats (profile_id, client_tg_id, recipient_tg_id)
        VALUES (${profileId}, ${++guest}, 7) RETURNING id`;
    await db.sql()`INSERT INTO model_chat_messages (chat_id, sender, text, created_at)
      VALUES (${c.id}, ${lastSender}, 'hi', now() - make_interval(hours => ${hoursAgo}))`;
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "fading");
    db = await import("./db");
    fm = await import("./fading-models");
    await (await import("./model-agent")).ensureModelAgentSchema();
    await (await import("./model-chat")).ensureModelChatSchema();
  });

  afterAll(async () => {
    await db.sql().end();
  });

  it("names models who let the agent expire, leave guests waiting, or never update", async () => {
    const quiet = await profile("Quiet");
    await ask(quiet, "expired");
    await ask(quiet, "expired");
    const busy = await profile("Busy"); // answered once: still with us
    await ask(busy, "expired");
    await ask(busy, "expired");
    await ask(busy, "yes");
    const silent = await profile("Silent");
    await chat(silent, "client", 30);
    await chat(silent, "client", 48);
    await chat(silent, "client", 2); // too fresh to count
    const fine = await profile("Fine");
    await chat(fine, "model", 30);
    const old = await profile("Old");
    await db.sql()`UPDATE profiles SET updated_at = now() - interval '90 days' WHERE id = ${old}`;

    const got = await fm.getFadingModels();
    expect(got.map((m) => m.name)).toEqual(["Quiet", "Old", "Silent"]);
    expect(fm.fadingReasons(got[0])).toEqual(["agent"]);
    expect(got[2].silentChats).toBe(2);
    const text = fm.fadingText(got);
    expect(text).toContain("не ответила агенту 2 раз");
    expect(text).toContain("2 гостей ждут ответа в чате");
    expect(text).toContain("анкету не обновляли 90 дн.");
    expect(text).toContain("заявок: 2");
  });
});
