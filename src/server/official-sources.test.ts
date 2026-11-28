import { beforeEach, describe, expect, it, vi } from "vitest";
import { checkOfficial, loadOfficialSources } from "./official";

const store = vi.hoisted(() => ({ settings: {} as Record<string, string> }));
vi.mock("./db", () => ({ dbAvailable: () => true, getSettings: async () => store.settings }));
vi.mock("@/bot/status", () => ({ getBotStatus: () => ({ username: "AgencyBot" }) }));

beforeEach(() => {
  store.settings = {};
});

describe("shared website and bot verification sources", () => {
  it("loads all approved contacts and observes replacement and clearing", async () => {
    store.settings.telegram = "@primary_manager";
    store.settings.trusted_manager_contacts = "@manager_one\n@manager_two\n+79991234567";
    const sources = await loadOfficialSources();
    expect(checkOfficial("@manager_one", sources)).toEqual({ status: "official", role: "manager" });
    expect(checkOfficial("https://t.me/manager_two", sources).status).toBe("official");
    expect(checkOfficial("8 (999) 123-45-67", sources).status).toBe("official");
    store.settings.trusted_manager_contacts = "@manager_two";
    expect(checkOfficial("@manager_one", await loadOfficialSources()).status).toBe("unknown");
    store.settings.trusted_manager_contacts = "";
    expect(checkOfficial("@manager_two", await loadOfficialSources()).status).toBe("unknown");
    expect(checkOfficial("@primary_manager", await loadOfficialSources()).status).toBe("official");
  });

  it("fails closed on malformed stored data without trusting any partial list", async () => {
    store.settings.trusted_manager_contacts = "@manager_one\nhttps://evil.com/manager_two";
    expect(checkOfficial("@manager_one", await loadOfficialSources()).status).toBe("unknown");
    expect(checkOfficial("@AgencyBot", await loadOfficialSources())).toEqual({
      status: "official",
      role: "bot",
    });
  });
});
