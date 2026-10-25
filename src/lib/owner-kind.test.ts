import { describe, expect, it } from "vitest";
import { ownerKindLabel } from "./owner-kind";
import { partnerKind } from "@/server/listings";

describe("who the model works with", () => {
  it("labels all four choices and hides an unset one", () => {
    expect(ownerKindLabel("house")).toBe("Работает с нами");
    expect(ownerKindLabel("agency")).toBe("Анкета от агентства");
    expect(ownerKindLabel("manager")).toBe("Через менеджера");
    expect(ownerKindLabel("model")).toBe("Личная анкета");
    expect(ownerKindLabel("manager", "en")).toBe("Via a manager");
    expect(ownerKindLabel(null)).toBeNull();
  });

  it("keeps partner flows on their two kinds", () => {
    expect(partnerKind("model")).toBe("model");
    expect(partnerKind("manager")).toBe("agency");
    expect(partnerKind("house")).toBe("agency");
    expect(partnerKind(null)).toBeNull();
  });
});
