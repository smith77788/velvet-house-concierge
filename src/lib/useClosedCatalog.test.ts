import { describe, expect, it } from "vitest";
import { telegramUserCacheKey } from "./useClosedCatalog";

describe("closed catalogue cache identity", () => {
  it("partitions React Query state by the Telegram user id", () => {
    const a = encodeURIComponent(JSON.stringify({ id: 101 }));
    const b = encodeURIComponent(JSON.stringify({ id: 202 }));
    expect(telegramUserCacheKey(`user=${a}&auth_date=1`)).toBe("user:101");
    expect(telegramUserCacheKey(`user=${b}&auth_date=1`)).toBe("user:202");
  });

  it("fails closed to an anonymous cache partition for missing or malformed data", () => {
    expect(telegramUserCacheKey("")).toBe("anonymous");
    expect(telegramUserCacheKey("user=not-json")).toBe("anonymous");
    expect(telegramUserCacheKey("user=%7B%22id%22%3A0%7D")).toBe("anonymous");
  });
});
