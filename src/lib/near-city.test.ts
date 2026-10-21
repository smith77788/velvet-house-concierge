import { describe, expect, it } from "vitest";
import { distanceKm, nearestCity } from "./near-city";

const all = () => true;

describe("near me", () => {
  it("measures great-circle distance", () => {
    const km = distanceKm([55.7558, 37.6173], [59.9343, 30.3351]);
    expect(km).toBeGreaterThan(620);
    expect(km).toBeLessThan(650);
  });

  it("picks the nearest city within reach", () => {
    expect(nearestCity([55.7, 37.5], undefined, all)).toBe("moscow");
    expect(nearestCity([25.08, 55.14], undefined, all)).toBe("dubai");
    expect(nearestCity([24.5, 54.4], undefined, all)).toBe("abu-dhabi");
  });

  it("says nothing when every city is far away or gone", () => {
    expect(nearestCity([48.85, 2.35], undefined, all)).toBeNull();
    expect(nearestCity([55.7, 37.5], undefined, (s) => s !== "moscow")).toBeNull();
  });
});
