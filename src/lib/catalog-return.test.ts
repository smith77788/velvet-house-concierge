import { afterEach, describe, expect, it } from "vitest";
import { catalogNeighbours, rememberCatalogOrder, resetCatalogOrder } from "./catalog-return";

describe("catalog neighbours", () => {
  afterEach(() => resetCatalogOrder());

  it("steps through the catalogue order", () => {
    rememberCatalogOrder(["a", "b", "c"]);
    expect(catalogNeighbours("a")).toEqual({ prev: null, next: "b", index: 0, total: 3 });
    expect(catalogNeighbours("b")).toEqual({ prev: "a", next: "c", index: 1, total: 3 });
    expect(catalogNeighbours("c")).toEqual({ prev: "b", next: null, index: 2, total: 3 });
  });

  it("is null for a profile outside the order or a single result", () => {
    rememberCatalogOrder(["a", "b"]);
    expect(catalogNeighbours("z")).toBeNull();
    rememberCatalogOrder(["a"]);
    expect(catalogNeighbours("a")).toBeNull();
  });
});
