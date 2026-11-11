import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("profile services database workflow", () => {
  let sql: typeof import("./db").sql;
  let closeDb: typeof import("./db").closeDb;
  let services: typeof import("./profile-services");
  let rooms: typeof import("./request-room");
  let profileIds: string[];

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "profile_services");
    ({ sql, closeDb } = await import("./db"));
    services = await import("./profile-services");
    rooms = await import("./request-room");
    await services.ensureProfileServicesSchema();

    const profiles = await Promise.all(
      ["Profile One", "Profile Two"].map(
        (name) =>
          sql()<{ id: string }[]>`
          INSERT INTO profiles (name, city_slug) VALUES (${name}, 'dubai') RETURNING id`,
      ),
    );
    profileIds = profiles.map((rows) => rows[0].id);
  }, 30_000);

  afterAll(async () => {
    await closeDb();
  });

  it("applies and resets one override for several profiles atomically", async () => {
    await services.applyProfileServiceOverrides({
      profileIds,
      changes: [{ slug: "travel-by-arrangement", mode: "exclude" }],
    });

    const excluded = await services.listEffectiveProfileServices(profileIds);
    for (const profileId of profileIds) {
      expect(
        excluded.get(profileId)?.some((service) => service.slug === "travel-by-arrangement"),
      ).toBe(false);
    }

    await services.applyProfileServiceOverrides({
      profileIds,
      changes: [{ slug: "travel-by-arrangement", mode: "default" }],
    });
    const inherited = await services.listEffectiveProfileServices(profileIds);
    for (const profileId of profileIds) {
      expect(
        inherited.get(profileId)?.some((service) => service.slug === "travel-by-arrangement"),
      ).toBe(true);
    }
  });

  it("leaves an existing immutable request contract unchanged after catalog edits", async () => {
    await rooms.ensureRequestRoomSchema();
    const [lead] = await sql()<{ id: string }[]>`
      INSERT INTO leads (name, city, method, contact, locale, status)
      VALUES ('Guest', 'Dubai', 'telegram', 'profile-services-test', 'en', 'new')
      RETURNING id`;
    const [room] = await sql()<{ id: string }[]>`
      INSERT INTO request_rooms ${sql()({
        lead_id: lead.id,
        actor_tg_id: 42,
        state: "matching",
        version: 1,
        idempotency_key: "profile-services-room",
        snapshot: JSON.stringify({
          profileId: profileIds[0],
          profileName: "Profile One",
          city: "Dubai",
          date: "2026-11-01",
          duration: "2 hours",
          language: "en",
          notes: null,
          locale: "en",
        }),
      })}
      RETURNING id`;

    const created = await rooms.addRequestRoomCommitment(
      room.id,
      9001,
      {
        city: "Dubai",
        date: "2026-11-01",
        duration: "2 hours",
        availability: "confirmed",
        amountMinor: 1200,
        currency: "AED",
        validUntil: "2026-11-02T00:00:00.000Z",
        plannerAcknowledged: true,
      },
      1,
      "profile-services-commitment",
    );
    const before = created.commitment.serviceContract;

    const catalog = await services.listProfileServiceCatalog();
    await services.saveProfileServiceCatalog(
      catalog.map((service) => ({
        ...service,
        title: { ...service.title, ru: `${service.title.ru} — обновлено` },
      })),
    );
    const [newProfile] = await sql()<{ id: string }[]>`
      INSERT INTO profiles (name, city_slug) VALUES ('New Profile', 'dubai') RETURNING id`;
    const newProfileServices = await services.listEffectiveProfileServices([newProfile.id]);
    expect(newProfileServices.get(newProfile.id)?.[0]?.title.ru).toContain("обновлено");
    await services.applyProfileServiceOverrides({
      profileIds: [profileIds[0]],
      changes: [{ slug: "social-companionship", mode: "exclude" }],
    });

    const [row] = await sql()<{ conditions: unknown }[]>`
      SELECT conditions FROM request_room_commitments
      WHERE room_id = ${room.id}::uuid AND version = 1`;
    expect((row.conditions as { serviceContract: unknown }).serviceContract).toEqual(before);
  });

  it("adds an own service for one profile and lets others switch it on", async () => {
    const [mine, other] = profileIds;
    const added = await services.addCustomProfileService({
      title: "  Ужин в ресторане ",
      description: "Вечер в ресторане по выбору гостя.",
      forAll: false,
      profileId: mine,
    });
    expect(added.slug).toBe("uzhin-v-restorane");
    expect(added.enabled).toBe(false);

    const catalog = await services.listProfileServiceCatalog();
    expect(catalog.at(-1)?.title.ru).toBe("Ужин в ресторане");

    let effective = await services.listEffectiveProfileServices([mine, other]);
    expect(effective.get(mine)?.some((s) => s.slug === added.slug)).toBe(true);
    expect(effective.get(other)?.some((s) => s.slug === added.slug)).toBe(false);

    expect(await services.toggleProfileService(other, added.slug)).toBe(true);
    expect(await services.toggleProfileService(mine, added.slug)).toBe(false);
    effective = await services.listEffectiveProfileServices([mine, other]);
    expect(effective.get(mine)?.some((s) => s.slug === added.slug)).toBe(false);
    expect(effective.get(other)?.some((s) => s.slug === added.slug)).toBe(true);

    await expect(
      services.addCustomProfileService({ title: "ужин в ресторане", forAll: true }),
    ).rejects.toThrow(/уже есть/);

    const shared = await services.addCustomProfileService({ title: "Фотосессия", forAll: true });
    effective = await services.listEffectiveProfileServices([mine, other]);
    for (const id of [mine, other])
      expect(effective.get(id)?.some((s) => s.slug === shared.slug)).toBe(true);
  });
});
