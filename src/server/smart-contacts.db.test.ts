import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// Contacts toolkit against a real Postgres.

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("smart contacts (real DB)", () => {
  let sql: typeof import("@/server/db").sql;
  let sc: typeof import("./smart-contacts");
  let crm: typeof import("./crm");

  async function client(name: string, extra: Record<string, unknown> = {}) {
    const [c] = await sql()<{ id: string }[]>`
      INSERT INTO clients ${sql()({ display_name: name, ...extra })} RETURNING id`;
    return c.id;
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "smartcontacts");
    process.env.ADMIN_IDS = "1";
    ({ sql } = await import("@/server/db"));
    await import("./db").then((db) => db.ensureSchema());
    crm = await import("./crm");
    await crm.ensureCrmSchema();
    sc = await import("./smart-contacts");
  });

  afterAll(async () => {
    await sql().end();
  });

  it("finds duplicates with confidence and forgets dismissed pairs", async () => {
    const a = await client("Олег Петров", { phones: ["380501112233"], tg_user_id: 1001 });
    const b = await client("олег петров", { phones: ["380501112233"] });
    const c = await client("Олег Петров", { tg_user_id: 1002 });
    await client("Ян"); // short names never match on name alone
    await client("Ян");
    const pairs = await sc.duplicatePairs();
    const ab = pairs.find((p) => [p.a.id, p.b.id].sort().join() === [a, b].sort().join());
    expect(ab?.confidence).toBe(0.41); // phone 0.3 + name 0.15
    expect(ab?.reasons).toEqual(["телефон", "имя"]);
    // Two different Telegram accounts sharing only a name: 0.075, below the bar.
    expect(pairs.some((p) => [p.a.id, p.b.id].includes(c) && [p.a.id, p.b.id].includes(a))).toBe(
      false,
    );
    expect(pairs[0].confidence).toBeGreaterThanOrEqual(pairs[pairs.length - 1].confidence);
    await sc.dismissDuplicate(b, a, "Анна");
    expect(
      (await sc.duplicatePairs()).some(
        (p) => [p.a.id, p.b.id].sort().join() === [a, b].sort().join(),
      ),
    ).toBe(false);
  });

  it("keeps versions of manual edits and rolls one back", async () => {
    const id = await client("Ирина", { city: "Киев" });
    await crm.updateClient(id, { city: "Дубай", tags: ["vip"] }, "Анна");
    const [v] = await sc.versionsOf(id);
    expect(v.before).toEqual({ city: "Киев", tags: [] });
    expect(v.after).toEqual({ city: "Дубай", tags: ["vip"] });
    expect(await sc.rollbackVersion(id, v.id, "Анна")).toBe(true);
    const [row] = await sql()<{ city: string; tags: string[] }[]>`
      SELECT city, tags FROM clients WHERE id = ${id}`;
    expect(row).toEqual({ city: "Киев", tags: [] });
    expect((await sc.versionsOf(id))[0].actor).toBe("Анна (откат)");
  });

  it("sets smart tags from leads, without touching manual tags", async () => {
    const id = await client("Постоянный гость", { tg_user_id: 2001, tags: ["ручной"] });
    for (let i = 0; i < 2; i++)
      await sql()`INSERT INTO leads (name, client_id, status, outcome) VALUES ('x', ${id}, 'closed', 'done')`;
    await sc.applySmartTags();
    const [row] = await sql()<{ tags: string[]; auto_tags: string[] }[]>`
      SELECT tags, auto_tags FROM clients WHERE id = ${id}`;
    expect(row).toEqual({ tags: ["ручной"], auto_tags: ["постоянный"] });
    // The tag filter of the client list sees smart tags too.
    const list = await crm.listClients({ tag: "постоянный" });
    expect(list.rows.map((r) => r.id)).toEqual([id]);
  });

  it("writes vCards", () => {
    const vcf = sc.toVcf([
      {
        id: "x",
        display_name: "Олег; Петров",
        first_name: "Олег",
        last_name: "Петров",
        phones: ["+380501112233"],
        emails: ["o@example.com"],
        tg_username: "oleg",
        city: "Киев",
        tags: ["vip"],
        about: "",
      },
    ]);
    expect(vcf).toContain(String.raw`FN:Олег\; Петров`);
    expect(vcf).toContain("TEL;TYPE=CELL:+380501112233");
    expect(vcf).toContain("URL:https://t.me/oleg");
    expect(vcf.endsWith("END:VCARD\r\n")).toBe(true);
  });
});
