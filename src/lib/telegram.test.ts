import { afterEach, describe, expect, it } from "vitest";
import { getInitData, serializeInquiry, type InquiryPayload } from "./telegram";

const payload: InquiryPayload = {
  type: "inquiry",
  profileId: "profile-1",
  profileName: "Анна",
  name: "Гость",
  city: "Москва",
  method: "telegram",
  contact: "@guest",
  locale: "ru",
};

describe("Telegram WebApp payloads", () => {
  const originalWindow = (globalThis as typeof globalThis & { window?: unknown }).window;

  afterEach(() => {
    if (originalWindow === undefined) Reflect.deleteProperty(globalThis, "window");
    else Object.defineProperty(globalThis, "window", { configurable: true, value: originalWindow });
  });

  it("reads launch data from the query string before the SDK is ready", () => {
    const raw = "auth_date=1700000000&user=%7B%22id%22%3A42%7D&hash=abc";
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        location: { hash: "", search: `?tgWebAppData=${encodeURIComponent(raw)}` },
        sessionStorage: { getItem: () => null },
      },
    });
    expect(getInitData()).toBe(raw);
  });

  it("keeps sendData within Telegram's byte limit for non-ASCII notes", () => {
    const json = serializeInquiry({ ...payload, notes: "я".repeat(2000) });
    expect(json).not.toBeNull();
    expect(new TextEncoder().encode(json!).byteLength).toBeLessThanOrEqual(4096);
    expect(JSON.parse(json!).notes.length).toBeLessThan(2000);
  });

  it("returns null when the fixed fields alone exceed the limit", () => {
    const json = serializeInquiry({ ...payload, name: "x".repeat(5000), notes: "" });
    expect(json).toBeNull();
  });
});
