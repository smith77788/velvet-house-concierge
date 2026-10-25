import { describe, expect, test } from "vitest";
import { managerCommands, permsList } from "./staff";

describe("manager rights in the bot", () => {
  test("the / list follows the rights", () => {
    const base = managerCommands([]).map((c) => c.command);
    expect(base).toEqual(["menu", "status", "help"]);
    const full = managerCommands(["leads", "placement", "stats"]).map((c) => c.command);
    expect(full).toEqual(["menu", "inbox", "status", "help", "members", "listings", "sources"]);
    // Owner-only commands never reach a manager.
    expect(full).not.toContain("backup");
    expect(full).not.toContain("staff");
  });

  test("rights are listed, or the empty set is explained", () => {
    expect(permsList(["leads"])).toBe("• Заявки, клиенты и чаты");
    expect(permsList([])).toContain("/staff");
  });
});
