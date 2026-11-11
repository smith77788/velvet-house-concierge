import { describe, expect, it } from "vitest";
import { birthdayKeys } from "./birthday";
import { birthdayMessage } from "@/bot/birthday";

describe("birthday greeting", () => {
  it("greets Feb 29 birthdays on Feb 28 outside leap years", () => {
    expect(birthdayKeys("2026-02-28")).toEqual(["02-28", "02-29"]);
    expect(birthdayKeys("2028-02-28")).toEqual(["02-28"]);
    expect(birthdayKeys("2028-02-29")).toEqual(["02-29"]);
    expect(birthdayKeys("2026-11-11")).toEqual(["11-11"]);
  });

  it("speaks the guest's language and escapes the name", () => {
    const ru = birthdayMessage({ name: "Иван", locale: "ru" }, "https://x.app");
    expect(ru.text).toContain("Иван, с днём рождения!");
    expect(ru.kb).toBeDefined();
    expect(birthdayMessage({ name: "", locale: "en" }, "").text).toContain("Happy birthday! 🎂");
    expect(birthdayMessage({ name: "<a>", locale: "ar" }, "").text).toContain("&lt;a&gt;");
    expect(birthdayMessage({ name: "", locale: "en" }, "").kb).toBeUndefined();
  });
});
