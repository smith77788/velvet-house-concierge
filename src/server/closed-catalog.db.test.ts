/* eslint-disable @typescript-eslint/no-explicit-any */
import crypto from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import postgres from "postgres";
import { QueryClient } from "@tanstack/react-query";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Server functions run in-process as on the server: input through the
// validator, then the handler (the Start compiler is not part of unit tests).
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

// The website's Telegram sign-in cookie, as the request would carry it.
const site = vi.hoisted(() => ({ cookie: undefined as string | undefined }));
vi.mock("@tanstack/react-start/server", async (orig) => ({
  ...(await orig<object>()),
  getCookie: () => site.cookie,
}));

// Regression test for the paid closed catalogue against a real Postgres: a
// closed profile must never reach the open catalogue, the sitemap or the SSR
// profile page, and the closed catalogue opens only for a verified Telegram
// user with unexpired access to that city. Runs only with TEST_DATABASE_URL;
// works in its own schema so it never touches tables of other DB tests.

const DB = process.env.TEST_DATABASE_URL;
const SCHEMA = "closed_catalog_test";
const TOKEN = "123456:closed-catalog-test";

/** initData signed exactly like Telegram does (see telegram-auth.ts). */
function signedInitData(userId: number, token = TOKEN): string {
  const params = new URLSearchParams({
    auth_date: String(Math.floor(Date.now() / 1000)),
    query_id: "AAE",
    user: JSON.stringify({ id: userId, first_name: "Guest" }),
  });
  const check = [...params.entries()]
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join("\n");
  const secret = crypto.createHmac("sha256", "WebAppData").update(token).digest();
  params.set("hash", crypto.createHmac("sha256", secret).update(check).digest("hex"));
  return params.toString();
}

