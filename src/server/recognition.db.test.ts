import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// Recognising people from the client base against a real Postgres.

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("recognition (real DB)", () => {
  let sql: typeof import("@/server/db").sql;
  let r: typeof import("./recognition");

  async function imported(name: string, phones: string[], username: string | null = null) {
    const [row] = await sql()<{ id: string }[]>`
      INSERT INTO clients (display_name, phones, tg_username, status, manager)
      VALUES (${name}, ${phones}::text[], ${username}, 'vip', 'Анна') RETURNING id`;
    return row.id;
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "recognition");
    process.env.ADMIN_IDS = "1";
    ({ sql } = await import("@/server/db"));
    const crm = await import("./crm");
    await crm.ensureCrmSchema();
    r = await import("./recognition");
  });

  afterAll(async () => {
    await sql().end();
  });

  it("joins a verified phone to the one imported card and keeps its status", async () => {
    const id = await imported("Олег", ["+79001112233"]);
    const out = await r.recognizeByPhone({ id: 500, first_name: "O" }, "8 900 111-22-33");
    expect(out.kind).toBe("linked");
    if (out.kind !== "linked") return;
    expect(out.card).toMatchObject({ clientId: id, status: "vip", manager: "Анна" });
    const [c] = await sql()<
      { tg_user_id: string }[]
    >`SELECT tg_user_id FROM clients WHERE id = ${id}`;
    expect(Number(c.tg_user_id)).toBe(500);
    const [n] = await sql()<
      { n: number }[]
    >`SELECT COUNT(*)::int AS n FROM clients WHERE tg_user_id = 500`;
    expect(n.n).toBe(1);
    expect((await r.recognizeByPhone({ id: 500 }, "+79001112233")).kind).toBe("already");
  });

  it("stores nothing without a match and refuses ambiguous phones", async () => {
    expect((await r.recognizeByPhone({ id: 501 }, "+79990000000")).kind).toBe("none");
    const [n] = await sql()<
      { n: number }[]
    >`SELECT COUNT(*)::int AS n FROM clients WHERE '+79990000000' = ANY(phones)`;
    expect(n.n).toBe(0);
    await imported("A", ["+79005550000"]);
    await imported("B", ["+79005550000"]);
    expect((await r.recognizeByPhone({ id: 502 }, "+79005550000")).kind).toBe("ambiguous");
  });

  it("username: offered to managers once, joined only on confirmation", async () => {
    const id = await imported("Ник", [], "old_friend");
    await sql()`INSERT INTO clients (tg_user_id, tg_username, display_name) VALUES (800, 'old_friend', 'n')`;
    const m = await r.usernameMatch({ id: 800, username: "Old_Friend" });
    expect(m?.clientId).toBe(id);
    expect(await r.usernameMatch({ id: 800, username: "old_friend" })).toBeNull();
    const [before] = await sql()<
      { tg_user_id: string | null }[]
    >`SELECT tg_user_id FROM clients WHERE id = ${id}`;
    expect(before.tg_user_id).toBeNull();
    const joined = await r.confirmUsernameMatch(id, 800, "owner");
    expect(joined?.clientId).toBe(id);
    const [after] = await sql()<
      { tg_user_id: string }[]
    >`SELECT tg_user_id FROM clients WHERE id = ${id}`;
    expect(Number(after.tg_user_id)).toBe(800);
  });
});
