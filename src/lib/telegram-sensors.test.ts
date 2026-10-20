import { describe, expect, it } from "vitest";
import { headingDeg, screenRoll, turnDeg } from "./telegram-sensors";

describe("looking around with the phone", () => {
  it("turning right turns the heading clockwise, held flat or upright", () => {
    // Flat on the palm: alpha grows when the phone turns left.
    expect(turnDeg(headingDeg(0, 0, 0), headingDeg(-20, 0, 0))).toBeCloseTo(20, 0);
    // Upright, as when looking through it.
    expect(turnDeg(headingDeg(0, 90, 0), headingDeg(-20, 90, 0))).toBeCloseTo(20, 0);
    // Halfway between.
    expect(turnDeg(headingDeg(10, 45, 0), headingDeg(-10, 45, 0))).toBeCloseTo(20, 0);
  });

  it("takes the shortest way round", () => {
    expect(turnDeg(170, -170)).toBe(20);
    expect(turnDeg(-170, 170)).toBe(-20);
    expect(turnDeg(0, 180)).toBe(180);
  });

  it("reads sideways tilt as the guest sees the screen", () => {
    // Portrait, right side down.
    expect(screenRoll(0, 15, 0)).toBeCloseTo(15, 0);
    expect(screenRoll(70, 15, 0)).toBeGreaterThan(3);
    expect(screenRoll(70, -15, 0)).toBeLessThan(-3);
    // Level phone: no tilt in any rotation.
    for (const angle of [0, 90, 180, 270])
      expect(Math.abs(screenRoll(0, 0, angle))).toBeLessThan(1e-9);
    // Landscape, flat: the screen's right edge is the phone's bottom.
    expect(screenRoll(12, 0, 90)).toBeCloseTo(12, 0);
    expect(screenRoll(12, 0, 270)).toBeCloseTo(-12, 0);
  });
});
