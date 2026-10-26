import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const source = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../../routes/${name}`, import.meta.url)), "utf8");

describe("private access conversion path", () => {
  it("keeps one full Private Access surface in the catalogue", () => {
    const profiles = source("profiles.index.tsx");

    expect(profiles.match(/<PremiumAccessPromo\s*\/>/g)).toHaveLength(1);
    expect(profiles).not.toContain("Entry to the paid private catalogue");
  });

  it("adds compact access entry points without creating a new payment flow", () => {
    expect(source("profiles.$id.tsx")).toContain("<PremiumAccessPromo compact />");
    expect(source("shortlist.tsx").match(/<PremiumAccessPromo compact \/>/g)).toHaveLength(1);
  });
});
