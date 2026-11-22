import { isExplicit, stripExplicit } from "@/lib/explicit-terms";
import { test, expect } from "vitest";
test("x", () => {
  for (const t of [
    "МБР",
    "Классика",
    "классика + МБР",
    "Массаж",
    "Анал",
    "окончание в рот",
    "куни",
    "Глубокий минет",
    "секс",
    "GFE",
    "кончить",
  ])
    expect(isExplicit(t), t).toBe(true);
  for (const t of [
    "Светское сопровождение",
    "закончила МГУ",
    "аналитик в банке",
    "канал",
    "классическая музыка",
    "Куницына",
    "Деловые мероприятия",
    "рост 169",
    "окончила университет",
  ])
    expect(isExplicit(t), t).toBe(false);
  expect(stripExplicit("Люблю театр. Классика, МБР. Говорю по-английски.")).toBe(
    "Люблю театр. Говорю по-английски.",
  );
});
