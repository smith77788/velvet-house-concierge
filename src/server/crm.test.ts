import { describe, expect, it } from "vitest";
import {
  contactParts,
  mapHeader,
  normPhone,
  normUsername,
  parseImportRows,
  statusFromText,
} from "./crm";

describe("crm helpers", () => {
  it("normalises contacts", () => {
    expect(normPhone("8 (999) 123-45-67")).toBe("+79991234567");
    expect(normPhone("9991234567")).toBe("+79991234567");
    expect(normPhone("+971 50 123 4567")).toBe("+971501234567");
    expect(normPhone("12")).toBeNull();
    expect(normUsername("https://t.me/Some_User")).toBe("some_user");
    expect(contactParts("telegram", "@Ivan_Test")).toEqual({
      phone: null,
      email: null,
      username: "ivan_test",
    });
    expect(contactParts("telegram", "+7 999 123 45 67").phone).toBe("+79991234567");
    expect(contactParts("phone", "A@B.ru").email).toBe("a@b.ru");
  });

  it("maps headers and reports bad rows", () => {
    expect(mapHeader(["Telegram ID", "ФИО", "e-mail", "мусор"])).toEqual({
      tg_user_id: 0,
      display_name: 1,
      emails: 2,
    });
    expect(statusFromText("VIP")).toBe("vip");
    expect(statusFromText("постоянный")).toBe("regular");
    const { records, errors } = parseImportRows(
      ["Telegram ID", "Имя", "Статус", "Телефоны"],
      [
        ["283210098.0", "Олег", "", "8999 111 22 33, +7 999 111 22 33"],
        ["x", "Ошибка", "", ""],
        ["", "", "", ""],
      ],
    );
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      tg_user_id: 283210098,
      first_name: "Олег",
      phones: ["+79991112233"],
    });
    expect(errors).toEqual([{ line: 3, error: "Telegram ID «x» — не число" }]);
  });
});
