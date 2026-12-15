/* eslint-disable @typescript-eslint/no-explicit-any */
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const dir = mkdtempSync(path.join(os.tmpdir(), "uploads-"));
process.env.UPLOAD_DIR = dir;
writeFileSync(path.join(dir, "a.webp"), "img");

const store = vi.hoisted(() => ({
  profile: null as any,
  photos: [] as any[],
  settings: {} as Record<string, string>,
  posted: [] as [string, number][],
}));

vi.mock("./db", () => ({
  dbAvailable: () => true,
  getSettings: async () => store.settings,
  getProfileById: async () => store.profile,
  listPhotos: async () => store.photos,
  setChannelMessage: async (id: string, mid: number) => {
    store.posted.push([id, mid]);
  },
  // The claim/confirm steps are covered against Postgres in
  // channel-announce.db.test.ts; here a free profile can always be claimed.
  claimChannelPost: async () => (store.profile.channel_message_id ? null : -1),
  confirmChannelPost: async (id: string, _claim: number, mid: number) => {
    store.posted.push([id, mid]);
    return true;
  },
  releaseChannelPost: async () => {},
}));
vi.mock("@/bot/status", () => ({ getBotStatus: () => ({ username: "trumpcurves_bot" }) }));

const { announceProfile, retractAnnouncement, retractOrAlert, channelPostUrl } =
  await import("./channel");

const fetchMock = vi.fn(async () => Response.json({ ok: true, result: { message_id: 42 } }));

beforeEach(() => {
  process.env.BOT_TOKEN = "1:x";
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockClear();
  store.settings = { info_channel: "@trumpcurves_club" };
  store.profile = {
    id: "p1",
    name: "Алиса",
    age: 24,
    city_slug: "moscow",
    short_intro: "",
    status: "published",
    updated_at: new Date().toISOString(),
    channel_message_id: null,
  };
  store.photos = [{ file_name: "a.webp" }];
  store.posted = [];
});
afterEach(() => vi.unstubAllGlobals());

describe("announceProfile", () => {
  it("posts the cover photo with a button to the profile and remembers the post", async () => {
    expect(await announceProfile("p1")).toBe(true);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/sendPhoto$/);
    const form = init.body as FormData;
    expect(form.get("chat_id")).toBe("@trumpcurves_club");
    expect(JSON.parse(String(form.get("reply_markup"))).inline_keyboard[0][0].url).toBe(
      "https://t.me/trumpcurves_bot?start=c_p1",
    );
    expect(store.posted).toEqual([["p1", 42]]);
  });

  it("never posts twice, drafts or without a channel", async () => {
    store.profile.channel_message_id = 7;
    expect(await announceProfile("p1")).toBe(false);
    store.profile.channel_message_id = null;
    store.profile.status = "draft";
    expect(await announceProfile("p1")).toBe(false);
    store.profile.status = "published";
    store.settings = {};
    expect(await announceProfile("p1")).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("never posts a future-dated profile to the public channel", async () => {
    store.profile.updated_at = new Date(Date.now() + 3_600_000).toISOString();
    expect(await announceProfile("p1")).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports a refusal from Telegram instead of throwing", async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({ ok: false, description: "Forbidden: bot is not a member" }, { status: 403 }),
    );
    expect(await announceProfile("p1")).toBe(false);
    expect(store.posted).toEqual([]);
  });
});

describe("closed catalogue", () => {
  it("never posts a paid-catalogue profile to the public channel", async () => {
    store.profile.private = true;
    expect(await announceProfile("p1")).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("removes the channel post when a profile moves into the closed catalogue", async () => {
    store.profile.private = true;
    store.profile.channel_message_id = 7;
    expect(await retractAnnouncement("p1")).toBe(true);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/deleteMessage$/);
    expect(JSON.parse(String(init.body))).toEqual({ chat_id: "@trumpcurves_club", message_id: 7 });
    expect(store.posted).toEqual([["p1", null]]);
  });

  it("treats a post already deleted by hand as removed", async () => {
    store.profile.channel_message_id = 7;
    fetchMock.mockResolvedValueOnce(
      Response.json(
        { ok: false, description: "Bad Request: message to delete not found" },
        { status: 400 },
      ),
    );
    expect(await retractAnnouncement("p1")).toBe(true);
    expect(store.posted).toEqual([["p1", null]]);
  });

  it("reports a post it could not delete, and does nothing without a post", async () => {
    store.profile.channel_message_id = 7;
    fetchMock.mockResolvedValueOnce(
      Response.json(
        { ok: false, description: "Bad Request: message can't be deleted" },
        { status: 400 },
      ),
    );
    expect(await retractAnnouncement("p1")).toBe(false);
    expect(store.posted).toEqual([]);
    fetchMock.mockClear();
    store.profile.channel_message_id = null;
    expect(await retractAnnouncement("p1")).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("retractOrAlert (profile deletion)", () => {
  it("deletes the post before the profile goes", async () => {
    store.profile.channel_message_id = 7;
    expect(await retractOrAlert("p1", "deleted")).toBe(true);
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toMatch(/\/deleteMessage$/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("asks the admins to delete a post Telegram refused to delete, with a link", async () => {
    process.env.ADMIN_IDS = "555";
    store.profile.channel_message_id = 7;
    fetchMock.mockResolvedValueOnce(
      Response.json(
        { ok: false, description: "Bad Request: message can't be deleted" },
        { status: 400 },
      ),
    );
    expect(await retractOrAlert("p1", "deleted")).toBe(false);
    const [url, init] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/sendMessage$/);
    const body = JSON.parse(String(init.body));
    expect(body.chat_id).toBe(555);
    expect(body.text).toContain("https://t.me/trumpcurves_club/7");
    expect(body.text).toContain("Алиса");
    delete process.env.ADMIN_IDS;
  });

  it("does nothing for a profile that was never posted", async () => {
    expect(await retractOrAlert("p1", "deleted")).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("builds post links for public and private channels", () => {
    expect(channelPostUrl("@club", 9)).toBe("https://t.me/club/9");
    expect(channelPostUrl("-1001234567", 9)).toBe("https://t.me/c/1234567/9");
    expect(channelPostUrl("", 9)).toBeNull();
  });
});
