import { describe, expect, it } from "vitest";
import { contactPrefill } from "./inquiry-prefill";

describe("contactPrefill", () => {
  it("uses the last request first", () => {
    const saved = { name: "Анна", city: "dubai", method: "whatsapp", contact: "+971 50" };
    expect(contactPrefill(saved, { first_name: "Ann", username: "ann" })).toEqual(saved);
  });

  it("maps a saved city name in any language to its slug", () => {
    expect(contactPrefill({ city: "Dubai" }).city).toBe("dubai");
    expect(contactPrefill({ city: "Москва" }).city).toBe("moscow");
    expect(contactPrefill({ city: "Атлантида" }).city).toBeUndefined();
  });

  it("falls back to the Telegram profile", () => {
    expect(contactPrefill(null, { first_name: "Ivan", last_name: "P", username: "ivanp" })).toEqual(
      { name: "Ivan P", contact: "@ivanp", method: "telegram" },
    );
  });

  it("ignores a request saved by another Telegram account on this device", () => {
    const saved = { name: "Менеджер", method: "telegram", contact: "@manager", tgId: 1 };
    expect(contactPrefill(saved, { id: 2, first_name: "✖️" })).toEqual({ name: "✖️" });
    expect(contactPrefill({ ...saved, tgId: undefined }, { id: 2 })).toEqual({});
    expect(contactPrefill(saved, { id: 1 }).contact).toBe("@manager");
  });

  it("ignores junk in storage", () => {
    expect(contactPrefill({ name: 5, method: "fax", contact: "  " })).toEqual({});
    expect(contactPrefill("x")).toEqual({});
  });
});
