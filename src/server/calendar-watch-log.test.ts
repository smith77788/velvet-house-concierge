import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { todayKey } from "@/lib/calendar";
import { setBusyDays } from "./calendar";

const fake = vi.hoisted(() => ({ sql: vi.fn(), notify: vi.fn() }));
vi.mock("./db", () => ({
  dbAvailable: () => true,
  ensureSchema: async () => {},
  sql: () => fake.sql,
}));
vi.mock("./watchlists", () => ({ notifyAvailabilityWatchers: fake.notify }));

const profile = "00000000-0000-0000-0000-000000000123";

describe("calendar availability notification diagnostics", () => {
  beforeEach(() => {
    fake.notify.mockReset();
    fake.sql.mockReset();
    fake.sql.mockImplementation(async (strings: TemplateStringsArray) =>
      strings[0].includes("DELETE FROM profile_busy_days") ? [{ day: todayKey() }] : [],
    );
  });
  afterEach(() => vi.restoreAllMocks());

  it("keeps the saved release and logs only a fixed category on notification failure", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    fake.notify.mockRejectedValue(new Error("synthetic-private-profile-field"));
    await expect(setBusyDays(profile, [], [todayKey()])).resolves.toBeUndefined();
    await vi.waitFor(() => expect(log).toHaveBeenCalledOnce());
    expect(fake.notify).toHaveBeenCalledExactlyOnceWith(profile, [todayKey()]);
    expect(log.mock.calls).toEqual([["[calendar] watcher notification failed"]]);
  });

  it("does not log an error when notification succeeds", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    fake.notify.mockResolvedValue(1);
    await setBusyDays(profile, [], [todayKey()]);
    expect(fake.notify).toHaveBeenCalledExactlyOnceWith(profile, [todayKey()]);
    expect(log).not.toHaveBeenCalled();
  });
});
