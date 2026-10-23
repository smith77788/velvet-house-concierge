import { afterAll, beforeAll, describe, expect, it } from "vitest";

// The agency's client stop list, against a real Postgres ("<name>_stoplist").

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("client stop list (real DB)", () => {
  let stop: typeof import("./client-stoplist");
  let sql: typeof import("./db").sql;

  beforeAll(async () => {
    const url = new URL(BASE!);
    const name = `${url.pathname.slice(1) || "postgres"}_stoplist`;
    const postgres = (await import("postgres")).default;
    const admin = postgres(BASE!, { max: 1, onnotice: () => {} });
    const [exists] = await admin`SELECT 1 FROM pg_database WHERE datname = ${name}`;
    if (!exists) await admin.unsafe(`CREATE DATABASE "${name}"`);
    await admin.end();
    url.pathname = `/${name}`;
    process.env.DATABASE_URL = url.toString();
    ({ sql } = await import("./db"));
    await sql()`DROP TABLE IF EXISTS client_stoplist CASCADE`;
    stop = await import("./client-stoplist");
  });

  afterAll(async () => {
    await sql().end();
  });

  it("adds, flags, lists and removes a client", async () => {
    expect(await stop.onStoplist(700)).toBe(false);
    expect(await stop.onStoplist(null)).toBe(false);
    await stop.addToStoplist(700, "не пришёл <дважды>", "@manager");
    const e = await stop.stoplistEntry(700);
    expect(e).toMatchObject({ userId: 700, reason: "не пришёл <дважды>", addedBy: "@manager" });
    expect(stop.stoplistBadge(e!)).toContain("не пришёл &lt;дважды&gt;");
    await stop.addToStoplist(700, "фальшивый чек", null);
    expect((await stop.listStoplist()).map((r) => r.reason)).toEqual(["фальшивый чек"]);
    expect(await stop.removeFromStoplist(700)).toBe(true);
    expect(await stop.removeFromStoplist(700)).toBe(false);
    expect(await stop.onStoplist(700)).toBe(false);
  });
});
