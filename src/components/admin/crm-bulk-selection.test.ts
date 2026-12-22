import { describe, expect, it } from "vitest";
import { currentBulkSelection, sameBulkSnapshot } from "./crm-bulk-selection";

describe("CRM bulk selection", () => {
  const all = { scope: "all", ids: new Set(["a", "b"]) };
  it("clears old recipients across scopes, including A–B–A", () => {
    const mine = currentBulkSelection(all, "mine", new Set(["b"]));
    expect(mine.ids.size).toBe(0);
    expect(currentBulkSelection(mine, "all", all.ids).ids.size).toBe(0);
  });
  it("retains exact selection identity during same-scope pagination", () => {
    expect(currentBulkSelection(all, "all", new Set(["a", "b", "c"]))).toBe(all);
  });
  it("does not reselect a missing client when the row later reappears", () => {
    const pruned = currentBulkSelection(all, "all", new Set(["b"]));
    expect([...pruned.ids]).toEqual(["b"]);
    expect(currentBulkSelection(pruned, "all", all.ids)).toBe(pruned);
  });
  it("rejects unmounted/unready, changed text and same IDs reselected after confirmation", () => {
    const ready = { ready: true, ids: all.ids, text: "reviewed" };
    expect(sameBulkSnapshot(ready, all.ids, "reviewed")).toBe(true);
    expect(sameBulkSnapshot(ready, all.ids)).toBe(true);
    expect(sameBulkSnapshot(null, all.ids)).toBe(false);
    expect(sameBulkSnapshot({ ...ready, ready: false }, all.ids)).toBe(false);
    expect(sameBulkSnapshot(ready, all.ids, "changed")).toBe(false);
    expect(sameBulkSnapshot(ready, new Set(all.ids), "reviewed")).toBe(false);
  });
});
