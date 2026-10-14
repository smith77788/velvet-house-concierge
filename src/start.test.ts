import { describe, expect, it } from "vitest";
import { z } from "zod";
import { isValidationError } from "./start";
import { adminAuthInput } from "./lib/admin.server";

describe("server function validation errors", () => {
  it("treats a rejected non-UUID admin id as a validation (400) error", () => {
    const schema = adminAuthInput.extend({ photoId: z.string().uuid() });
    let caught: unknown;
    try {
      schema.parse({ initData: "", photoId: "../../etc/passwd" });
    } catch (e) {
      caught = e;
    }
    expect(isValidationError(caught)).toBe(true);
  });

  it("does not turn other failures into client errors", () => {
    expect(isValidationError(new Error("UNAUTHORIZED"))).toBe(false);
    expect(isValidationError(null)).toBe(false);
    expect(isValidationError("ZodError")).toBe(false);
  });
});
