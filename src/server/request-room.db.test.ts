import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("private request room (real DB)", () => {
  let sql: typeof import("./db").sql;
  let rooms: typeof import("./request-room");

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
        itinerary: {
          legs: [
            {
              citySlug: "dubai",
              startAt: "2026-10-22T10:00:00+04:00",
              endAt: "2026-10-22T12:00:00+04:00",
            },
            {
              citySlug: "abu-dhabi",
              startAt: "2026-10-22T14:30:00+04:00",
              endAt: "2026-10-22T16:30:00+04:00",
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
          date: "2026-10-22",
          availability: "confirmed",
          amountMinor: 1400,
          currency: "AED",
          validUntil: "2026-10-23T00:00:00.000Z",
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
        date: "2026-10-22",
        availability: "confirmed",
        amountMinor: 1400,
        currency: "AED",
        validUntil: "2026-10-23T00:00:00.000Z",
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
    const quote = await rooms.transitionRequestRoom(
      created.room.id,
      { id: 902, role: "manager" },
      "quote",
      availability.room.version,
      "transition-db-planner-concierge-3",
    );
    expect(quote.room.state).toBe("quote");
  });
});
