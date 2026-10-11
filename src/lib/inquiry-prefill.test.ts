import { describe, expect, it } from "vitest";
import { contactPrefill } from "./inquiry-prefill";

describe("contactPrefill", () => {
  it("uses the last request first", () => {
    const saved = { name: "Анна", city: "Dubai", method: "whatsapp", contact: "+971 50" };
    expect(contactPrefill(saved, { first_name: "Ann", username: "ann" })).toEqual(saved);
  });

  it("falls back to the Telegram profile", () => {
    expect(contactPrefill(null, { first_name: "Ivan", last_name: "P", username: "ivanp" })).toEqual(
      { name: "Ivan P", contact: "@ivanp", method: "telegram" },
    );
  });

  it("ignores junk in storage", () => {
    expect(contactPrefill({ name: 5, method: "fax", contact: "  " })).toEqual({});
    expect(contactPrefill("x")).toEqual({});
  });
});
