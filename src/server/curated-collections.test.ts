import { describe, expect, it } from "vitest";
import { validateCuratedCollectionScope } from "./curated-collections";

describe("curated collection access scope", () => {
  it("accepts manual, all-city and known city scopes", () => {
    expect(validateCuratedCollectionScope("manual")).toBe("manual");
    expect(validateCuratedCollectionScope("all")).toBe("all");
    expect(validateCuratedCollectionScope("dubai")).toBe("dubai");
  });

  it("rejects arbitrary scopes so a drop cannot bypass paid access", () => {
    expect(() => validateCuratedCollectionScope("unknown-city")).toThrow(
      "invalid collection scope",
    );
  });
});
