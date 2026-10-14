import { describe, expect, it } from "vitest";
import { demoCatalogEnabled } from "./catalog.server";
import { isPlaceholderProfile } from "./profiles";

describe("catalogue trust boundary", () => {
  it("never enables fictional inventory implicitly in production", () => {
    expect(demoCatalogEnabled({ NODE_ENV: "production", DEMO_CATALOG: undefined })).toBe(false);
    expect(demoCatalogEnabled({ NODE_ENV: "production", DEMO_CATALOG: "true" })).toBe(true);
  });

  it("keeps local demo mode controllable", () => {
    expect(demoCatalogEnabled({ NODE_ENV: "development", DEMO_CATALOG: undefined })).toBe(true);
    expect(demoCatalogEnabled({ NODE_ENV: "development", DEMO_CATALOG: "false" })).toBe(false);
  });

  it("identifies only bundled demonstration records", () => {
    expect(isPlaceholderProfile("p1")).toBe(true);
    expect(isPlaceholderProfile("real-profile-id")).toBe(false);
  });
});
