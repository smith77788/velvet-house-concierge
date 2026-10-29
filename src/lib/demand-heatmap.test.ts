import { describe, expect, it } from "vitest";
import {
  buildGrid,
  emptyGrid,
  gridTotal,
  hourLabel,
  hoursShare,
  peakSlots,
  slotLabel,
  slowestHours,
} from "./demand-heatmap";

describe("demand heatmap", () => {
  it("folds weekday/hour rows into a Monday-first grid and skips stray rows", () => {
    const g = buildGrid([
      { dow: 1, hour: 0, n: 2 },
      { dow: 7, hour: 23, n: 3 },
      { dow: 8, hour: 1, n: 9 },
      { dow: 3, hour: 24, n: 9 },
    ]);
    expect(g[0][0]).toBe(2);
    expect(g[6][23]).toBe(3);
    expect(gridTotal(g)).toBe(5);
  });

  it("finds the busiest non-overlapping two-hour windows", () => {
    const g = emptyGrid();
    g[4][21] = 5; // Fri 21:00
    g[4][22] = 4; // Fri 22:00
    g[4][23] = 3;
    g[5][0] = 3; // crosses into Saturday
    g[1][12] = 1;
    const peaks = peakSlots(g);
    expect(peaks.map(slotLabel)).toEqual(["Пт 21:00–23:00", "Пт 23:00–01:00", "Вт 11:00–13:00"]);
    expect(peaks.map((p) => p.n)).toEqual([9, 6, 1]);
    expect(peakSlots(emptyGrid())).toEqual([]);
  });

  it("measures the night share, also across midnight", () => {
    const g = emptyGrid();
    g[0][3] = 1;
    g[0][14] = 3;
    expect(hoursShare(g, 0, 9)).toBe(0.25);
    expect(hoursShare(g, 22, 9)).toBe(0.25);
    expect(hoursShare(emptyGrid(), 0, 9)).toBe(0);
  });

  it("names the hours where guests wait longest, only with enough requests", () => {
    const rows = [
      { hour: 2, taken: 4, medianMinutes: 250 },
      { hour: 3, taken: 1, medianMinutes: 900 },
      { hour: 14, taken: 10, medianMinutes: 12 },
      { hour: 23, taken: 5, medianMinutes: 95 },
    ];
    expect(slowestHours(rows).map((r) => hourLabel(r.hour))).toEqual([
      "02:00–03:00",
      "23:00–00:00",
      "14:00–15:00",
    ]);
    expect(slowestHours([])).toEqual([]);
  });
});
