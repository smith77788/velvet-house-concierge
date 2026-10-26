import { describe, expect, it } from "vitest";
import { viewedProfiles } from "./warm-signals";

describe("viewedProfiles", () => {
  it("keeps profile names newest first without repeats", () => {
    expect(
      viewedProfiles([
        "Смотрел анкету: Ева",
        "Открыл приложение",
        "Смотрел анкету: Мия",
        "Смотрел анкету: Ева",
      ]),
    ).toEqual(["Ева", "Мия"]);
  });
});
