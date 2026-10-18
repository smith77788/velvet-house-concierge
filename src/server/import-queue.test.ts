import { describe, expect, it } from "vitest";
import { canTransitionImportJob, normalizeImportJobStatus } from "./import-queue";

describe("profile import queue state machine", () => {
  it("rejects unknown persisted states instead of exposing them as actionable", () => {
    expect(normalizeImportJobStatus("running")).toBe("failed");
    expect(normalizeImportJobStatus(null)).toBe("failed");
    expect(normalizeImportJobStatus("preview")).toBe("preview");
  });

  it("allows the operator flow from preview to a terminal outcome", () => {
    expect(canTransitionImportJob("preview", "draft")).toBe(true);
    expect(canTransitionImportJob("preview", "published")).toBe(true);
    expect(canTransitionImportJob("preview", "cancelled")).toBe(true);
    expect(canTransitionImportJob("draft", "published")).toBe(true);
    expect(canTransitionImportJob("draft", "failed")).toBe(true);
  });

  it("keeps published and cancelled audit facts immutable", () => {
    expect(canTransitionImportJob("published", "preview")).toBe(false);
    expect(canTransitionImportJob("published", "failed")).toBe(false);
    expect(canTransitionImportJob("cancelled", "preview")).toBe(false);
    expect(canTransitionImportJob("failed", "preview")).toBe(true);
  });
});
