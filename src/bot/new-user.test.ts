import { describe, expect, it } from "vitest";
import { newUserHello } from "./new-user";

describe("newUserHello", () => {
  it("names the profile the guest came for", () => {
    expect(newUserHello("ru", "Ева")).toContain("Вижу, вы смотрели анкету Ева.");
    expect(newUserHello("en")).not.toContain("profile.");
    expect(newUserHello("en")).toContain("Trump Curves");
  });
});
