import { describe, expect, it } from "vitest";
import { newUserHello, warmHelp } from "./new-user";

describe("newUserHello", () => {
  it("names the profile the guest came for", () => {
    expect(newUserHello("ru", "Ева")).toContain("Вижу, вы смотрели анкету Ева.");
    expect(newUserHello("en")).not.toContain("profile.");
    expect(newUserHello("en")).toContain("Trump Curves");
  });
});

describe("warmHelp", () => {
  it("names the last profile when known", () => {
    expect(warmHelp("ru", "Ева")).toContain("анкету Ева");
    expect(warmHelp("en")).toContain("choosing a profile");
  });
});
