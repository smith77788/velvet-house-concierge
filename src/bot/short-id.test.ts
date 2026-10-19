import { describe, expect, it } from "vitest";
import { pickByShortId } from "./short-id";

const all = [
  { id: "3a1b2c3d-0000-4000-8000-000000000001" },
  { id: "3a1b2c9f-0000-4000-8000-000000000002" },
  { id: "7f00aa11-0000-4000-8000-000000000003" },
];

describe("pickByShortId", () => {
  it("refuses a one-character prefix instead of taking the first match", () => {
    expect(pickByShortId(all, "3")).toEqual({ ok: false, reason: "too_short" });
  });

  it("refuses a prefix shared by two profiles", () => {
    expect(pickByShortId(all, "3a1b2c")).toEqual({ ok: false, reason: "ambiguous" });
  });

  it("finds a unique prefix and a full id, whatever the case", () => {
    expect(pickByShortId(all, "3A1B2C3D")).toEqual({ ok: true, profile: all[0] });
    expect(pickByShortId(all, all[2].id)).toEqual({ ok: true, profile: all[2] });
  });

  it("says when nothing matches", () => {
    expect(pickByShortId(all, "ffffffff")).toEqual({ ok: false, reason: "not_found" });
  });
});
