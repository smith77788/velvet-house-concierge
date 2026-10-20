import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// "Не договорились": a request that fell through is closed without a review
// invitation, a loyalty point or a later "book again". Against a real Postgres.

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("lead outcome (real DB)", () => {
  let sql: typeof import("./db").sql;
  let inquiry: typeof import("./inquiry");
  const sent: Array<{ chat_id: number; text: string }> = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "lead_outcome");
    process.env.BOT_TOKEN = "123:test";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: { body?: string }) => {
        if (init?.body) sent.push(JSON.parse(init.body));
        return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
      }),
    );
    ({ sql } = await import("./db"));
    inquiry = await import("./inquiry");
    await (await import("./reviews")).ensureReviewSchema();
    await (await import("./crm")).ensureCrmSchema();
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await sql().end();
  });

  const lead = async (tg: number) => {
    const [l] = await sql()<{ id: string }[]>`
      INSERT INTO leads ${sql()({ name: "Гость", tg_user_id: tg, status: "in_progress" })} RETURNING id`;
    return l.id;
  };
  const row = async (id: string) =>
    (
      await sql()<{ status: string; outcome: string | null; review_requested_at: Date | null }[]>`
        SELECT status, outcome, review_requested_at FROM leads WHERE id = ${id}`
    )[0];

  it("closes a lost request without a review invitation", async () => {
    const lost = await lead(10);
    sent.length = 0;
    await inquiry.changeLeadStatus(lost, "closed", "test", "lost");
    // The guest hears it did not work out, with a way back to the catalogue.
    expect(sent.find((m) => m.chat_id === 10)?.text).toContain("не получилось");
    expect(await row(lost)).toMatchObject({
      status: "closed",
      outcome: "lost",
      review_requested_at: null,
    });

    const done = await lead(11);
    await inquiry.changeLeadStatus(done, "closed", "test");
    const r = await row(done);
    expect(r.outcome).toBe("done");
    expect(r.review_requested_at).not.toBeNull();

    // Reopened: the outcome is cleared.
    await inquiry.changeLeadStatus(lost, "new", "test");
    expect((await row(lost)).outcome).toBeNull();
  });

  it("tells the guest once when two managers close the request at the same moment", async () => {
    const id = await lead(12);
    sent.length = 0;
    await Promise.all([
      inquiry.changeLeadStatus(id, "closed", "a", "lost"),
      inquiry.changeLeadStatus(id, "closed", "b", "lost"),
    ]);
    expect(sent.filter((m) => m.chat_id === 12)).toHaveLength(1);
    expect((await row(id)).status).toBe("closed");
  });

  it("offers both endings on the manager's card", () => {
    const kb = inquiry.leadKeyboard("00000000-0000-0000-0000-000000000000", "in_progress");
    const data = kb.inline_keyboard
      .flat()
      .map((b) => ("callback_data" in b ? b.callback_data : ""));
    expect(data.some((d) => d?.startsWith("lead:closed:"))).toBe(true);
    expect(data.some((d) => d?.startsWith("lead:lost:"))).toBe(true);
  });
});
