import { describe, expect, it } from "vitest";
import { greetStatus } from "./recognition";

describe("recognition: pure parts", () => {
  it("greets only regular and VIP guests with their status", () => {
    expect(greetStatus("vip")).toBe("vip");
    expect(greetStatus("regular")).toBe("regular");
    expect(greetStatus("blocked")).toBeNull();
    expect(greetStatus("new")).toBeNull();
  });
});
