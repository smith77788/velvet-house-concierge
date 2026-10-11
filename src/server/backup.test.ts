import { describe, expect, it } from "vitest";
import { orderByDependencies } from "./backup";

describe("orderByDependencies", () => {
  it("puts referenced tables first", () => {
    const order = orderByDependencies(
      ["photos", "leads", "profiles", "settings"],
      [
        ["photos", "profiles"],
        ["leads", "profiles"],
      ],
    );
    expect(order.indexOf("profiles")).toBeLessThan(order.indexOf("photos"));
    expect(order.indexOf("profiles")).toBeLessThan(order.indexOf("leads"));
    expect(order).toHaveLength(4);
  });

  it("survives self-references and cycles", () => {
    const order = orderByDependencies(
      ["a", "b"],
      [
        ["a", "a"],
        ["a", "b"],
        ["b", "a"],
      ],
    );
    expect(order.sort()).toEqual(["a", "b"]);
  });
});
