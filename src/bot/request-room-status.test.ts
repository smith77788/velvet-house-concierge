import { describe, expect, it } from "vitest";
import { requestRoomStatusKeyboard, requestRoomStatusText } from "./request-room-status";

const room = {
  id: "11111111-1111-4111-8111-111111111111",
  state: "payment" as const,
  version: 4,
  profileName: "<Private profile>",
  city: "Dubai & Abu Dhabi",
  updatedAt: "2026-10-17T00:00:00.000Z",
};

describe("bot request room status", () => {
  it("renders an owner-safe, escaped status summary", () => {
    const text = requestRoomStatusText("en", [{ ...room, workAction: "pay" }]);
    expect(text).toContain("&lt;Private profile&gt;");
    expect(text).toContain("Dubai &amp; Abu Dhabi");
    expect(text).toContain("awaiting payment · version 4");
    expect(text).toContain("Next step: pay against the locked terms");
    expect(text).not.toContain("amount");
    expect(text).not.toContain("paymentReference");
  });

  it("returns no web app keyboard for an untrusted URL", () => {
    expect(requestRoomStatusKeyboard("en", "http://localhost:3000", [room])).toBeUndefined();
  });

  it("keeps the empty state actionable", () => {
    expect(requestRoomStatusText("ru", [])).toContain("создать новый");
  });
});
