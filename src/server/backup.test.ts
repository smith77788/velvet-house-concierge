import { describe, expect, it } from "vitest";
import { BACKUP_FORMAT, backupFileName, orderByDependencies, validateBackup } from "./backup";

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

describe("backup envelope", () => {
  const valid = {
    format: BACKUP_FORMAT,
    version: 1,
    createdAt: "2026-10-11T00:00:00.000Z",
    tables: [{ name: "profiles", rows: [{ id: "p1" }] }],
  };

  it("accepts the current version and rejects malformed or future payloads", () => {
    expect(() => validateBackup(valid)).not.toThrow();
    expect(() => validateBackup({ ...valid, version: 2 })).toThrow("unsupported backup version: 2");
    expect(() =>
      validateBackup({ ...valid, tables: [{ name: "profiles;drop", rows: [] }] }),
    ).toThrow("invalid table name");
    expect(() =>
      validateBackup({
        ...valid,
        tables: [
          { name: "profiles", rows: [] },
          { name: "profiles", rows: [] },
        ],
      }),
    ).toThrow("duplicate table");
  });
});
