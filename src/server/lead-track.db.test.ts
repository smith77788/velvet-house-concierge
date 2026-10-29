import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// A website request followed in Telegram: a one-time code ties it to the
// guest's chat, after which status messages reach them. Against a real Postgres.

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("website request followed in Telegram (real DB)", () => {
  let sql: typeof import("./db").sql;
  let track: typeof import("./lead-track");
  let inquiry: typeof import("./inquiry");
  const sent: Array<{ chat_id: number; text: string }> = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "lead_track");
    process.env.BOT_TOKEN = "123:test";
    process.env.ADMIN_IDS = "999";
    process.env.WEBAPP_URL = "https://app.example.com";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: { body?: string }) => {
        if (init?.body) sent.push(JSON.parse(init.body));
        return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
      }),
    );
    ({ sql } = await import("./db"));
    track = await import("./lead-track");
    inquiry = await import("./inquiry");
    await (await import("./crm")).ensureCrmSchema();
    await (await import("./reviews")).ensureReviewSchema();
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await sql().end();
  });

  it("links once, then the guest gets status updates in the bot", async () => {
    const res = await inquiry.deliverInquiry({
      name: "Гость",
      city: "Москва",
      method: "phone",
      contact: "+7 999 123-45-67",
      locale: "ru",
    });
    expect(res.leadId).toBeTruthy();
    const token = await track.createTrackToken(res.leadId!);
    expect(token).toMatch(/^[A-Za-z0-9_-]{16}$/);
    const link = track.trackLink("@TrumpBot", token!)!;
    expect(track.TRACK_RE.exec(link.split("start=")[1])?.[1]).toBe(token);

    const linked = await track.linkTrackedLead(token!, { id: 4242, username: "guest" });
    expect(linked.status).toBe("linked");
    expect(track.trackReply(linked).text).toContain("заявка привязана");
    // Single use.
    expect((await track.linkTrackedLead(token!, { id: 5 })).status).toBe("unknown");

    sent.length = 0;
    // "In progress" within hours of the request stays quiet (the guest was
    // just told a manager has it), so take it up the next day.
    await sql()`UPDATE leads SET created_at = now() - interval '1 day' WHERE id = ${res.leadId!}`;
    await inquiry.changeLeadStatus(res.leadId!, "in_progress", "test");
    expect(sent.some((m) => m.chat_id === 4242)).toBe(true);

    // A request already tied to Telegram gets no code.
    expect(await track.createTrackToken(res.leadId!)).toBeNull();
  });

  it("refuses an expired code", async () => {
    const res = await inquiry.deliverInquiry({
      name: "Гость",
      city: "Москва",
      method: "email",
      contact: "a@b.cd",
      locale: "en",
    });
    const token = (await track.createTrackToken(res.leadId!))!;
    const later = new Date(Date.now() + 8 * 86_400_000);
    expect((await track.linkTrackedLead(token, { id: 7 }, later)).status).toBe("unknown");
  });
});
