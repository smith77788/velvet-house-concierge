import { describe, expect, it } from "vitest";
import { CRM_INIT_DATA_MAX_LENGTH, crmAuthInput } from "./crm.server";

describe("CRM admin input boundaries", () => {
  it("caps initData before it reaches any CRM handler", () => {
    expect(crmAuthInput.safeParse({ initData: "x".repeat(CRM_INIT_DATA_MAX_LENGTH) }).success).toBe(
      true,
    );
    expect(
      crmAuthInput.safeParse({ initData: "x".repeat(CRM_INIT_DATA_MAX_LENGTH + 1) }).success,
    ).toBe(false);
  });
});
