import { describe, expect, it } from "vitest";
import { inquiryDateProblem } from "./inquiry-date";

describe("inquiryDateProblem", () => {
  const today = "2026-10-19";
  it("accepts today, the future and no date", () => {
    expect(inquiryDateProblem(today, today)).toBeNull();
    expect(inquiryDateProblem("2026-12-31", today)).toBeNull();
    expect(inquiryDateProblem("", today)).toBeNull();
    expect(inquiryDateProblem(null, today)).toBeNull();
  });
  it("leaves free text alone", () => {
    expect(inquiryDateProblem("на выходных", today)).toBeNull();
  });
  it("refuses a past day, with the server's slack for midnight", () => {
    expect(inquiryDateProblem("2026-10-18", today)).toBe("past");
    expect(inquiryDateProblem("2026-10-18", today, 1)).toBeNull();
    expect(inquiryDateProblem("2026-10-17", today, 1)).toBe("past");
  });
  it("refuses a date years ahead", () => {
    expect(inquiryDateProblem("2028-10-18", today)).toBeNull();
    expect(inquiryDateProblem("2052-10-19", today)).toBe("far");
  });
});
