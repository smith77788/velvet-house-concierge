import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";
import { addDays, todayKey } from "@/lib/calendar";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("model cabinet durable profile controls", () => {
  let db: typeof import("./db");
  let studio: typeof import("./studio");
  let profileId: string;
  const modelId = 71_001;

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(url!, "studio_cabinet");
    db = await import("./db");
    studio = await import("./studio");
    await db.ensureSchema();
    await studio.ensureStudioSchema();
    profileId = await db.insertProfile({
      name: "Кабинет тест",
      age: 25,
      city_slug: "dubai",
      languages: ["English"],
      interests: [],
      short_intro: "",
      bio: "Тестовая анкета",
      height_cm: 170,
      availability: "available",
      travel_available: true,
      featured: false,
      status: "published",
      source_chat_id: null,
      source_message_id: null,
    });
    await db.sql()`UPDATE profiles SET chat_tg_id = ${modelId} WHERE id = ${profileId}`;
  });

  afterAll(async () => {
    if (profileId) await db.deleteProfile(profileId);
    await db.closeDb();
  });

  it("updates locations and availability atomically and replays the same key", async () => {
    const input = {
      availability: "limited" as const,
      travelAvailable: false,
      locations: [
        { citySlug: "dubai", primary: true, order: 0 },
        { citySlug: "abu-dhabi", primary: false, order: 1 },
      ],
    };
    const first = await studio.updateStudioProfile(modelId, profileId, input, "studio-profile-1");
    const replay = await studio.updateStudioProfile(modelId, profileId, input, "studio-profile-1");
    expect(first).toMatchObject({ ok: true, replayed: false, availability: "limited" });
    expect(replay).toMatchObject({ ok: true, replayed: true, locations: input.locations });

    const profile = await db.getProfileById(profileId);
    expect(profile).toMatchObject({
      availability: "limited",
      travel_available: false,
      city_slug: "dubai",
    });
    expect(profile?.locations?.map((location) => location.city_slug)).toEqual([
      "dubai",
      "abu-dhabi",
    ]);
    const audits = await db.sql()`
      SELECT event FROM profile_audit_events WHERE profile_id = ${profileId} AND event = 'studio.profile_updated'
    `;
    expect(audits).toHaveLength(1);
  });

  it("lets the author of a self-placed listing save what the cabinet shows them", async () => {
    const author = modelId + 500;
    await db.sql()`UPDATE profiles SET owner_tg_id = ${author} WHERE id = ${profileId}`;
    try {
      expect(await studio.canManageProfile(author, profileId)).toBe(true);
      const day = new Date(Date.now() + 9 * 86_400_000).toISOString().slice(0, 10);
      const result = await studio.updateStudioAvailability(
        author,
        profileId,
        { busy: [day], free: [] },
        "studio-owner-busy-1",
      );
      expect(result).toMatchObject({ ok: true, busy: [day] });
      await studio.updateStudioAvailability(
        author,
        profileId,
        { busy: [], free: [day] },
        "studio-owner-free-1",
      );
    } finally {
      await db.sql()`UPDATE profiles SET owner_tg_id = NULL WHERE id = ${profileId}`;
    }
  });

  it("rejects IDOR, stale writes, and idempotency payload reuse", async () => {
    await expect(
      studio.updateStudioProfile(
        modelId + 1,
        profileId,
        {
          availability: "available",
          travelAvailable: true,
          locations: [{ citySlug: "dubai", primary: true, order: 0 }],
        },
        "studio-profile-idor",
      ),
    ).rejects.toThrow("FORBIDDEN");

    await expect(
      studio.updateStudioProfile(
        modelId,
        profileId,
        {
          availability: "available",
          travelAvailable: true,
          locations: [{ citySlug: "dubai", primary: true, order: 0 }],
        },
        "studio-profile-1",
      ),
    ).rejects.toThrow("IDEMPOTENCY_CONFLICT");

    await expect(
      studio.updateStudioProfile(
        modelId,
        profileId,
        {
          availability: "available",
          travelAvailable: true,
          locations: [{ citySlug: "dubai", primary: true, order: 0 }],
          expectedUpdatedAt: "2020-01-01T00:00:00.000Z",
        },
        "studio-profile-stale",
      ),
    ).rejects.toThrow("STALE_PROFILE");
  });

  it("persists busy-day audit events and makes them invisible to another actor", async () => {
    const busyDay = addDays(todayKey(), 5);
    const result = await studio.updateStudioAvailability(
      modelId,
      profileId,
      { busy: [busyDay], free: [] },
      "studio-busy-1",
    );
    expect(result).toMatchObject({ ok: true, busy: [busyDay], replayed: false });
    const replay = await studio.updateStudioAvailability(
      modelId,
      profileId,
      { busy: [busyDay], free: [] },
      "studio-busy-1",
    );
    expect(replay.replayed).toBe(true);
    const audit = await studio.studioAuditEvents(modelId, profileId);
    expect(audit.some((event) => event.event === "studio.availability_updated")).toBe(true);
    expect(await studio.studioAuditEvents(modelId + 1, profileId)).toEqual([]);
  });

  it("lets a self-placing agency edit the profile it pays for, with its own audit trail", async () => {
    const agencyId = 71_002;
    const ownProfile = await db.insertProfile({
      name: "Агентство тест",
      age: 26,
      city_slug: "dubai",
      languages: ["English"],
      interests: [],
      short_intro: "",
      bio: "Анкета агентства",
      height_cm: 168,
      availability: "available",
      travel_available: true,
      featured: false,
      status: "published",
      source_chat_id: null,
      source_message_id: null,
    });
    try {
      await db.sql()`
        UPDATE profiles SET owner_tg_id = ${agencyId}, owner_kind = 'agency' WHERE id = ${ownProfile}`;
      const updated = await studio.updateStudioProfile(
        agencyId,
        ownProfile,
        {
          availability: "limited",
          travelAvailable: true,
          locations: [{ citySlug: "dubai", primary: true, order: 0 }],
        },
        "studio-agency-owner-1",
      );
      expect(updated).toMatchObject({ ok: true, availability: "limited" });
      const audits = await studio.studioAuditEvents(agencyId, ownProfile);
      expect(audits.map((event) => event.actor)).toContain(`agency:${agencyId}`);
      await expect(
        studio.updateStudioProfile(
          modelId,
          ownProfile,
          {
            availability: "available",
            travelAvailable: true,
            locations: [{ citySlug: "dubai", primary: true, order: 0 }],
          },
          "studio-agency-owner-idor",
        ),
      ).rejects.toThrow("FORBIDDEN");
    } finally {
      await db.deleteProfile(ownProfile);
    }
  });
});
