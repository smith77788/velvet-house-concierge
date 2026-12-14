import { describe, expect, it } from "vitest";
import { isEmptyCity } from "./empty-city";

const at = (citySlug: string, extra: string[] = []) => ({
  citySlug,
  locations: [citySlug, ...extra].map((slug, order) => ({
    citySlug: slug,
    primary: order === 0,
    order,
  })),
});

describe("isEmptyCity", () => {
  it("is empty when the loaded catalogue has no profile in the city", () => {
    expect(isEmptyCity([at("moscow")], "kazan")).toBe(true);
  });

  it("is not empty when a profile is listed there, as a second city too", () => {
    expect(isEmptyCity([at("moscow")], "moscow")).toBe(false);
    expect(isEmptyCity([at("moscow", ["kazan"])], "kazan")).toBe(false);
  });

  it("never marks a city empty without a catalogue", () => {
    expect(isEmptyCity([], "kazan")).toBe(false);
    expect(isEmptyCity(undefined, "kazan")).toBe(false);
  });
});
