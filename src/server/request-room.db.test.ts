import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";
import { addDays, todayKey } from "@/lib/calendar";

vi.mock("./availability-integrity", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./availability-integrity")>();
  return { ...actual, releaseAvailabilityReservation: vi.fn(actual.releaseAvailabilityReservation) };
});

/** A calendar day `n` days from today, so future-dated holds never go stale. */
const ahead = (n: number) => addDays(todayKey(), n);

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("private request room (real DB)", () => {
  let sql: typeof import("./db").sql;
  let rooms: typeof import("./request-room");
  let profileId: string;

  const snapshot = {
    profileId: null,
    profileName: "Verified profile",
    city: "Dubai",
    date: "2026-10-20",
    duration: "2 hours",
    language: "en",
    notes: "Quiet request room test",
    locale: "en" as const,
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "request_room");
    ({ sql } = await import("./db"));
    rooms = await import("./request-room");
    await rooms.ensureRequestRoomSchema();
    const [profile] = await sql()<
      { id: string }[]
    >`INSERT INTO profiles (name, city_slug, status) VALUES ('Hold test profile', 'dubai', 'published') RETURNING id`;
    profileId = profile.id;
  });

  afterAll(async () => {
    await sql().end();
  });

  it("replays duplicate creates without a second lead", async () => {
    const first = await rooms.createRequestRoom(501, snapshot, "room-db-duplicate-1");
    const second = await rooms.createRequestRoom(501, snapshot, "room-db-duplicate-1");
    expect(second.replayed).toBe(true);
    expect(second.room.id).toBe(first.room.id);
    const [count] = await sql()<
      { count: number }[]
    >`SELECT COUNT(*)::int AS count FROM leads WHERE tg_user_id = 501`;
    expect(count.count).toBe(1);
    await expect(
      rooms.createRequestRoom(501, { ...snapshot, city: "Abu Dhabi" }, "room-db-duplicate-1"),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
  });

  it("rejects a room tied to a stale profile", async () => {
    const [stale] = await sql()<
      { id: string }[]
    >`INSERT INTO profiles (name, city_slug, status, updated_at)
       VALUES ('Stale room profile', 'dubai', 'published', now() + interval '1 day')
       RETURNING id`;
    await expect(
      rooms.createRequestRoom(
        509,
        { ...snapshot, profileId: stale.id, profileName: "Stale room profile" },
        "room-db-stale-profile-1",
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("rejects an owner reading another actor's room", async () => {
    const created = await rooms.createRequestRoom(502, snapshot, "room-db-owner-1");
    await expect(
      rooms.getRequestRoom(created.room.id, { id: 503, role: "client" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("allows only one concurrent manager update for one room version", async () => {
    const created = await rooms.createRequestRoom(504, snapshot, "room-db-race-1");
    const attempts = await Promise.allSettled([
      rooms.transitionRequestRoom(
        created.room.id,
        { id: 900, role: "manager" },
        "matching",
        1,
        "transition-race-a",
      ),
      rooms.transitionRequestRoom(
        created.room.id,
        { id: 901, role: "manager" },
        "matching",
        1,
        "transition-race-b",
      ),
    ]);
    expect(attempts.filter((item) => item.status === "fulfilled")).toHaveLength(1);
    expect(
      attempts.filter((item) => item.status === "rejected").map((item) => item.reason.code),
    ).toContain("CONCURRENT_UPDATE");
  });

  it("rejects invalid transitions before mutating state", async () => {
    const created = await rooms.createRequestRoom(505, snapshot, "room-db-invalid-1");
    await expect(
      rooms.transitionRequestRoom(
        created.room.id,
        { id: 900, role: "manager" },
        "payment",
        1,
        "transition-invalid-a",
      ),
    ).rejects.toMatchObject({ code: "INVALID_TRANSITION" });
    const current = await rooms.getRequestRoom(created.room.id, { id: 505, role: "client" });
    expect(current?.state).toBe("received");
  });

  it("blocks payment after a commitment expires", async () => {
    const created = await rooms.createRequestRoom(506, snapshot, "room-db-stale-1");
    const committed = await rooms.addRequestRoomCommitment(
      created.room.id,
      900,
      {
        ...snapshot,
        availability: "confirmed",
        amountMinor: 1000,
        currency: "AED",
        validUntil: "2020-01-01T00:00:00.000Z",
      },
      1,
      "commitment-stale-1",
    );
    const matching = await rooms.transitionRequestRoom(
      created.room.id,
      { id: 900, role: "manager" },
      "matching",
      committed.room.version,
      "transition-stale-a",
    );
    const available = await rooms.transitionRequestRoom(
      created.room.id,
      { id: 900, role: "manager" },
      "availability",
      matching.room.version,
      "transition-stale-b",
    );
    const quoted = await rooms.transitionRequestRoom(
      created.room.id,
      { id: 900, role: "manager" },
      "quote",
      available.room.version,
      "transition-stale-c",
    );
    await expect(
      rooms.transitionRequestRoom(
        created.room.id,
        { id: 900, role: "manager" },
        "payment",
        quoted.room.version,
        "transition-stale-d",
      ),
    ).rejects.toMatchObject({ code: "STALE_QUOTE" });
  });

  it("blocks confirmed conditions while city legs conflict and replays a rescue update", async () => {
    const conflicted = await rooms.createRequestRoom(
      507,
      {
        ...snapshot,
        itinerary: {
          legs: [
            {
              citySlug: "dubai",
              startAt: "2026-10-20T10:00:00+04:00",
              endAt: "2026-10-20T14:00:00+04:00",
            },
            {
              citySlug: "abu-dhabi",
              startAt: "2026-10-20T13:00:00+04:00",
              endAt: "2026-10-20T15:00:00+04:00",
            },
          ],
          defaultTransferBufferMinutes: 120,
        },
      },
      "room-db-planner-conflict-1",
    );
    expect(conflicted.room.planner?.status).toBe("conflict");
    await expect(
      rooms.addRequestRoomCommitment(
        conflicted.room.id,
        901,
        {
          city: "Dubai → Abu Dhabi",
          date: "2026-10-20",
          availability: "confirmed",
          amountMinor: 1000,
          currency: "AED",
        },
        conflicted.room.version,
        "commitment-db-planner-conflict-1",
      ),
    ).rejects.toMatchObject({ code: "PLANNER_CONFLICT" });

    const rescued = await rooms.updateRequestRoomItinerary(
      conflicted.room.id,
      { id: 507, role: "client" },
      {
        legs: [
          {
            citySlug: "dubai",
            startAt: "2026-10-20T10:00:00+04:00",
            endAt: "2026-10-20T14:00:00+04:00",
          },
        ],
      },
      conflicted.room.version,
      "itinerary-db-planner-rescue-1",
    );
    expect(rescued.room.planner?.status).toBe("ready");
    const replay = await rooms.updateRequestRoomItinerary(
      conflicted.room.id,
      { id: 507, role: "client" },
      {
        legs: [
          {
            citySlug: "dubai",
            startAt: "2026-10-20T10:00:00+04:00",
            endAt: "2026-10-20T14:00:00+04:00",
          },
        ],
      },
      conflicted.room.version,
      "itinerary-db-planner-rescue-1",
    );
    expect(replay.replayed).toBe(true);
    expect(replay.room.version).toBe(rescued.room.version);
  });

  it("requires explicit concierge review for a valid multi-city route", async () => {
    const created = await rooms.createRequestRoom(
      508,
      {
        ...snapshot,
        profileId,
        itinerary: {
          legs: [
            {
              citySlug: "dubai",
              startAt: `${ahead(30)}T10:00:00+04:00`,
              endAt: `${ahead(30)}T12:00:00+04:00`,
            },
            {
              citySlug: "abu-dhabi",
              startAt: `${ahead(30)}T14:30:00+04:00`,
              endAt: `${ahead(30)}T16:30:00+04:00`,
            },
          ],
        },
      },
      "room-db-planner-concierge-1",
    );
    expect(created.room.planner?.status).toBe("needs_concierge");
    await expect(
      rooms.addRequestRoomCommitment(
        created.room.id,
        902,
        {
          city: "Dubai → Abu Dhabi",
          date: ahead(30),
          availability: "confirmed",
          amountMinor: 1400,
          currency: "AED",
          validUntil: `${ahead(31)}T00:00:00.000Z`,
        },
        created.room.version,
        "commitment-db-planner-concierge-1",
      ),
    ).rejects.toMatchObject({ code: "PLANNER_NEEDS_CONCIERGE" });

    const committed = await rooms.addRequestRoomCommitment(
      created.room.id,
      902,
      {
        city: "Dubai → Abu Dhabi",
        date: ahead(30),
        availability: "confirmed",
        amountMinor: 1400,
        currency: "AED",
        validUntil: `${ahead(31)}T00:00:00.000Z`,
        plannerAcknowledged: true,
      },
      created.room.version,
      "commitment-db-planner-concierge-2",
    );
    const matching = await rooms.transitionRequestRoom(
      created.room.id,
      { id: 902, role: "manager" },
      "matching",
      committed.room.version,
      "transition-db-planner-concierge-1",
    );
    const availability = await rooms.transitionRequestRoom(
      created.room.id,
      { id: 902, role: "manager" },
      "availability",
      matching.room.version,
      "transition-db-planner-concierge-2",
    );
    const held = await rooms.createRequestRoomAvailabilityHold(
      created.room.id,
      { id: 902, role: "manager" },
      5,
      availability.room.version,
      "hold-db-planner-concierge-1",
    );
    expect(held.room.availabilityHold?.state).toBe("held");
    const confirmed = await rooms.confirmRequestRoomAvailabilityHold(
      created.room.id,
      { id: 902, role: "manager" },
      15,
      held.room.version,
      "confirm-db-planner-concierge-1",
    );
    expect(confirmed.room.availabilityHold?.state).toBe("confirmed");
    const quote = await rooms.transitionRequestRoom(
      created.room.id,
      { id: 902, role: "manager" },
      "quote",
      confirmed.room.version,
      "transition-db-planner-concierge-3",
    );
    expect(quote.room.state).toBe("quote");
  });

  async function preparedMultiCityRoom(tgUserId: number, suffix: string, date: string) {
    const created = await rooms.createRequestRoom(
      tgUserId,
      {
        ...snapshot,
        profileId,
        itinerary: {
          legs: [
            {
              citySlug: "dubai",
              startAt: `${date}T10:00:00+04:00`,
              endAt: `${date}T12:00:00+04:00`,
            },
            {
              citySlug: "abu-dhabi",
              startAt: `${date}T14:30:00+04:00`,
              endAt: `${date}T16:30:00+04:00`,
            },
          ],
        },
      },
      `${suffix}-create`,
    );
    const committed = await rooms.addRequestRoomCommitment(
      created.room.id,
      950,
      {
        city: "Dubai → Abu Dhabi",
        date,
        availability: "confirmed",
        amountMinor: 1500,
        currency: "AED",
        validUntil: `${date}T23:00:00.000Z`,
        plannerAcknowledged: true,
      },
      created.room.version,
      `${suffix}-commitment`,
    );
    const matching = await rooms.transitionRequestRoom(
      created.room.id,
      { id: 950, role: "manager" },
      "matching",
      committed.room.version,
      `${suffix}-matching`,
    );
    return rooms.transitionRequestRoom(
      created.room.id,
      { id: 950, role: "manager" },
      "availability",
      matching.room.version,
      `${suffix}-availability`,
    );
  }

  it("requires manager confirmation for every itinerary leg and blocks client IDOR", async () => {
    const prepared = await preparedMultiCityRoom(509, "hold-required", ahead(40));
    await expect(
      rooms.createRequestRoomAvailabilityHold(
        prepared.room.id,
        { id: 509, role: "client" },
        5,
        prepared.room.version,
        "hold-client-idor-1",
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    const held = await rooms.createRequestRoomAvailabilityHold(
      prepared.room.id,
      { id: 950, role: "manager" },
      5,
      prepared.room.version,
      "hold-required-manager-1",
    );
    expect(held.room.availabilityHold).toMatchObject({ state: "held", legCount: 2 });
    const replay = await rooms.createRequestRoomAvailabilityHold(
      prepared.room.id,
      { id: 950, role: "manager" },
      5,
      prepared.room.version,
      "hold-required-manager-1",
    );
    expect(replay.replayed).toBe(true);
    expect(replay.room.availabilityHold?.id).toBe(held.room.availabilityHold?.id);
  });

  it("omits raw reservation release errors and still releases the remaining hold legs", async () => {
    const prepared = await preparedMultiCityRoom(514, "hold-log", ahead(41));
    const manager = { id: 950, role: "manager" as const };
    const held = await rooms.createRequestRoomAvailabilityHold(
      prepared.room.id,
      manager,
      5,
      prepared.room.version,
      "hold-log-manager-1",
    );
    const availability = await import("./availability-integrity");
    const release = vi.mocked(availability.releaseAvailabilityReservation);
    const fixture = Object.assign(new Error("synthetic reservation failure"), {
      detail: "synthetic private database detail",
    });
    const logs = vi.spyOn(console, "error").mockImplementation(() => {});
    release.mockClear().mockRejectedValueOnce(fixture);
    try {
      const result = await rooms.releaseRequestRoomAvailabilityHold(
        prepared.room.id,
        manager,
        held.room.version,
        "hold-log-release-1",
      );
      expect(result).toMatchObject({ room: { availabilityHold: { state: "released" } } });
      expect(release).toHaveBeenCalledTimes(2);
      expect(logs.mock.calls).toEqual([["[request-room] availability reservation release failed:"]]);
    } finally {
      release.mockReset();
      logs.mockRestore();
    }
  });

  it("releases a hold when the itinerary changes and rejects the stale commitment", async () => {
    const prepared = await preparedMultiCityRoom(510, "hold-stale", ahead(42));
    const held = await rooms.createRequestRoomAvailabilityHold(
      prepared.room.id,
      { id: 950, role: "manager" },
      5,
      prepared.room.version,
      "hold-stale-manager-1",
    );
    const changed = await rooms.updateRequestRoomItinerary(
      prepared.room.id,
      { id: 510, role: "client" },
      {
        legs: [
          {
            citySlug: "dubai",
            startAt: `${ahead(42)}T11:00:00+04:00`,
            endAt: `${ahead(42)}T13:00:00+04:00`,
          },
          {
            citySlug: "abu-dhabi",
            startAt: `${ahead(42)}T15:30:00+04:00`,
            endAt: `${ahead(42)}T17:30:00+04:00`,
          },
        ],
      },
      held.room.version,
      "itinerary-hold-stale-1",
    );
    expect(changed.room.availabilityHold?.state).toBe("released");
    await expect(
      rooms.transitionRequestRoom(
        prepared.room.id,
        { id: 950, role: "manager" },
        "quote",
        changed.room.version,
        "transition-hold-stale-quote-1",
      ),
    ).rejects.toMatchObject({ code: "PLANNER_COMMITMENT_STALE" });
  });

  it("allows only one hold preparation for a room version", async () => {
    const prepared = await preparedMultiCityRoom(511, "hold-race", ahead(44));
    const attempts = await Promise.allSettled([
      rooms.createRequestRoomAvailabilityHold(
        prepared.room.id,
        { id: 950, role: "manager" },
        5,
        prepared.room.version,
        "hold-race-a-1",
      ),
      rooms.createRequestRoomAvailabilityHold(
        prepared.room.id,
        { id: 951, role: "manager" },
        5,
        prepared.room.version,
        "hold-race-b-1",
      ),
    ]);
    expect(attempts.filter((item) => item.status === "fulfilled")).toHaveLength(1);
    expect(
      attempts.filter((item) => item.status === "rejected").map((item) => item.reason.code),
    ).toEqual(expect.arrayContaining(["AVAILABILITY_HOLD_IN_PROGRESS"]));
  });

  it("rejects a route that overlaps a known busy calendar day", async () => {
    const prepared = await preparedMultiCityRoom(513, "hold-busy", ahead(48));
    await sql()`INSERT INTO profile_busy_days (profile_id, day) VALUES (${profileId}::uuid, ${ahead(48)}::date) ON CONFLICT DO NOTHING`;
    await expect(
      rooms.createRequestRoomAvailabilityHold(
        prepared.room.id,
        { id: 950, role: "manager" },
        5,
        prepared.room.version,
        "hold-busy-manager-1",
      ),
    ).rejects.toMatchObject({ code: "AVAILABILITY_CONFLICT" });
  });

  it("fails closed when an underlying reservation expires", async () => {
    const prepared = await preparedMultiCityRoom(512, "hold-expiry", ahead(46));
    const held = await rooms.createRequestRoomAvailabilityHold(
      prepared.room.id,
      { id: 950, role: "manager" },
      5,
      prepared.room.version,
      "hold-expiry-manager-1",
    );
    const confirmed = await rooms.confirmRequestRoomAvailabilityHold(
      prepared.room.id,
      { id: 950, role: "manager" },
      15,
      held.room.version,
      "confirm-expiry-manager-1",
    );
    const holdId = confirmed.room.availabilityHold?.id;
    expect(holdId).toBeTruthy();
    if (!holdId) throw new Error("availability hold was not created");
    const [group] = await sql()<
      { reservation_ids: string[] }[]
    >`SELECT reservation_ids FROM request_room_availability_holds WHERE id = ${holdId}::uuid`;
    expect(group).toBeTruthy();
    if (!group) throw new Error("availability hold group was not persisted");
    await sql()`UPDATE availability_integrity_reservations SET expires_at = '2020-01-01T00:00:00Z' WHERE id = ANY(${group.reservation_ids}::uuid[])`;
    const expired = await rooms.getRequestRoom(confirmed.room.id, { id: 512, role: "client" });
    expect(expired?.availabilityHold?.state).toBe("expired");
    await expect(
      rooms.transitionRequestRoom(
        confirmed.room.id,
        { id: 950, role: "manager" },
        "quote",
        confirmed.room.version,
        "transition-expiry-quote-1",
      ),
    ).rejects.toMatchObject({ code: "AVAILABILITY_HOLD_STALE" });
  });

  it("keeps the itinerary fixed once a quote is offered, and holds the confirmed slot", async () => {
    const prepared = await preparedMultiCityRoom(516, "itinerary-locked", ahead(81));
    const held = await rooms.createRequestRoomAvailabilityHold(
      prepared.room.id,
      { id: 950, role: "manager" },
      5,
      prepared.room.version,
      "itinerary-locked-hold",
    );
    const confirmed = await rooms.confirmRequestRoomAvailabilityHold(
      prepared.room.id,
      { id: 950, role: "manager" },
      15,
      held.room.version,
      "itinerary-locked-confirm",
    );
    const quote = await rooms.transitionRequestRoom(
      prepared.room.id,
      { id: 950, role: "manager" },
      "quote",
      confirmed.room.version,
      "itinerary-locked-quote",
    );
    await expect(
      rooms.updateRequestRoomItinerary(
        prepared.room.id,
        { id: 516, role: "client" },
        null,
        quote.room.version,
        "itinerary-locked-client-edit",
      ),
    ).rejects.toMatchObject({ code: "INVALID_TRANSITION" });
    const after = await rooms.getRequestRoom(prepared.room.id, { id: 516, role: "client" });
    expect(after?.availabilityHold?.state).toBe("confirmed");
    expect(after?.snapshot.itinerary?.legs).toHaveLength(2);
  });

  it("replays a double-tapped transition instead of reporting a conflict", async () => {
    const created = await rooms.createRequestRoom(514, snapshot, "room-db-double-tap");
    const [a, b] = await Promise.all([
      rooms.transitionRequestRoom(
        created.room.id,
        { id: 900, role: "manager" },
        "matching",
        1,
        "transition-double-tap",
      ),
      rooms.transitionRequestRoom(
        created.room.id,
        { id: 900, role: "manager" },
        "matching",
        1,
        "transition-double-tap",
      ),
    ]);
    expect([a.replayed, b.replayed].sort()).toEqual([false, true]);
    expect(b.room.state).toBe("matching");
  });

  it("names the linked profile as stored, not as the page sent it", async () => {
    const created = await rooms.createRequestRoom(
      515,
      { ...snapshot, profileId, profileName: "<b>Someone else</b>" },
      "room-db-canonical-name",
    );
    expect(created.room.snapshot.profileName).toBe("Hold test profile");
    const [lead] = await sql()<{ profile_name: string }[]>`
      SELECT profile_name FROM leads WHERE id = ${created.room.leadId}::uuid`;
    expect(lead.profile_name).toBe("Hold test profile");
  });

  it("does not hand a room to another guest replaying its owner's key", async () => {
    const created = await rooms.createRequestRoom(560, snapshot, "room-db-itinerary-quote");
    const legs = {
      legs: [
        {
          citySlug: "dubai",
          startAt: "2026-10-20T10:00:00+04:00",
          endAt: "2026-10-20T14:00:00+04:00",
        },
      ],
    };
    const early = await rooms.updateRequestRoomItinerary(
      created.room.id,
      { id: 560, role: "client" },
      legs,
      created.room.version,
      "room-db-itinerary-early",
    );
    // Someone else's key replay does not hand them the room.
    await expect(
      rooms.updateRequestRoomItinerary(
        created.room.id,
        { id: 561, role: "client" },
        legs,
        created.room.version,
        "room-db-itinerary-early",
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await sql()`UPDATE request_rooms SET state = 'quote' WHERE id = ${created.room.id}::uuid`;
    await expect(
      rooms.updateRequestRoomItinerary(
        created.room.id,
        { id: 560, role: "client" },
        null,
        early.room.version,
        "room-db-itinerary-late",
      ),
    ).rejects.toMatchObject({ code: "INVALID_TRANSITION" });
  });
});
