/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";
import { addDays, todayKey } from "@/lib/calendar";

// The request form's server function against a real Postgres: what reaches
// the managers and whether the guest can follow the request afterwards.

vi.mock("@tanstack/react-start", async (orig) => {
  type Validate = (d: unknown) => unknown;
  const make = (validate?: Validate): any => ({
    validator: (v: Validate) => make(v),
    inputValidator: (v: Validate) => make(v),
    handler: (fn: (ctx: { data: unknown }) => unknown) => async (opts?: { data?: unknown }) =>
      fn({ data: validate ? validate(opts?.data) : opts?.data }),
  });
  return { ...(await orig<object>()), createServerFn: () => make() };
});
const site = vi.hoisted(() => ({ cookie: undefined as string | undefined, ip: "203.0.113.1" }));
vi.mock("@tanstack/react-start/server", async (orig) => ({
  ...(await orig<object>()),
  getCookie: () => site.cookie,
}));
vi.mock("@/server/client-ip", () => ({ requestClientIp: () => site.ip }));

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("request form submission (real DB)", () => {
  let sql: typeof import("./db").sql;
  let db: typeof import("./db");
  let fns: typeof import("@/lib/inquiry.server");
  let profileId = "";
  const sent: Array<{ chat_id: number; text: string }> = [];
  const form = (extra: Record<string, unknown> = {}) => ({
    name: "Гость",
    city: "Москва",
    method: "telegram",
    contact: "@guest",
    locale: "en",
    ...extra,
  });

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "inquiry_submit");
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
    db = await import("./db");
    ({ sql } = db);
    await (await import("./crm")).ensureCrmSchema();
    fns = await import("@/lib/inquiry.server");
    profileId = await db.insertProfile({
      name: "Anna",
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
    });
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await sql().end();
  });

  it("refuses a day already gone, with a day of slack for midnight", async () => {
    site.ip = "203.0.113.2";
    const today = todayKey();
    expect(
      await fns.submitInquiry({ data: form({ date: addDays(today, -2), contact: "@late" }) }),
    ).toEqual({ ok: false, reason: "bad_date" });
    const ok = await fns.submitInquiry({
      data: form({ date: addDays(today, -1), contact: "@midnight" }),
    });
    expect(ok.ok).toBe(true);
  });

  it("names the profile as stored, whatever the page sent", async () => {
    site.ip = "203.0.113.3";
    sent.length = 0;
    const res = await fns.submitInquiry({
      data: form({ profileId, profileName: "Someone Else", contact: "@named" }),
    });
    expect(res.ok).toBe(true);
    const [row] = await sql()`SELECT profile_name FROM leads WHERE contact = '@named'`;
    expect(row.profile_name).toBe("Anna");
    const card = sent.find((m) => m.chat_id === 999)!;
    expect(card.text).toContain("Anna");
    expect(card.text).not.toContain("Someone Else");
  });

  it("ties a website request to the guest signed in with Telegram", async () => {
    const { signSession } = await import("./client-session");
    site.ip = "203.0.113.4";
    site.cookie = signSession({ id: 4343, first_name: "Member", username: "member" })!;
    try {
      const res = await fns.submitInquiry({ data: form({ contact: "@member" }) });
      expect(res).toEqual({ ok: true, tracked: true });
      const [row] = await sql()`SELECT tg_user_id FROM leads WHERE contact = '@member'`;
      expect(Number(row.tg_user_id)).toBe(4343);
    } finally {
      site.cookie = undefined;
    }
    // Without the sign-in it stays anonymous and offers the Telegram link instead.
    site.ip = "203.0.113.5";
    const anon = await fns.submitInquiry({ data: form({ contact: "@anon" }) });
    expect(anon.ok && anon.tracked).toBeFalsy();
  });

  it("does not spend the guest's attempts on a date the form refuses", async () => {
    site.ip = "203.0.113.6";
    const gone = addDays(todayKey(), -5);
    for (let i = 0; i < 6; i++)
      expect(
        await fns.submitInquiry({ data: form({ date: gone, contact: `@retry${i}` }) }),
      ).toEqual({ ok: false, reason: "bad_date" });
    const fixed = await fns.submitInquiry({ data: form({ date: todayKey(), contact: "@fixed" }) });
    expect(fixed.ok).toBe(true);
  });

  it("asks the price for a guest signed in on the website", async () => {
    const { signSession } = await import("./client-session");
    const ask = () =>
      fns.requestPrice({
        data: { initData: "", profileId, profileName: "Wrong", city: "", locale: "en" },
      });
    expect(await ask()).toEqual({ ok: false, reason: "not_telegram" });
    site.cookie = signSession({ id: 5151, first_name: "Site", username: "siteguest" })!;
    sent.length = 0;
    try {
      expect(await ask()).toEqual({ ok: true, reachable: true });
    } finally {
      site.cookie = undefined;
    }
    const [row] = await sql()`SELECT profile_name, tg_user_id, contact FROM leads
                              WHERE tg_user_id = 5151`;
    expect(row.profile_name).toBe("Anna");
    expect(row.contact).toBe("@siteguest");
    const card = sent.find((m) => m.chat_id === 999)!;
    expect(card.text).toContain("сайт · Узнать стоимость");
  });

  it("refuses a price request for a stale profile link", async () => {
    const { signSession } = await import("./client-session");
    await sql()`UPDATE profiles SET updated_at = now() - interval '31 days' WHERE id = ${profileId}`;
    site.cookie = signSession({ id: 6161, first_name: "Stale", username: "stale" })!;
    try {
      expect(
        await fns.requestPrice({
          data: { initData: "", profileId, profileName: "Anna", city: "", locale: "en" },
        }),
      ).toEqual({ ok: false, reason: "undeliverable" });
    } finally {
      site.cookie = undefined;
      await sql()`UPDATE profiles SET updated_at = now() WHERE id = ${profileId}`;
    }
  });
});