describe.skipIf(!DB)("closed catalogue isolation (real DB)", () => {
  const uploads = mkdtempSync(path.join(os.tmpdir(), "closed-uploads-"));
  let admin: ReturnType<typeof postgres>;
  let db: typeof import("./db");
  let club: typeof import("./club");
  let catalog: typeof import("@/lib/catalog.server");
  let clubFns: typeof import("@/lib/club.server");
  let serveUpload: typeof import("./uploads").serveUpload;
  const ids = { open: "", moscow: "", dubai: "", draft: "" };

  beforeAll(async () => {
    admin = postgres(DB!, { max: 1, onnotice: () => {} });
    await admin.unsafe(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await admin.unsafe(`CREATE SCHEMA ${SCHEMA}`);
    const url = new URL(DB!);
    url.searchParams.set("search_path", SCHEMA);
    process.env.DATABASE_URL = url.toString();
    process.env.BOT_TOKEN = TOKEN;
    process.env.ADMIN_IDS = "";
    process.env.UPLOAD_DIR = uploads;

    db = await import("./db");
    club = await import("./club");
    catalog = await import("@/lib/catalog.server");
    clubFns = await import("@/lib/club.server");
    serveUpload = (await import("./uploads")).serveUpload;

    const base = {
      age: 25,
      languages: ["ru"],
      interests: [],
      short_intro: "",
      bio: "",
      height_cm: null,
      availability: "available" as const,
      travel_available: false,
      featured: false,
    };
    ids.open = await db.insertProfile({
      ...base,
      name: "Open Olga",
      city_slug: "moscow",
      status: "published",
    });
    ids.moscow = await db.insertProfile({
      ...base,
      name: "Secret Svetlana",
      city_slug: "moscow",
      private: true,
      status: "published",
    });
    ids.dubai = await db.insertProfile({
      ...base,
      name: "Hidden Hanna",
      city_slug: "dubai",
      private: true,
      status: "published",
    });
    ids.draft = await db.insertProfile({
      ...base,
      name: "Draft Daria",
      city_slug: "moscow",
      private: true,
      status: "draft",
    });
    for (const [key, id] of Object.entries(ids)) {
      writeFileSync(path.join(uploads, `${key}.jpg`), "img");
      await db.addPhoto(id, `${key}.jpg`, 0);
    }
  });

  afterAll(async () => {
    await db?.closeDb();
    await admin?.unsafe(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await admin?.end();
  });

  const SECRET = /Secret Svetlana|Hidden Hanna|Draft Daria/;
  const closedIds = () => [ids.moscow, ids.dubai, ids.draft];

  it("keeps closed profiles out of the open catalogue", async () => {
    const list = await catalog.fetchCatalog();
    expect(list.map((p) => p.id)).toEqual([ids.open]);
    expect(JSON.stringify(list)).not.toMatch(SECRET);
    expect(list.some((p) => p.closed)).toBe(false);
  });

  it("keeps closed profiles out of the sitemap", async () => {
    const { Route } = await import("@/routes/sitemap[.]xml");
    const get = (Route.options as any).server.handlers.GET;
    const res: Response = await get({ request: new Request("https://example.test/sitemap.xml") });
    const xml = await res.text();
    expect(xml).toContain(`/profiles/${ids.open}`);
    for (const id of closedIds()) expect(xml).not.toContain(id);
  });

  it("renders no closed profile on the server-side profile page", async () => {
    const { Route } = await import("@/routes/profiles.$id");
    const opts = Route.options as any;
    const load = (id: string) =>
      opts.loader({ context: { queryClient: new QueryClient() }, params: { id } });
    expect(await load(ids.open)).toMatchObject({ name: "Open Olga" });
    for (const id of closedIds()) {
      // On the server an unknown (or closed) profile is a real 404.
      await expect(load(id)).rejects.toMatchObject({ isNotFound: true });
      const head = opts.head({ params: { id }, match: { search: {} }, loaderData: null });
      const html = JSON.stringify(head);
      expect(html).not.toMatch(SECRET);
      expect(html).toContain("noindex");
      expect(html).not.toContain("/uploads/");
    }
  });

  it("shows only counts to a guest, a forged or a foreign signature", async () => {
    const forged = signedInitData(777, "999:another-bot");
    const tampered = signedInitData(777).replace("777", "778");
    for (const initData of ["", forged, tampered, "user=%7B%22id%22%3A777%7D&hash=00"]) {
      const res = await clubFns.fetchClosedCatalog({ data: { initData } });
      expect(res.profiles).toEqual([]);
      expect(res.locked).toEqual({ moscow: 1, dubai: 1 });
      expect(JSON.stringify(res)).not.toMatch(SECRET);
      // The glimpse carries nothing that identifies a person: plain facts,
      // a photo count and two yes/no marks, never a name, photo, link or text.
      expect(res.teasers).toHaveLength(2);
      for (const t of res.teasers) {
        expect(Object.keys(t).sort()).toEqual(
          [
            "age",
            "city",
            "heightCm",
            "isNew",
            "languages",
            "top",
            "photos",
            "videoChecked",
            "travel",
          ].sort(),
        );
        expect(typeof t.photos).toBe("number");
        expect(typeof t.videoChecked).toBe("boolean");
        expect(typeof t.travel).toBe("boolean");
      }
      // The totals are numbers only.
      expect(Object.keys(res.lockedStats ?? {}).sort()).toEqual(
        ["photos", "profiles", "videoChecked"].sort(),
      );
      expect(res.lockedStats?.profiles).toBe(2);
      for (const v of Object.values(res.lockedStats ?? {})) expect(typeof v).toBe("number");
    }
  });

  it("opens only the paid city, and nothing once access expires", async () => {
    const initData = signedInitData(555);
    const fetchClosed = () => clubFns.fetchClosedCatalog({ data: { initData } });
    expect((await fetchClosed()).profiles).toEqual([]);

    await club.grantAccess(555, "moscow", 30);
    const res = await fetchClosed();
    expect(res.profiles.map((p) => p.id)).toEqual([ids.moscow]);
    expect(res.locked).toEqual({ dubai: 1 });
    expect(JSON.stringify(res)).not.toMatch(/Hidden Hanna|Draft Daria/);
    const photo = res.profiles[0].heroImageUrl!;
    expect(photo).toMatch(/^\/uploads\/moscow\.jpg\?t=\d+\.[\w-]{32}$/);

    // Another user's grant opens nothing for this one.
    const other = await clubFns.fetchClosedCatalog({ data: { initData: signedInitData(556) } });
    expect(other.profiles).toEqual([]);

    await db.sql()`UPDATE club_access SET expires_at = now() - interval '1 minute'
                   WHERE tg_user_id = 555`;
    expect((await fetchClosed()).profiles).toEqual([]);
  });

  it("opens the paid city to a member signed in on the website", async () => {
    const { signSession } = await import("./client-session");
    const fetchSite = () => clubFns.fetchClosedCatalog({ data: { initData: "" } });
    await club.grantAccess(557, "dubai", 30);
    try {
      site.cookie = signSession({ id: 557, first_name: "Member" })!;
      const res = await fetchSite();
      expect(res.profiles.map((p) => p.id)).toEqual([ids.dubai]);
      expect(res.locked).toEqual({ moscow: 1 });
      const state = await clubFns.getClubState({ data: { initData: "" } });
      expect(state.access.map((g) => g.scope)).toEqual(["dubai"]);
      // The page then offers crypto and transfer right there, not only the bot.
      expect(state.siteSignedIn).toBe(true);
      const app = await clubFns.getClubState({ data: { initData: signedInitData(557) } });
      expect(app.siteSignedIn).toBe(false);

      // A forged cookie or no cookie: counts only.
      site.cookie = `${site.cookie}x`;
      expect((await fetchSite()).profiles).toEqual([]);
      site.cookie = undefined;
      expect((await fetchSite()).profiles).toEqual([]);
      const anon = await clubFns.getClubState({ data: { initData: "" } });
      expect(anon.access).toEqual([]);
      expect(anon.siteSignedIn).toBe(false);
    } finally {
      site.cookie = undefined;
    }
  });

  it("serves closed photos only through a valid signed link", async () => {
    const [pathname, query] = club.signedUploadUrl("moscow.jpg").split("?");
    expect((await serveUpload(pathname, `?${query}`)).status).toBe(200);
    expect((await serveUpload("/uploads/moscow.jpg", "")).status).toBe(404);
    expect((await serveUpload("/uploads/moscow.jpg", "?w=480")).status).toBe(404);
    expect((await serveUpload("/uploads/dubai.jpg", `?${query}`)).status).toBe(404);
    const expired = club.signedUploadUrl("moscow.jpg", Date.now() - 3 * 86_400_000);
    expect((await serveUpload("/uploads/moscow.jpg", `?${expired.split("?")[1]}`)).status).toBe(
      404,
    );
    expect((await serveUpload("/uploads/open.jpg", "")).status).toBe(200);
  });
});
