import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// «Хранилище» against a real Postgres.

const BASE = process.env.TEST_DATABASE_URL;
const MANAGER = 10;
const OTHER_MANAGER = 11;
const GUEST = 500;
const team = (id: number) => id === MANAGER || id === OTHER_MANAGER;

describe.skipIf(!BASE)("business vault (real DB)", () => {
  let sql: typeof import("@/server/db").sql;
  let v: typeof import("./business-vault");

  const msg = (id: number, from: number, text: string, extra: Record<string, unknown> = {}) => ({
    message_id: id,
    date: 1_700_000_000 + id,
    business_connection_id: "conn1",
    chat: { id: GUEST, type: "private", first_name: "Олег", username: "oleg" },
    from: from === GUEST ? { id: GUEST, first_name: "Олег", username: "oleg" } : { id: from },
    text,
    ...extra,
  });

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "vault");
    process.env.ADMIN_IDS = `${MANAGER},${OTHER_MANAGER}`;
    process.env.MKT_PII_KEYS = `1:${"k".repeat(40)}`;
    ({ sql } = await import("@/server/db"));
    await import("./db").then((db) => db.ensureSchema());
    v = await import("./business-vault");
    await v.ensureVaultSchema();
  });

  afterAll(async () => {
    await sql().end();
  });

  it("accepts only the team's connections", async () => {
    const conn = { id: "conn1", user: { id: MANAGER }, user_chat_id: MANAGER, is_enabled: true };
    expect(await v.saveConnection(conn, team)).toBe(true);
    expect(await v.saveConnection({ ...conn, id: "x", user: { id: 777 } }, team)).toBe(false);
    expect(await v.connectionOwner("conn1")).toBe(MANAGER);
    expect(await v.connectionOwner("x")).toBeNull();
  });

  it("archives both sides encrypted, on the client's card", async () => {
    const a = await v.archiveMessage(msg(1, GUEST, "Здравствуйте, Ева свободна?"), MANAGER, team);
    const b = await v.archiveMessage(msg(2, MANAGER, "Да, на вечер"), MANAGER, team);
    expect(a?.direction).toBe("in");
    expect(b).toEqual({ clientId: a!.clientId, direction: "out" });
    const [raw] = await sql()<{ body: string }[]>`
      SELECT body FROM business_messages WHERE msg_id = 1`;
    expect(raw.body.startsWith("e:")).toBe(true);
    expect(raw.body).not.toContain("Ева");
    const [ev] = await sql()<{ n: number }[]>`
      SELECT COUNT(*)::int AS n FROM client_events WHERE kind = 'manager_chat'`;
    expect(ev.n).toBe(1);
    const list = await v.vaultOf(a!.clientId, { id: MANAGER, owner: false });
    expect(list.map((m) => [m.direction, m.text])).toEqual([
      ["in", "Здравствуйте, Ева свободна?"],
      ["out", "Да, на вечер"],
    ]);
    // Another manager does not see a colleague's private chat with someone else's client.
    expect(await v.vaultOf(a!.clientId, { id: OTHER_MANAGER, owner: false })).toEqual([]);
    expect(await v.vaultOf(a!.clientId, { id: OTHER_MANAGER, owner: true })).toHaveLength(2);
  });

  it("keeps earlier versions and deleted content", async () => {
    const r = await v.archiveMessage(
      msg(1, GUEST, "Здравствуйте, Мила свободна?", { edit_date: 1_700_000_100 }),
      MANAGER,
      team,
    );
    const gone = await v.markDeleted(MANAGER, GUEST, [1, 2]);
    expect(gone).toEqual([
      { clientId: r!.clientId, name: "Олег", text: "Здравствуйте, Мила свободна?", media: null },
    ]);
    const [first] = await v.vaultOf(r!.clientId, { id: MANAGER, owner: true });
    expect(first).toMatchObject({
      text: "Здравствуйте, Мила свободна?",
      history: ["Здравствуйте, Ева свободна?"],
      edited: true,
      deleted: true,
    });
  });

  it("ignores chats between team members and reports status", async () => {
    const internal = {
      ...msg(5, OTHER_MANAGER, "привет"),
      chat: { id: OTHER_MANAGER, type: "private" },
    };
    expect(await v.archiveMessage(internal, MANAGER, team)).toBeNull();
    const st = await v.vaultStatus(MANAGER);
    expect(st).toMatchObject({
      connected: true,
      enabled: true,
      messages: 2,
      clients: 1,
      encrypted: true,
    });
  });
});
