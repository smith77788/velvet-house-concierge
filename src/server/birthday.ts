import { dbAvailable, getSettings, sql } from "./db";
import { ensureCrmSchema, addTask } from "./crm";
import { adminIds } from "./telegram-auth";
import { outreachBlocked } from "./outreach-guard";

// Birthday greeting. A guest who gave their birthday in "Мой профиль" (or a
// manager who wrote it on the client card) gets a short, warm message from
// the bot that day (from 11:00, guests' hours), once a year, and the responsible manager gets a task
// to congratulate them personally: a reason to talk that is about the guest,
// not a sale. Feb 29 birthdays are greeted on Feb 28 in other years.
// Off with /set birthday_greeting 0.

export const BIRTHDAY_SETTING = "birthday_greeting";

let _ready: Promise<void> | null = null;

export function ensureBirthdaySchema(): Promise<void> {
  _ready ??= (async () => {
    await ensureCrmSchema();
    await sql()`
      CREATE TABLE IF NOT EXISTS birthday_greetings (
        tg_user_id BIGINT NOT NULL,
        year INT NOT NULL,
        sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (tg_user_id, year)
      )`;
  })().catch((e) => {
    _ready = null;
    throw e;
  });
  return _ready;
}

export async function birthdayEnabled(): Promise<boolean> {
  const s = await getSettings().catch(() => ({}) as Record<string, string>);
  return (s[BIRTHDAY_SETTING] ?? "").trim() !== "0";
}

const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/** Month-day keys ("MM-DD") whose birthdays fall on this agency day. */
export function birthdayKeys(day: string): string[] {
  const [y, m, d] = day.split("-");
  const keys = [`${m}-${d}`];
  if (m === "02" && d === "28" && !isLeap(Number(y))) keys.push("02-29");
  return keys;
}

export type DueBirthday = {
  clientId: string;
  userId: number;
  name: string;
  locale: string | null;
  managerId: number | null;
};

/**
 * Guests with a birthday on `day` (agency YYYY-MM-DD), each claimed once per
 * year before it is returned.
 */
export async function takeDueBirthdays(day: string, limit = 30): Promise<DueBirthday[]> {
  if (!dbAvailable() || !(await birthdayEnabled())) return [];
  await ensureBirthdaySchema();
  const s = sql();
  const year = Number(day.slice(0, 4));
  const admins = adminIds();
  const rows = await s<
    {
      id: string;
      tg_user_id: string;
      first_name: string | null;
      display_name: string;
      locale: string | null;
      manager_id: string | null;
    }[]
  >`
    SELECT c.id, c.tg_user_id, c.first_name, c.display_name,
      COALESCE(c.locale, c.language_code) AS locale, c.manager_id
    FROM clients c
    WHERE c.birthday IS NOT NULL
      AND to_char(c.birthday, 'MM-DD') = ANY(${birthdayKeys(day)}::text[])
      AND c.tg_user_id IS NOT NULL
      AND c.bot_started_at IS NOT NULL
      AND c.bot_blocked_at IS NULL
      AND c.status <> 'blocked'
      AND NOT (c.tg_user_id = ANY(${admins.length ? admins : [0]}::bigint[]))
      AND NOT EXISTS (SELECT 1 FROM birthday_greetings b
        WHERE b.tg_user_id = c.tg_user_id AND b.year = ${year})
    ORDER BY c.id
    LIMIT ${limit * 2}`;
  const due: DueBirthday[] = [];
  for (const r of rows) {
    if (due.length >= limit) break;
    const userId = Number(r.tg_user_id);
    if (await outreachBlocked(userId, "unsolicited")) continue;
    const claimed = await s`
      INSERT INTO birthday_greetings (tg_user_id, year) VALUES (${userId}, ${year})
      ON CONFLICT DO NOTHING RETURNING tg_user_id`;
    if (!claimed.length) continue;
    due.push({
      clientId: r.id,
      userId,
      name: (r.first_name || r.display_name || "").trim(),
      locale: r.locale,
      managerId: r.manager_id ? Number(r.manager_id) : null,
    });
  }
  return due;
}

/** The manager's task on the client card: congratulate in person today. */
export async function addBirthdayTask(d: DueBirthday, now = new Date()): Promise<void> {
  await addTask(d.clientId, {
    id: undefined,
    text: "🎂 Сегодня день рождения гостя. Бот уже поздравил, напишите лично пару тёплых слов.",
    dueAt: now,
    author: "bot",
    assigneeId: d.managerId,
  });
}
