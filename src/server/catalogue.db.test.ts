import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// Closed-catalogue isolation, request delivery, retention and reminders against
// a real Postgres. Runs only when TEST_DATABASE_URL is set (this file gets its
// own scratch database); Telegram is faked, nothing leaves the machine.
const url = process.env.TEST_DATABASE_URL;

type Sent = { chat_id: number; text: string };

describe.skipIf(!url)("catalogue, requests and reminders on Postgres", () => {
  let db: typeof import("./db");
  const sent: Sent[] = [];

  const profile = (over: Partial<import("./db").NewProfile> = {}) =>
    db.insertProfile({
      name: "Анна",
      age: 24,
      city_slug: "moscow",
      languages: [],
      interests: [],
      short_intro: "",
      bio: "",
      height_cm: null,
      availability: "available",
      travel_available: true,
      featured: false,
      status: "published",
      ...over,
    });

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(url!, "catalogue");
    process.env.BOT_TOKEN = "123:fake";
    process.env.ADMIN_IDS = "777";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as Sent;
        sent.push({ chat_id: body.chat_id, text: body.text });
        return Response.json({ ok: true, result: { message_id: sent.length } });
      }),
    );
    db = await import("./db");
    await db.ensureSchema();
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await db?.closeDb();
  });

  it("keeps closed and draft profiles out of the public catalogue", async () => {
    const open = await profile({ name: "Открытая" });
    const closed = await profile({ name: "Закрытая", private: true });
    const draft = await profile({ name: "Черновик", status: "draft" });
    const closedDraft = await profile({
      name: "Закрытый черновик",
      private: true,
      status: "draft",
    });
    const stale = await profile({ name: "Устаревшая" });
    await db.sql()`UPDATE profiles SET updated_at = now() - interval '31 days' WHERE id = ${stale}`;

    const pub = (await db.listProfiles({ onlyPublished: true })).map((p) => p.id);
    expect(pub).toContain(open);
    expect(pub).not.toContain(closed);
    expect(pub).not.toContain(draft);
    expect(pub).not.toContain(closedDraft);
    expect(pub).not.toContain(stale);

    const priv = (await db.listPrivateProfiles()).map((p) => p.id);
    expect(priv).toEqual([closed]);

    // Moving a profile into the closed catalogue removes it from the public one.
    await db.updateProfile(open, { private: true });
    expect((await db.listProfiles({ onlyPublished: true })).map((p) => p.id)).not.toContain(open);
    await db.updateProfile(open, { private: false });

    await db.addPhoto(closed, "closed-1.webp", 0);
    await db.addPhoto(open, "open-1.webp", 0);
    expect(await db.isPrivatePhotoFile("closed-1.webp")).toBe(true);
    expect(await db.isPrivatePhotoFile("open-1.webp")).toBe(false);
    expect(await db.isPrivatePhotoFile("missing.webp")).toBe(false);
  });

  it("the public catalogue never carries closed profiles or their photos", async () => {
    // The same composition fetchCatalog() serves to the site and the sitemap.
    const { mapProfile } = await import("@/lib/catalog.server");
    const profiles = await db.listProfiles({ onlyPublished: true });
    const photos = await db.listPhotosFor(profiles.map((p) => p.id));
    const rows = profiles.map((p) => mapProfile(p, photos));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some((r) => r.closed)).toBe(false);
    expect(rows.map((r) => r.name)).not.toContain("Закрытая");
    expect(JSON.stringify(rows)).not.toContain("closed-1.webp");
  });

  it("stores concurrent inquiry retries once at the database boundary", async () => {
    const input = {
      name: "Идемпотентный гость",
      city: "Дубай",
      method: "telegram",
      contact: "@retry_guest",
      locale: "ru",
      idempotency_key: "inquiry:test-concurrent-retry-001",
      intent_brief: { city: "dubai", services: ["social-companionship"], locale: "ru" as const },
    };
    const results = await Promise.all([
      db.insertLeadIdempotent(input),
      db.insertLeadIdempotent(input),
    ]);
    expect(new Set(results.map((result) => result.id)).size).toBe(1);
    expect(results.map((result) => result.created).sort()).toEqual([false, true]);
  });

  it("never treats two unsigned Telegram guests as the same retry", async () => {
    const base = {
      name: "Без username",
      city: "Дубай",
      method: "telegram",
      contact: "не указан",
      locale: "ru",
      date: null,
      duration: null,
      language: null,
      notes: null,
      intent_brief: null,
      profile_id: null,
    } as const;
    await db.insertLead({ ...base, idempotency_key: "unsigned-guest-a", tg_user_id: null });
    await db.insertLead({ ...base, idempotency_key: "unsigned-guest-b", tg_user_id: null });
    expect(await db.findRecentDuplicateLead({ ...base, tg_user_id: null })).toBeNull();

    const telegramId = 7659547204;
    const authenticated = await db.insertLead({
      ...base,
      idempotency_key: "signed-guest-a",
      tg_user_id: telegramId,
    });
    expect(await db.findRecentDuplicateLead({ ...base, tg_user_id: telegramId })).toBe(
      authenticated,
    );
  });

  it("stores a request even when its profile was deleted meanwhile", async () => {
    const { deliverInquiry, inquirySchema } = await import("./inquiry");
    const gone = await profile({ name: "Удалённая" });
    await db.deleteProfile(gone);
    sent.length = 0;
    const r = await deliverInquiry(
      inquirySchema.parse({
        profileId: gone,
        profileName: "Удалённая",
        name: "Гость",
        city: "Москва",
        method: "telegram",
        contact: "@guest_name",
        locale: "ru",
      }),
    );
    expect(r).toMatchObject({ ok: true, stored: true, notified: 1 });
    const leads = await db.listLeads();
    const lead = leads.find((l) => l.name === "Гость");
    expect(lead?.profile_name).toBe("Удалённая");
    expect(lead?.profile_id).toBeNull();
    expect(sent[0]).toMatchObject({ chat_id: 777 });
  });

  it("purges only closed requests older than the retention period", async () => {
    const s = db.sql();
    const mk = async (status: string, daysAgo: number) => {
      const id = await db.insertLead({
        name: `r-${status}-${daysAgo}`,
        city: "Москва",
        method: "phone",
        contact: "+70000000000",
        locale: "ru",
      });
      await s`UPDATE leads SET status = ${status},
        created_at = now() - make_interval(days => ${daysAgo}::int) WHERE id = ${id}`;
      return id;
    };
    const oldClosed = await mk("closed", 200);
    const freshClosed = await mk("closed", 10);
    const oldOpen = await mk("new", 200);
    const oldWorking = await mk("in_progress", 200);
    // Sent 200 days ago, closed today: retention counts from the close.
    const closedToday = await mk("in_progress", 200);
    expect(await db.updateLeadStatus(closedToday, "closed")).toBe(true);

    expect(await db.purgeClosedLeads(180)).toBe(1);
    expect(await db.getLeadById(oldClosed)).toBeNull();
    for (const id of [freshClosed, oldOpen, oldWorking, closedToday])
      expect(await db.getLeadById(id)).not.toBeNull();
  });

  it("nudges managers once per step and reminds on the eve of the date", async () => {
    const { runReminders } = await import("./reminders");
    const { addDays, todayKey } = await import("@/lib/calendar");
    const s = db.sql();
    await s`DELETE FROM leads`;

    // 12:00 Moscow time: inside guest hours.
    const now = new Date("2026-10-11T09:00:00Z");
    const lead = async (over: Record<string, unknown>, minutesAgo: number) => {
      const id = await db.insertLead({
        name: String(over.name),
        city: "Москва",
        method: "telegram",
        contact: "@guest_name",
        locale: String(over.locale ?? "ru"),
        date: (over.date as string) ?? null,
        tg_user_id: (over.tg_user_id as number) ?? null,
      });
      await s`UPDATE leads SET status = ${String(over.status ?? "new")},
        created_at = ${now}::timestamptz - make_interval(mins => ${minutesAgo}::int) WHERE id = ${id}`;
      return id;
    };
    await lead({ name: "Свежая" }, 5); // too early for a nudge
    await lead({ name: "Ждёт" }, 20); // due for the 15-minute nudge
    await lead({ name: "Давняя" }, 600); // old backlog is not re-announced
    await lead({ name: "Взята", status: "in_progress" }, 20); // already handled
    await lead(
      {
        name: "Завтра",
        status: "in_progress",
        date: addDays(todayKey(now), 1),
        tg_user_id: 4242,
        locale: "en",
      },
      600,
    );

    sent.length = 0;
    expect(await runReminders(now)).toBe(2);
    const admin = sent.filter((m) => m.chat_id === 777).map((m) => m.text);
    expect(admin.some((t) => t.includes("ждёт ответа 15 мин") && t.includes("Ждёт"))).toBe(true);
    expect(
      admin.some((t) => t.includes("Свежая") || t.includes("Давняя") || t.includes("Взята")),
    ).toBe(false);
    expect(admin.some((t) => t.includes("Завтра,") && t.includes("Завтра"))).toBe(true);
    const guest = sent.filter((m) => m.chat_id === 4242);
    expect(guest).toHaveLength(1);
    expect(guest[0].text).toContain("A reminder: your request is for tomorrow");

    // A second pass (or a second instance) sends nothing again.
    sent.length = 0;
    expect(await runReminders(now)).toBe(0);
    expect(sent).toHaveLength(0);

    // Outside guest hours the eve reminder waits.
    await lead({ name: "Ночью", status: "in_progress", date: addDays(todayKey(now), 1) }, 600);
    const night = new Date("2026-10-11T20:00:00Z"); // 23:00 Moscow
    expect(await runReminders(night)).toBe(0);
  });
  it("lets exactly one of two instances claim a once-a-day job", async () => {
    const claims = await Promise.all([
      db.claimSetting("test_daily_claim", "2026-10-20"),
      db.claimSetting("test_daily_claim", "2026-10-20"),
    ]);
    expect(claims.filter(Boolean)).toHaveLength(1);
    expect(await db.claimSetting("test_daily_claim", "2026-10-20")).toBe(false);
    expect(await db.claimSetting("test_daily_claim", "2026-10-21")).toBe(true);
  });
});
