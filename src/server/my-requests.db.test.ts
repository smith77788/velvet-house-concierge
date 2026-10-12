import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// "My requests" in the member centre against a real Postgres: the progress
// line from the status log and a review left from the app. Telegram is stubbed.

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("my requests (real DB)", () => {
  let sql: typeof import("./db").sql;
  let mine: typeof import("./my-requests");
  const sent: Array<{ chat_id: number; text: string }> = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "my_requests");
    process.env.BOT_TOKEN = "123:test";
    process.env.ADMIN_IDS = "999";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: { body?: string }) => {
        if (init?.body) sent.push(JSON.parse(init.body));
        return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), {
          status: 200,
        });
      }),
    );
    ({ sql } = await import("./db"));
    mine = await import("./my-requests");
    await (await import("./crm")).ensureCrmSchema();
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await sql().end();
  });

  const lead = async (tg: number, status: string) => {
    const [row] = await sql()<{ id: string; status: "new"; created_at: string }[]>`
      INSERT INTO leads ${sql()({
        name: "Гость",
        city: "Москва",
        profile_name: "Алиса",
        tg_user_id: tg,
        status,
        created_at: new Date("2026-10-10T10:00:00Z"),
      })} RETURNING id, status, created_at`;
    return row;
  };

  it("shows when each step was reached", async () => {
    const l = await lead(1, "closed");
    const { recordLeadStatus } = await import("./analytics");
    await recordLeadStatus(l.id, "in_progress");
    await recordLeadStatus(l.id, "closed");
    const details = await mine.myRequestDetails([{ ...l, status: "closed" }]);
    expect(details[l.id].steps.map((s) => s.status)).toEqual(["new", "in_progress", "closed"]);
    expect(details[l.id].review).toBeNull();
  });

  it("lets the guest rate their own finished request once, then moderation sees it", async () => {
    const l = await lead(2, "closed");
    const guest = { id: 2, first_name: "Иван", last_name: "Петров" };
    sent.length = 0;
    const r = await mine.leaveReview(guest, l.id, 5, "Всё прекрасно, звоните +7 999 123 45 67");
    expect(r).toEqual({
      ok: true,
      review: { rating: 5, text: "Всё прекрасно, звоните", status: "pending" },
    });
    expect(sent.some((m) => m.chat_id === 999 && m.text.includes("Новый отзыв"))).toBe(true);
    expect(await mine.leaveReview(guest, l.id, 4, "")).toEqual({ ok: false, reason: "exists" });
    const [row] = await sql()<{ review_requested_at: string | null }[]>`
      SELECT review_requested_at FROM leads WHERE id = ${l.id}`;
    expect(row.review_requested_at).not.toBeNull();
    const details = await mine.myRequestDetails([{ ...l, status: "closed" }]);
    expect(details[l.id].review?.rating).toBe(5);
  });

  it("refuses someone else's request and one still in progress", async () => {
    const other = await lead(3, "closed");
    expect(await mine.leaveReview({ id: 4 }, other.id, 5, "")).toEqual({
      ok: false,
      reason: "missing",
    });
    const open = await lead(4, "in_progress");
    expect(await mine.leaveReview({ id: 4 }, open.id, 5, "")).toEqual({
      ok: false,
      reason: "not_closed",
    });
  });
});
