import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// Evening newcomer summary against a real Postgres.

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("newcomer digest (real DB)", () => {
  let sql: typeof import("@/server/db").sql;
  let d: typeof import("./newcomer-digest");

  async function guest(tg: number) {
    const [c] = await sql()<{ id: string }[]>`
      INSERT INTO clients (tg_user_id, display_name, bot_started_at)
      VALUES (${tg}, ${`u${tg}`}, now() - interval '2 hours') RETURNING id`;
    return c.id;
  }
  const viewed = (id: string, name: string) =>
    sql()`INSERT INTO client_events (client_id, kind, summary)
          VALUES (${id}, 'profile_view', ${`Смотрел анкету: ${name}`})`;

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "newcomers");
    process.env.ADMIN_IDS = "1";
    ({ sql } = await import("@/server/db"));
    await (await import("./db")).ensureSchema();
    await (await import("./crm")).ensureCrmSchema();
    d = await import("./newcomer-digest");
  });

  afterAll(async () => {
    await sql().end();
  });

  it("counts the day's newcomers and lists who still waits for a manager", async () => {
    const waiting = await guest(300);
    await viewed(waiting, "Ева");
    const answered = await guest(301);
    await viewed(answered, "Мия");
    await sql()`INSERT INTO client_messages (client_id, direction, text, author)
                VALUES (${answered}, 'out', 'Здравствуйте', '@manager')`;
    await guest(302); // only pressed /start
    const digest = (await d.getNewcomerDigest())!;
    expect(digest).toMatchObject({ started: 3, looked: 2, answered: 1, requested: 0 });
    // Everyone is listed, the one who looked and waits first.
    expect(digest.people.map((p) => p.tgUserId)).toEqual([300, 302, 301]);
    expect(digest.people[0]).toMatchObject({ clientId: waiting, viewed: ["Ева"], answered: false });
    const text = d.newcomerDigestText(digest)!;
    expect(text).toContain("Пришли в бот: <b>3</b>");
    expect(text).toContain("<b>u300</b> · <code>300</code>");
    expect(text).toContain("🔥 смотрел, ждёт ответа");
    expect(d.newcomerDigestKeyboard(digest)).toBeUndefined();
    const card = d.newcomerCardText(digest.people[0], null);
    expect(card).toContain("Смотрел анкеты: Ева");
    expect(card).toContain("Менеджер: ещё не писал");
    expect((await d.getNewcomer(answered))?.answered).toBe(true);
  });
});
