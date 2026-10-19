import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { isSessionScopedQuery, resetSessionQueries } from "./session-reset";

describe("website sign-in / sign-out", () => {
  it("drops what depends on the visitor and keeps the public catalogue", async () => {
    expect(isSessionScopedQuery(["closed-catalog", "anonymous"])).toBe(true);
    expect(isSessionScopedQuery(["club-state", "anonymous"])).toBe(true);
    expect(isSessionScopedQuery(["catalog"])).toBe(false);

    const qc = new QueryClient();
    qc.setQueryData(["catalog"], ["open"]);
    qc.setQueryData(["closed-catalog", "anonymous"], { profiles: ["secret"] });
    await resetSessionQueries(qc);
    expect(qc.getQueryData(["catalog"])).toEqual(["open"]);
    expect(qc.getQueryData(["closed-catalog", "anonymous"])).toBeUndefined();
  });
});
