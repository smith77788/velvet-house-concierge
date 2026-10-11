import { describe, expect, it } from "vitest";
import { serializeInquiry, type InquiryPayload } from "./telegram";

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
  it("keeps sendData within Telegram's byte limit for non-ASCII notes", () => {
    const json = serializeInquiry({ ...payload, notes: "я".repeat(2000) });
    expect(json).not.toBeNull();
    expect(new TextEncoder().encode(json!).byteLength).toBeLessThanOrEqual(4096);
    expect(JSON.parse(json!).notes.length).toBeLessThan(2000);
  });

  it("returns null when the fixed fields alone exceed the limit", () => {
    const json = serializeInquiry({ ...payload, name: "x".repeat(2000), notes: "" });
    expect(json).toBeNull();
  });
});
