import { describe, expect, it } from "vitest";
import { getHomeCommandModel, type HomeCommandLead } from "./HomeCommandCenter";

const lead = (overrides: Partial<HomeCommandLead> = {}): HomeCommandLead => ({
  id: "lead-1",
  profile_name: "Alex",
  city: "dubai",
  date: "2026-10-20",
  status: "new",
  created_at: "2026-10-18T10:00:00.000Z",
  ...overrides,
});

describe("getHomeCommandModel", () => {
  it("starts an anonymous visitor without inventing a request", () => {
    expect(
      getHomeCommandModel({
        signedIn: false,
        leads: [],
        favoriteCount: 0,
        city: null,
        pendingReplies: 0,
      }),
    ).toEqual({ mode: "start", latest: null, primaryTo: "/match", secondaryTo: "/contact" });
  });

  it("prioritises a real unread concierge reply", () => {
    const result = getHomeCommandModel({
      signedIn: true,
      leads: [lead({ status: "in_progress" })],
      favoriteCount: 2,
      city: "dubai",
      pendingReplies: 1,
    });
    expect(result.mode).toBe("reply");
    expect(result.primaryTo).toBe("/chats");
    expect(result.latest?.status).toBe("in_progress");
  });

  it("opens the structured request room for a signed-in member without a lead", () => {
    const result = getHomeCommandModel({
      signedIn: true,
      leads: [],
      favoriteCount: 3,
      city: "dubai",
      pendingReplies: 0,
    });
    expect(result.mode).toBe("start");
    expect(result.primaryTo).toBe("/request-room");
    expect(result.secondaryTo).toBe("/match");
  });

  it("uses the newest request and sends active work to the existing account view", () => {
    const result = getHomeCommandModel({
      signedIn: true,
      leads: [
        lead({ id: "old", status: "closed", created_at: "2026-10-17T10:00:00.000Z" }),
        lead({ id: "new", status: "in_progress", created_at: "2026-10-18T12:00:00.000Z" }),
      ],
      favoriteCount: 4,
      city: "abu-dhabi",
      pendingReplies: 0,
    });
    expect(result.mode).toBe("active");
    expect(result.latest?.id).toBe("new");
    expect(result.primaryTo).toBe("/me");
  });

  it("keeps the primary action framed as continuing unfinished work", () => {
    const result = getHomeCommandModel({
      signedIn: true,
      leads: [lead({ status: "new" })],
      favoriteCount: 0,
      city: "dubai",
      pendingReplies: 0,
    });

    expect(result.mode).toBe("active");
    expect(result.primaryTo).toBe("/me");
  });

  it("offers a new request after a closed request", () => {
    const result = getHomeCommandModel({
      signedIn: true,
      leads: [lead({ status: "closed" })],
      favoriteCount: 1,
      city: "dubai",
      pendingReplies: 0,
    });
    expect(result.mode).toBe("complete");
    expect(result.primaryTo).toBe("/request-room");
    expect(result.secondaryTo).toBe("/me");
  });
});
