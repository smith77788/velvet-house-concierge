import { describe, expect, it } from "vitest";
import { errorText, errorTextOr } from "./error-text";

describe("admin error text", () => {
  it("names auth codes and validation issues", () => {
    expect(errorText(new Error("UNAUTHORIZED"))).toMatch(/Сессия Telegram/);
    expect(errorText(new Error("FORBIDDEN"))).toMatch(/Недостаточно прав/);
    const zod = JSON.stringify([{ message: "too long", path: ["data", "name"] }]);
    expect(errorText(new Error(zod))).toBe("Проверьте данные (name): too long");
  });

  it("shows a worded server message, or the fallback when there is none", () => {
    expect(errorText(new Error("Нет такой анкеты"))).toBe("Нет такой анкеты");
    expect(errorText(new Error(""), "Не удалось")).toBe("Не удалось");
  });

  it("keeps raw server text out with errorTextOr but still names auth failures", () => {
    expect(errorTextOr(new Error("duplicate key value"), "Не удалось сохранить")).toBe(
      "Не удалось сохранить",
    );
    expect(errorTextOr(new Error("FORBIDDEN"), "Не удалось сохранить")).toMatch(
      /Недостаточно прав/,
    );
    expect(errorTextOr(undefined, "Не удалось сохранить")).toBe("Не удалось сохранить");
  });
});
