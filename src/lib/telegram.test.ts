import { afterEach, describe, expect, it } from "vitest";
import {
  getInitData,
  mainButtonLabel,
  inquiryPayloadKey,
  sendInquiry,
  serializeInquiry,
  type InquiryPayload,
} from "./telegram";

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
  it("uses sendData only for unsigned (reply-keyboard) launches", () => {
    const sent: string[] = [];
    const webApp = { initData: "", platform: "android", sendData: (d: string) => sent.push(d) };
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: { Telegram: { WebApp: webApp } },
    });
    expect(sendInquiry(payload)).toBe(true);
    webApp.initData = "user=%7B%7D&hash=x";
    expect(sendInquiry(payload)).toBe(false);
    expect(sent).toHaveLength(1);
  });

  it("reads launch data from the Telegram hash fallback before initData is ready", () => {
    const raw = "auth_date=1700000000&user=%7B%22id%22%3A42%7D&hash=abc";
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        location: { hash: `#tgWebAppData=${encodeURIComponent(raw)}`, search: "" },
        sessionStorage: { getItem: () => null },
        Telegram: { WebApp: { platform: "android", initData: "" } },
      },
    });
    expect(getInitData()).toBe(raw);
  });

  it("does not trust launch fallbacks in an ordinary browser", () => {
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        location: { hash: "#tgWebAppData=stale", search: "?tgWebAppData=stale" },
        sessionStorage: { getItem: () => "tgWebAppData=stale" },
        Telegram: undefined,
      },
    });
    expect(getInitData()).toBe("");
  });

  it("keeps sendData within Telegram's byte limit for non-ASCII notes", () => {
    const json = serializeInquiry({ ...payload, notes: "я".repeat(2000) });
    expect(json).not.toBeNull();
    expect(new TextEncoder().encode(json!).byteLength).toBeLessThanOrEqual(4096);
    expect(JSON.parse(json!).notes.length).toBeLessThan(2000);
  });

  it("carries the structured brief through the legacy Telegram hand-off", () => {
    const json = serializeInquiry({
      ...payload,
      brief: {
        city: "dubai",
        date: "2026-10-20",
        budget: "up to 700$",
        services: ["social-companionship"],
        locale: "en",
      },
    });
    expect(JSON.parse(json!).brief).toMatchObject({
      city: "dubai",
      services: ["social-companionship"],
    });
  });

  it("returns null when the fixed fields alone exceed the limit", () => {
    const json = serializeInquiry({ ...payload, name: "x".repeat(5000), notes: "" });
    expect(json).toBeNull();
  });

  it("creates a stable retry key without exposing contact data", () => {
    const key = inquiryPayloadKey(payload);
    expect(key).toBe(inquiryPayloadKey({ ...payload }));
    expect(key).not.toContain(payload.contact);
    expect(key).not.toBe(inquiryPayloadKey({ ...payload, city: "Дубай" }));
  });
});

describe("mainButtonLabel", () => {
  it("keeps a short label as is, trimmed", () => {
    expect(mainButtonLabel("  Оставить запрос ")).toBe("Оставить запрос");
  });

  it("is empty for a blank label, so the button stays hidden", () => {
    expect(mainButtonLabel("   ")).toBe("");
  });

  it("caps a long label at Telegram's 64 characters without splitting emoji", () => {
    const label = mainButtonLabel("🌹".repeat(80));
    expect(label.length).toBeLessThanOrEqual(64);
    expect(label.endsWith("…")).toBe(true);
    expect(label.startsWith("🌹")).toBe(true);
    expect(label.slice(0, -1)).toBe("🌹".repeat(31));
  });
});
