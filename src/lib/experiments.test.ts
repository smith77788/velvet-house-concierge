import { describe, expect, it } from "vitest";
import { assignControlledExperiment, isSafeExperimentSubject } from "./experiments";

describe("controlled experiment hooks", () => {
  it("assigns the same anonymous subject deterministically", () => {
    const a = assignControlledExperiment("profile_ranking_explanations_v1", "anonymous01");
    expect(assignControlledExperiment("profile_ranking_explanations_v1", "anonymous01")).toBe(a);
    expect(["legacy-ranking", "explained-ranking"]).toContain(a);
  });

  it("fails closed for values that could contain PII", () => {
    expect(isSafeExperimentSubject("anonymous01")).toBe(true);
    expect(isSafeExperimentSubject("john@example.com")).toBe(false);
    expect(assignControlledExperiment("profile_ranking_explanations_v1", "john@example.com")).toBe(
      "legacy-ranking",
    );
  });
});
