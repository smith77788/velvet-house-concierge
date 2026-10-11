import { describe, expect, it } from "vitest";
import { BACKUP_FORMAT, backupFileName, orderByDependencies } from "./backup";

describe("backup branding", () => {
  it("uses the current product name while keeping a stable extension", () => {
    expect(BACKUP_FORMAT).toBe("trump-curves-backup");
    expect(backupFileName("2026-10-11")).toBe("trump-curves-backup-2026-10-11.vhb");
  });
});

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
