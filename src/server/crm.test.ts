import { describe, expect, it } from "vitest";
import {
  buildMemberActivity,
  contactParts,
  mapHeader,
  normPhone,
  normUsername,
  parseImportRows,
  isOverdue,
  priorityForClient,
  safeSpreadsheetCell,
  slaDeadline,
  statusFromText,
  telegramIdentityKey,
} from "./crm";

describe("crm helpers", () => {
  it("builds a bounded member activity stream across CRM and payments", () => {
    const activity = buildMemberActivity({
      leads: [
        {
          id: "lead-1",
          profile_id: null,
          profile_name: "Анна",
          city: "Москва",
          date: "",
          duration: "",
          status: "new",
          created_at: "2026-01-01T10:00:00.000Z",
        },
      ],
      messages: [
        {
          id: "message-1",
          direction: "out",
          text: "Добрый день",
          media: null,
          author: "@manager",
          delivered: true,
          created_at: "2026-01-02T10:00:00.000Z",
        },
      ],
      payments: [
        {
          plan: "month",
          scope: "all",
          days: 30,
          stars: 1500,
          status: "paid",
          created_at: "2026-01-03T10:00:00.000Z",
        },
      ],
      manualOrders: [],
    });

    expect(activity.map((item) => item.kind)).toEqual(["stars_payment", "message", "request"]);
    expect(activity).toHaveLength(3);
  });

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

  it("never uses a missing or mutable username as Telegram identity", () => {
    expect(telegramIdentityKey({ id: 1001, username: undefined })).toBe("telegram:1001");
    expect(telegramIdentityKey({ id: 1001, username: "old_name" })).toBe("telegram:1001");
    expect(telegramIdentityKey({ id: 1002 })).toBe("telegram:1002");
    expect(telegramIdentityKey({ id: 1001 })).not.toBe(telegramIdentityKey({ id: 1002 }));
    expect(telegramIdentityKey(undefined)).toBeNull();
  });

  it("calculates stable SLA deadlines and overdue state", () => {
    const created = new Date("2026-01-01T10:00:00.000Z");
    expect(slaDeadline(created, "urgent").toISOString()).toBe("2026-01-01T11:00:00.000Z");
    expect(slaDeadline(created, "high").toISOString()).toBe("2026-01-01T14:00:00.000Z");
    expect(isOverdue("2026-01-01T09:59:59.000Z", created)).toBe(true);
    expect(isOverdue("2026-01-01T10:00:00.000Z", created)).toBe(false);
    expect(priorityForClient({ unread: 1 })).toBe("urgent");
    expect(priorityForClient({ openLeads: 1 })).toBe("high");
    expect(
      priorityForClient({
        lastSeenAt: "2026-01-02T10:00:00.000Z",
        now: new Date("2026-01-02T12:00:00.000Z"),
      }),
    ).toBe("normal");
    expect(priorityForClient({ lastSeenAt: "2025-12-01T10:00:00.000Z", now: created })).toBe("low");
  });

  it("keeps exported spreadsheet cells inert", () => {
    expect(safeSpreadsheetCell('=HYPERLINK("https://evil.test")')).toBe(
      '\'=HYPERLINK("https://evil.test")',
    );
    expect(safeSpreadsheetCell("  +79991234567")).toBe("'  +79991234567");
    expect(safeSpreadsheetCell("VIP")).toBe("VIP");
    expect(safeSpreadsheetCell("hello - world")).toBe("hello - world");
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
