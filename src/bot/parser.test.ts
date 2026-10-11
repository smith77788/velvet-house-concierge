import { describe, expect, it } from "vitest";
import { parseProfileCaption } from "./parser";

const TEMPLATE = [
  "Имя: Алиса",
  "Возраст: 24",
  "Город: Москва",
  "Рост: 175",
  "Языки: русский, английский",
  "Интересы: Искусство; Гастрономия",
  "Статус: ограничено",
  "Поездки: нет",
  "Featured: да",
  "Описание: первая строка",
  "вторая строка",
].join("\n");

describe("parseProfileCaption", () => {
  it("parses the documented template", () => {
    const { data, missing } = parseProfileCaption(TEMPLATE);
    expect(missing).toEqual([]);
    expect(data).toMatchObject({
      name: "Алиса",
      age: 24,
      citySlug: "moscow",
      heightCm: 175,
      interests: ["Искусство", "Гастрономия"],
      availability: "limited",
      travelAvailable: false,
      featured: true,
      bio: "первая строка\nвторая строка",
    });
    expect(data.languages).toHaveLength(2);
  });

  it("reports missing required fields", () => {
    const { missing } = parseProfileCaption("Рост: 170");
    expect(missing).toEqual(["Имя", "Город", "Возраст"]);
  });

  it("rejects ages below 18", () => {
    const { missing } = parseProfileCaption("Имя: А\nВозраст: 17\nГород: Москва");
    expect(missing).toEqual(["Возраст (от 18 до 99)"]);
  });

  it("keeps an unknown city as a slug", () => {
    const { data } = parseProfileCaption("Имя: Б\nВозраст: 30\nГород: Нижний Тагил");
    expect(data.citySlug).toBe("нижний-тагил");
    expect(data.cityRaw).toBe("Нижний Тагил");
  });
});
