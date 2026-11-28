import { describe, expect, it } from "vitest";
import { normalizeTrustedManagers, parseTrustedManagers } from "./trusted-managers";

describe("owner-approved manager contacts", () => {
  it("normalizes several managers, multiple contact types and duplicates", () => {
    expect(
      normalizeTrustedManagers(
        "@Manager_One\nhttps://t.me/MANAGER_TWO/\n8 (999) 123-45-67\nTeam@Example.com\n@MANAGER_ONE",
      ),
    ).toBe("@manager_one\n@manager_two\n+79991234567\nteam@example.com");
    expect(parseTrustedManagers("\n")).toEqual([]);
  });

  it.each([
    "https://t.me/manager_one.evil.com",
    "https://evil.com/manager_one",
    "https://t.me/+invite",
    "https://t.me/manager_one/123",
    "@manаger_one",
    "2200 7001 2345 6789",
    "@manager_one garbage",
    "@manager_one" + " ".repeat(201) + "evil",
  ])("rejects invalid contacts atomically: %s", (invalid) => {
    expect(() => parseTrustedManagers(`@valid_manager\n${invalid}`)).toThrow();
  });

  it("caps the list instead of silently truncating it", () => {
    expect(() =>
      parseTrustedManagers(Array.from({ length: 51 }, (_, i) => `@manager_${i}`).join("\n")),
    ).toThrow("50");
  });
});
