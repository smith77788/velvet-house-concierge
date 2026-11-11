import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// Birthday greeting against a real Postgres.

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("birthday greeting (real DB)", () => {
  let db: typeof import("./db");
  let bd: typeof import("./birthday");

  async function guest(id: number, birthday: string | null, extra?: (id: number) => Promise<void>) {
    await db.sql()`
      INSERT INTO clients (tg_user_id, display_name, first_name, bot_started_at, birthday, manager_id)
      VALUES (${id}, ${`g${id}`}, ${`Guest${id}`}, now(), ${birthday}, ${id === 10 ? 1 : null})`;
    await extra?.(id);
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "birthday");
    process.env.ADMIN_IDS = "1";
    db = await import("./db");
    bd = await import("./birthday");
    await bd.ensureBirthdaySchema();
  });

  afterAll(async () => {
    await db.sql().end();
  });

  it("greets today's birthdays once a year and leaves the manager a task", async () => {
    await guest(1, "1990-11-11"); // admin
    await guest(10, "1990-11-11");
    await guest(11, "1985-11-12"); // tomorrow
    await guest(12, null);
    await guest(13, "1992-11-11", async (id) => {
      await db.sql()`UPDATE clients SET bot_blocked_at = now() WHERE tg_user_id = ${id}`;
    });
    await guest(14, "1988-02-29");

    const got = await bd.takeDueBirthdays("2026-11-11");
    expect(got.map((d) => d.userId)).toEqual([10]);
    expect(got[0]).toMatchObject({ name: "Guest10", managerId: 1 });
    await bd.addBirthdayTask(got[0]);
    const [task] = await db.sql()<{ text: string; assignee_id: string }[]>`
      SELECT text, assignee_id FROM client_tasks WHERE client_id = ${got[0].clientId}`;
    expect(task.text).toContain("день рождения");
    expect(Number(task.assignee_id)).toBe(1);

    expect(await bd.takeDueBirthdays("2026-11-11")).toEqual([]);
    expect((await bd.takeDueBirthdays("2027-11-11")).map((d) => d.userId)).toEqual([10]);
    expect((await bd.takeDueBirthdays("2026-02-28")).map((d) => d.userId)).toEqual([14]);
  });

  it("can be switched off by the owner", async () => {
    await db.setSetting(bd.BIRTHDAY_SETTING, "0");
    expect(await bd.takeDueBirthdays("2028-11-11")).toEqual([]);
    await db.setSetting(bd.BIRTHDAY_SETTING, "1");
    expect((await bd.takeDueBirthdays("2028-11-11")).map((d) => d.userId)).toEqual([10]);
  });
});
