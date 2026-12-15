import { describe, expect, it } from "vitest";
import { freshnessLabel, hasPublicUpdateDate } from "./freshness";

describe("freshnessLabel", () => {
  const now = Date.parse("2026-10-12T12:00:00Z");
  const ago = (d: number) => new Date(now - d * 86_400_000 - 1000).toISOString();
  it("speaks plainly while recent and stays silent after a month", () => {
    expect(freshnessLabel(ago(0), "ru", now)).toBe("Анкета обновлена сегодня");
    expect(freshnessLabel(ago(1), "ru", now)).toBe("Анкета обновлена вчера");
    expect(freshnessLabel(ago(3), "ru", now)).toBe("Анкета обновлена 3 дня назад");
    expect(freshnessLabel(ago(11), "ru", now)).toBe("Анкета обновлена 11 дней назад");
    expect(freshnessLabel(ago(21), "ru", now)).toBe("Анкета обновлена 21 день назад");
    expect(freshnessLabel(ago(5), "en", now)).toBe("Profile updated 5 days ago");
    expect(freshnessLabel(ago(31), "ru", now)).toBeNull();
    expect(freshnessLabel(null, "ru", now)).toBeNull();
    expect(freshnessLabel("2030-01-01T00:00:00Z", "ru", now)).toBeNull();
  });

  it("keeps old profiles public and fails closed only on unknown or future dates", () => {
    expect(hasPublicUpdateDate(ago(29), now)).toBe(true);
    expect(hasPublicUpdateDate(ago(31), now)).toBe(true);
    expect(hasPublicUpdateDate(ago(400), now)).toBe(true);
    expect(hasPublicUpdateDate(null, now)).toBe(false);
    expect(hasPublicUpdateDate("2030-01-01T00:00:00Z", now)).toBe(false);
  });
});
