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

  it("lets the guest cancel their own open request; managers are told, the loss is marked", async () => {
    const l = await lead(10, "in_progress");
    sent.length = 0;
    expect(await mine.cancelMyRequest({ id: 11 }, l.id)).toEqual({ ok: false, reason: "missing" });
    expect(await mine.cancelMyRequest({ id: 10 }, l.id, "Планы изменились <b>")).toEqual({
      ok: true,
    });
    const [row] = await sql()<{ status: string; outcome: string; loss_reason: string }[]>`
      SELECT status, outcome, loss_reason FROM leads WHERE id = ${l.id}`;
    expect(row).toEqual({ status: "closed", outcome: "lost", loss_reason: "cancelled" });
    const card = sent.find((m) => m.chat_id === 999 && m.text.includes("Гость отменил заявку"));
    expect(card?.text).toContain("Планы изменились &lt;b&gt;");
    // A second tap (or a manager closing first) changes nothing.
    expect(await mine.cancelMyRequest({ id: 10 }, l.id)).toEqual({ ok: false, reason: "closed" });
    const steps = (await mine.myRequestDetails([{ ...l, status: "closed" as never }]))[l.id].steps;
    expect(steps.at(-1)?.status).toBe("closed");
  });

  it("moves an open request to a new date and clears the old date's reminders", async () => {
    const l = await lead(20, "new");
    const now = new Date("2026-10-20T09:00:00Z");
    await sql()`UPDATE leads SET date = '2026-10-21' WHERE id = ${l.id}`;
    const { ensureReminderSchema } = await import("./reminders");
    await ensureReminderSchema();
    await sql()`INSERT INTO lead_reminders (lead_id, kind) VALUES (${l.id}, 'soon'), (${l.id}, 'nudge15')`;
    sent.length = 0;
    expect(await mine.rescheduleMyRequest({ id: 20 }, l.id, "2026-10-19", now)).toEqual({
      ok: false,
      reason: "bad_date",
    });
    expect(await mine.rescheduleMyRequest({ id: 20 }, l.id, "2026-10-21", now)).toEqual({
      ok: false,
      reason: "same_date",
    });
    expect(await mine.rescheduleMyRequest({ id: 21 }, l.id, "2026-10-25", now)).toEqual({
      ok: false,
      reason: "missing",
    });
    expect(await mine.rescheduleMyRequest({ id: 20 }, l.id, "2026-10-25", now)).toEqual({
      ok: true,
    });
    const [row] = await sql()<{ date: string }[]>`SELECT date FROM leads WHERE id = ${l.id}`;
    expect(row.date).toBe("2026-10-25");
    const kinds = await sql()<{ kind: string }[]>`
      SELECT kind FROM lead_reminders WHERE lead_id = ${l.id} ORDER BY kind`;
    expect(kinds.map((k) => k.kind)).toEqual(["nudge15"]);
    const card = sent.find((m) => m.chat_id === 999 && m.text.includes("Гость перенёс заявку"));
    expect(card?.text).toContain("25 октября");
    expect(card?.text).toContain("<s>");
  });

  it("does not let a closed request be moved", async () => {
    const l = await lead(30, "closed");
    expect(
      await mine.rescheduleMyRequest(
        { id: 30 },
        l.id,
        "2026-12-01",
        new Date("2026-10-20T09:00:00Z"),
      ),
    ).toEqual({ ok: false, reason: "closed" });
  });

  it("tells the guest and the managers when the model is busy on the new day", async () => {
    const db = await import("./db");
    const pid = await db.insertProfile({
      name: "Алиса",
      age: 25,
      languages: ["ru"],
      interests: [],
      short_intro: "",
      bio: "",
      height_cm: null,
      availability: "available",
      travel_available: false,
      featured: false,
      city_slug: "moscow",
      status: "published",
    } as never);
    const [row] = await sql()<{ id: string }[]>`
      INSERT INTO leads ${sql()({ name: "Гость", city: "Москва", profile_id: pid, profile_name: "Алиса", tg_user_id: 40, date: "2026-10-22" })}
      RETURNING id`;
    const { ensureCalendarSchema } = await import("./calendar");
    await ensureCalendarSchema();
    await sql()`INSERT INTO profile_busy_days (profile_id, day) VALUES (${pid}, '2026-10-26')`;
    sent.length = 0;
    const now = new Date("2026-10-20T09:00:00Z");
    expect(await mine.rescheduleMyRequest({ id: 40 }, row.id, "2026-10-26", now)).toEqual({
      ok: true,
      busy: true,
    });
    const card = sent.find((m) => m.chat_id === 999 && m.text.includes("Гость перенёс заявку"));
    expect(card?.text).toContain("Анкета занята");
    expect(await mine.rescheduleMyRequest({ id: 40 }, row.id, "2026-10-27", now)).toEqual({
      ok: true,
    });
  });
});
