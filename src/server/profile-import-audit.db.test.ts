import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("profile import provenance and operator audit", () => {
  let db: typeof import("./db");
  let profileId: string;
  let raceProfileId: string | undefined;

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(url!, "profile-import-audit");
    db = await import("./db");
    await db.ensureSchema();
    profileId = await db.insertProfile({
      name: "Алина",
      age: 24,
      city_slug: "moscow",
      languages: ["Русский"],
      interests: [],
      short_intro: "",
      bio: "Тестовая анкета",
      height_cm: 175,
      availability: "available",
      travel_available: true,
      featured: false,
      status: "draft",
      source_chat_id: -100,
      source_message_id: 42,
      auditActor: "telegram:777",
      provenance: {
        kind: "telegram",
        chatId: -100,
        messageId: 42,
        receivedAt: "2026-10-12T00:00:00.000Z",
        rawText: "Имя: Алина\nВозраст: 24",
        metadata: { operatorId: 777, skippedMedia: 1 },
      },
    });
  });

  afterAll(async () => {
    if (profileId) await db.deleteProfile(profileId);
    if (raceProfileId && raceProfileId !== profileId) await db.deleteProfile(raceProfileId);
    await db?.closeDb();
  });

  it("stores bounded source provenance and the creating operator", async () => {
    const profile = await db.getProfileById(profileId);
    expect(profile?.source_payload).toMatchObject({
      kind: "telegram",
      chatId: -100,
      messageId: 42,
      metadata: { operatorId: 777, skippedMedia: 1 },
    });
    const sql = db.sql();
    const events = await sql<{ event: string; actor: string }[]>`
      SELECT event, actor FROM profile_audit_events
      WHERE profile_id = ${profileId} ORDER BY id ASC
    `;
    expect(events[0]).toMatchObject({ event: "created", actor: "telegram:777" });
  });

  it("updates source provenance and leaves an explicit update audit", async () => {
    await db.updateProfile(profileId, {
      bio: "Обновлённая анкета",
      source_chat_id: -100,
      source_message_id: 43,
      auditActor: "telegram:778",
      provenance: {
        kind: "telegram",
        chatId: -100,
        messageId: 43,
        receivedAt: "2026-10-12T00:05:00.000Z",
        rawText: "Имя: Алина\nВозраст: 24\nОписание: обновлено",
        metadata: { operatorId: 778, skippedMedia: 0 },
      },
    });
    const profile = await db.getProfileById(profileId);
    expect(profile?.source_payload).toMatchObject({ messageId: 43, metadata: { operatorId: 778 } });
    const sql = db.sql();
    const events = await sql<{ event: string; actor: string }[]>`
      SELECT event, actor FROM profile_audit_events
      WHERE profile_id = ${profileId} ORDER BY id DESC LIMIT 1
    `;
    expect(events[0]).toMatchObject({ event: "updated", actor: "telegram:778" });
  });

  it("serializes equivalent imports from different source messages", async () => {
    const base: import("./db").NewProfile = {
      name: "Гонка",
      age: 29,
      city_slug: "dubai",
      languages: ["Английский"],
      interests: ["Искусство"],
      short_intro: "Вечер в Дубае.",
      bio: "Проверка конкурентного импорта",
      height_cm: 170,
      availability: "available",
      travel_available: true,
      featured: false,
      status: "draft",
    };
    const [first, second] = await Promise.all([
      db.insertProfileResult({ ...base, source_chat_id: -100, source_message_id: 51 }),
      db.insertProfileResult({ ...base, source_chat_id: -100, source_message_id: 52 }),
    ]);
    raceProfileId = first.id;
    expect(second.id).toBe(first.id);
    expect([first.created, second.created].sort()).toEqual([false, true]);
    const profile = await db.getProfileById(first.id);
    expect(profile?.canonical_fingerprint).toBeTruthy();
    const sql = db.sql();
    const rows = await sql<{ count: number }[]>`
      SELECT COUNT(*)::int AS count FROM profiles WHERE canonical_fingerprint = ${profile!.canonical_fingerprint}
    `;
    expect(rows[0]?.count).toBe(1);
  });
});
