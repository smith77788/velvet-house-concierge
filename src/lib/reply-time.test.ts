import { describe, expect, it } from "vitest";
import { replyTimeLabel } from "./reply-time";

describe("replyTimeLabel", () => {
  it("formats minutes and hours per language", () => {
    expect(replyTimeLabel(12, "ru")).toBe("12 мин");
    expect(replyTimeLabel(80, "ru")).toBe("1 ч 20 мин");
    expect(replyTimeLabel(120, "en")).toBe("2 h");
    expect(replyTimeLabel(5, "ar")).toBe("5 دقيقة");
  });
});
