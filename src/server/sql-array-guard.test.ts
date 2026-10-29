import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

// postgres.js serialises an untyped sql.array(...) as "a,b" (a malformed
// array literal) when it is sent before the pool has fetched the array types,
// i.e. by the first queries after a start. Plain JS arrays with an explicit
// ::text[] / ::int[] cast work on a cold pool, so they are the only form used.
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sources(full);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
  });
}

describe("database array parameters", () => {
  it("never uses the untyped sql.array() helper", () => {
    const offenders = ["src/server", "src/bot", "src/lib"]
      .flatMap((dir) => sources(dir))
      .filter((file) => /\b(?:sql\(\)|s|tx|sql)\.array\(/.test(readFileSync(file, "utf8")));
    expect(offenders).toEqual([]);
  });
});
