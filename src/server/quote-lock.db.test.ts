import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("Quote Lock database workflow", () => {
  let sql: typeof import("./db").sql;
  let closeDb: typeof import("./db").closeDb;
  let quote: typeof import("./quote-lock");
  let roomId = "";
  let quoteId = "";
  let expiry = "";

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "quote_lock");
    ({ sql, closeDb } = await import("./db"));
    quote = await import("./quote-lock");
    await quote.ensureQuoteLockSchema();
    const [lead] = await sql()<{ id: string }[]>`
      INSERT INTO leads ${sql()({ name: "Guest", city: "Dubai", method: "telegram", contact: "test", locale: "en", status: "new" })}
      RETURNING id`;
    expiry = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const [room] = await sql()<{ id: string }[]>`
      INSERT INTO request_rooms ${sql()({
        lead_id: lead.id,
        actor_tg_id: 42,
        state: "quote",
        version: 1,
        idempotency_key: "db-quote-room-1",
        snapshot: JSON.stringify({
          profileId: null,
          profileName: "Ava",
          city: "Dubai",
          date: "2026-10-20",
          duration: "2 hours",
          language: "English",
          notes: null,
          locale: "en",
        }),
        current_commitment_version: 1,
      })}
      RETURNING id`;
    roomId = room.id;
    await sql()`
      INSERT INTO request_room_commitments ${sql()({
        room_id: roomId,
        version: 1,
        status: "active",
        idempotency_key: "db-quote-commitment-1",
        conditions: JSON.stringify({
          city: "Dubai",
          date: "2026-10-20",
          duration: "2 hours",
          availability: "confirmed",
          amountMinor: 1200,
          currency: "AED",
          paymentReference: null,
          paymentVerifiedAt: null,
          validUntil: expiry,
          notes: null,
          plannerAcknowledged: true,
        }),
        diff: "{}",
        created_by: 9001,
      })}`;
  });

  afterAll(async () => {
    await closeDb();
  });

  it("keeps payment and refund transitions idempotent and reference-bound", async () => {
    const created = await quote.createQuoteLock(
      roomId,
      9001,
      {
        lines: [{ label: "Concierge request", amountMinor: 1200 }],
        amountMinor: 1200,
        currency: "AED",
        starsAmount: 150,
        validUntil: expiry,
      },
      "db-quote-create-1",
    );
    quoteId = created.quote.id;
    expect(created.quote.state).toBe("locked");

    const replay = await quote.createQuoteLock(
      roomId,
      9001,
      {
        lines: [{ label: "Concierge request", amountMinor: 1200 }],
        amountMinor: 1200,
        currency: "AED",
        starsAmount: 150,
        validUntil: expiry,
      },
      "db-quote-create-1",
    );
    expect(replay.replayed).toBe(true);
    expect(replay.quote.id).toBe(quoteId);

    await expect(
      quote.requestQuotePayment(
        quoteId,
        42,
        "db-quote-pay-wrong-room",
        "00000000-0000-4000-8000-000000000099",
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect((await quote.requestQuotePayment(quoteId, 42, "db-quote-pay-1")).quote.state).toBe(
      "payment_pending",
    );
    const paid = await quote.bindQuoteStarsPayment(
      quoteId,
      42,
      { currency: "XTR", totalAmount: 150, chargeId: "telegram-charge-42" },
      "db-quote-paid-1",
    );
    expect(paid.quote.state).toBe("paid");
    const managerPaid = await quote.getQuoteLock(roomId, { id: 9001, role: "manager" });
    expect(managerPaid?.paymentReferenceLast4).toBe("e-42");
    expect((await quote.startQuoteRefund(quoteId, 9001, "db-quote-refund-1")).quote.state).toBe(
      "refund_pending",
    );
    const refunded = await quote.markQuoteStarsRefunded(
      quoteId,
      9001,
      "telegram-charge-42",
      "db-quote-refund-done-1",
    );
    expect(refunded.quote.state).toBe("refunded");

    const clientView = await quote.getQuoteLock(roomId, { id: 42, role: "client" });
    expect(clientView?.paymentReferenceLast4).toBeNull();
    expect(clientView?.state).toBe("refunded");
  });

  it("does not allow a provider reference to be reused", async () => {
    const created = await quote.createQuoteLock(
      roomId,
      9001,
      {
        lines: [{ label: "Second quote", amountMinor: 1200 }],
        amountMinor: 1200,
        currency: "AED",
        starsAmount: 150,
        validUntil: expiry,
      },
      "db-quote-create-2",
    );
    await expect(
      quote.bindQuoteStarsPayment(
        created.quote.id,
        42,
        { currency: "XTR", totalAmount: 150, chargeId: "telegram-charge-42" },
        "db-quote-paid-2",
      ),
    ).rejects.toMatchObject({ code: "STARS_PAYMENT_REUSED" });
  });

  it("lets a Stars invoice be paid only while the quote is open and unpaid", async () => {
    // The second quote above is still open and unpaid.
    const open = await quote.getQuoteLock(roomId, { id: 9001, role: "manager" });
    const id = open!.id;
    expect(open!.state).toBe("locked");
    await quote.saveQuoteStarsInvoice(
      id,
      9001,
      { payerTgId: 42, payload: "qs-payload-3", link: "https://t.me/$x", expiresAt: expiry },
      "db-quote-invoice-3",
    );
    expect(await quote.quoteStarsPayable(id, "qs-payload-3")).toBe(true);
    expect(await quote.quoteStarsPayable(id, "qs-old-payload")).toBe(false);
    await quote.bindQuoteStarsPayment(
      id,
      42,
      { currency: "XTR", totalAmount: 150, chargeId: "telegram-charge-43" },
      "db-quote-paid-3",
    );
    expect(await quote.quoteStarsPayable(id, "qs-payload-3")).toBe(false);
  });

  it("keeps a paid room open to the guest and refundable once the manager closes it", async () => {
    const rooms = await import("./request-room");
    const version = async () =>
      Number(
        (
          await sql()<
            { version: number }[]
          >`SELECT version FROM request_rooms WHERE id = ${roomId}::uuid`
        )[0].version,
      );
    // The third quote above is paid: the guest cannot walk away from it alone.
    await expect(
      rooms.transitionRequestRoom(
        roomId,
        { id: 42, role: "client" },
        "cancelled",
        await version(),
        "db-room-cancel-guest",
      ),
    ).rejects.toMatchObject({ code: "PAYMENT_IN_PROGRESS" });
    // Another guest cannot even replay someone else's key.
    await expect(
      rooms.transitionRequestRoom(
        roomId,
        { id: 43, role: "client" },
        "cancelled",
        await version(),
        "db-room-cancel-guest",
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    const paid = await quote.getQuoteLock(roomId, { id: 9001, role: "manager" });
    expect(paid!.state).toBe("paid");
    await rooms.transitionRequestRoom(
      roomId,
      { id: 9001, role: "manager" },
      "cancelled",
      await version(),
      "db-room-cancel-mgr",
    );

    // The money that already moved can still be returned from the app.
    expect(
      (await quote.startQuoteRefund(paid!.id, 9001, "db-quote-refund-closed")).quote.state,
    ).toBe("refund_pending");
    expect(
      (
        await quote.markQuoteStarsRefunded(
          paid!.id,
          9001,
          "telegram-charge-43",
          "db-quote-refund-closed-done",
        )
      ).quote.state,
    ).toBe("refunded");
  });

  it("takes no new Stars on a cancelled room, even through an invoice sent earlier", async () => {
    const [row] = await sql()<{ id: string }[]>`
      INSERT INTO quote_locks ${sql()({
        room_id: roomId,
        state: "locked",
        idempotency_key: "db-quote-stale-invoice",
        snapshot: JSON.stringify({}),
        snapshot_hash: "x",
        stars_invoice_payload: "qs-payload-stale",
        created_by: 9001,
        updated_by: 9001,
      })}
      RETURNING id`;
    expect(await quote.quoteStarsPayable(row.id, "qs-payload-stale")).toBe(false);
  });
});
