import { describe, expect, it } from "vitest";
import { canonicalSharedAppUrl } from "./shared-app-url";

describe("shared app entry from stored post buttons", () => {
  const app = "https://app.example";
  const bot = "EntryBot";

  it("reopens known app sections inside Telegram instead of opening the domain", () => {
    expect(canonicalSharedAppUrl(`${app}/premium`, bot, app)).toBe(
      "https://t.me/EntryBot?startapp=premium",
    );
    expect(canonicalSharedAppUrl(`${app}/send?from=inline`, bot, app)).toBe(
      "https://t.me/EntryBot?startapp=send",
    );
  });

  it("keeps third-party, restricted and existing bot links intact", () => {
    for (const url of [
      "https://another.example/profiles",
      "https://t.me/EntryBot?start=gift",
      "https://t.me/EntryBot?startapp=verify",
      `${app}/admin`,
      `${app}/profiles?redirect=other`,
    ])
      expect(canonicalSharedAppUrl(url, bot, app)).toBe(url);
  });
});
