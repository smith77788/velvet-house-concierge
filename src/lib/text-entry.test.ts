import { describe, expect, it } from "vitest";
import { raisesKeyboard } from "./text-entry";

describe("raisesKeyboard", () => {
  it("is true for text-like fields", () => {
    expect(raisesKeyboard({ tagName: "INPUT", type: "text" })).toBe(true);
    expect(raisesKeyboard({ tagName: "INPUT", type: "search" })).toBe(true);
    expect(raisesKeyboard({ tagName: "INPUT", type: "tel" })).toBe(true);
    expect(raisesKeyboard({ tagName: "INPUT" })).toBe(true);
    expect(raisesKeyboard({ tagName: "TEXTAREA" })).toBe(true);
    expect(raisesKeyboard({ tagName: "DIV", isContentEditable: true })).toBe(true);
  });

  it("is false for controls that open no keyboard", () => {
    for (const type of ["checkbox", "radio", "range", "date", "time", "submit", "file"])
      expect(raisesKeyboard({ tagName: "INPUT", type })).toBe(false);
    expect(raisesKeyboard({ tagName: "SELECT" })).toBe(false);
    expect(raisesKeyboard({ tagName: "BUTTON" })).toBe(false);
    expect(raisesKeyboard(null)).toBe(false);
  });

  it("is false for read-only or disabled fields", () => {
    expect(raisesKeyboard({ tagName: "INPUT", type: "text", readOnly: true })).toBe(false);
    expect(raisesKeyboard({ tagName: "TEXTAREA", disabled: true })).toBe(false);
  });
});
