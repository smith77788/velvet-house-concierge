import { describe, expect, it } from "vitest";
import { groupSources, sourceLabel, sourceLink, sourceName } from "./sources";

describe("sources", () => {
  it("turns what the owner types into a safe link name", () => {
    expect(sourceName("@Lux_Moscow ")).toBe("lux_moscow");
    expect(sourceName("https://t.me/LuxMoscow")).toBe("luxmoscow");
    expect(sourceName("канал")).toBeNull();
    expect(sourceLink("tc_bot", "lux")).toBe("https://t.me/tc_bot?start=src_lux");
    // Fits Telegram's 64-character start parameter.
    expect(`src_${sourceName("x".repeat(100))}`.length).toBeLessThanOrEqual(64);
  });

  it("labels built-in links by kind and the owner's links by name", () => {
    expect(sourceLabel(null)).toMatch(/без метки/);
    expect(sourceLabel("src_Lux")).toBe("lux");
    expect(sourceLabel("ref_abcdefgh")).toBe("приглашения гостей");
    expect(sourceLabel("g_abcdefghjk")).toBe("подарки и пропуска");
    expect(sourceLabel("c_00000000-0000-0000-0000-000000000000")).toBe("наш канал");
    expect(sourceLabel("premium_moscow")).toBe("ссылка на закрытый каталог");
  });

  it("merges rows with the same label, most people first", () => {
    const rows = groupSources([
      { start_param: "ref_aaaaaaaa", people: 1, requested: 1, paid: 0 },
      { start_param: "src_lux", people: 5, requested: 2, paid: 1 },
      { start_param: "ref_bbbbbbbb", people: 2, requested: 0, paid: 1 },
    ]);
    expect(rows).toEqual([
      { label: "lux", own: true, people: 5, requested: 2, paid: 1 },
      { label: "приглашения гостей", own: false, people: 3, requested: 1, paid: 1 },
    ]);
  });
});

describe("ad costs", () => {
  it("reads amounts the way people type them", async () => {
    const { parseRub, perHead } = await import("./sources");
    expect(parseRub("5000")).toBe(5000);
    expect(parseRub("5 000 ₽")).toBe(5000);
    expect(parseRub("5000р.")).toBe(5000);
    expect(parseRub("2,5к")).toBe(2500);
    expect(parseRub("1.5k")).toBe(1500);
    expect(parseRub("3000 руб.")).toBe(3000);
    expect(parseRub("0")).toBe(0);
    expect(parseRub("много")).toBeNull();
    expect(parseRub("-5")).toBeNull();
    expect(perHead(5000, 4)).toMatch(/^1\s250 ₽$/);
    expect(perHead(5000, 0)).toBe("—");
  });
});
