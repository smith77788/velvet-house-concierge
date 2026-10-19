import { describe, expect, it } from "vitest";
import { unzipSync, zipSync } from "fflate";
import { parseCsv, parseTable, parseXlsx, toCsv, toXlsx, XLSX_PART_MAX_BYTES } from "./sheets";

const table = {
  header: ["Имя", "Телефоны", "Заметка"],
  rows: [
    ["Анна", "+7 999 111-22-33", 'Сказала "да", ждёт\nзвонка'],
    ["=HYPERLINK(1)", "", "a;b,c"],
  ],
};

describe("sheets", () => {
  it("round-trips CSV, keeps phones and neutralises formulas", () => {
    const csv = toCsv(table);
    expect(csv.startsWith("﻿")).toBe(true);
    expect(csv).toContain("'=HYPERLINK(1)");
    expect(csv).toContain("+7 999 111-22-33");
    expect(parseCsv(csv)).toEqual(table);
  });

  it("reads semicolon CSV from Russian Excel", () => {
    expect(parseCsv("Имя;Телефон\r\nОлег;89991234567\r\n")).toEqual({
      header: ["Имя", "Телефон"],
      rows: [["Олег", "89991234567"]],
    });
  });

  it("round-trips XLSX", () => {
    const bytes = toXlsx(table);
    expect(bytes[0]).toBe(0x50);
    expect(parseXlsx(bytes)).toEqual({
      header: table.header,
      rows: [table.rows[0], ["=HYPERLINK(1)", "", "a;b,c"]],
    });
    expect(parseTable("clients.xlsx", bytes).rows).toHaveLength(2);
  });

  it("refuses a zip bomb instead of unpacking it", () => {
    // A sheet that claims more than the cap once unpacked: tiny on the wire.
    const bomb = zipSync(
      {
        "xl/workbook.xml": new TextEncoder().encode("<workbook/>"),
        "xl/worksheets/sheet1.xml": new Uint8Array(XLSX_PART_MAX_BYTES + 1),
      },
      { level: 9 },
    );
    expect(bomb.byteLength).toBeLessThan(1_000_000);
    expect(() => parseXlsx(bomb)).toThrow(/слишком большой/);
  });

  it("unpacks only the workbook parts it reads", () => {
    const bytes = toXlsx(table);
    const withJunk = zipSync({
      ...unzipSync(bytes),
      "xl/media/huge.bin": new Uint8Array(XLSX_PART_MAX_BYTES + 1),
    });
    expect(parseXlsx(withJunk).rows).toHaveLength(2);
  });
});
