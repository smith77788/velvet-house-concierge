import { beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// Runs against a real Postgres only when TEST_DATABASE_URL is set (a throwaway
// database: this file gets its own copy, see freshDatabase). Skipped otherwise.
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("client base on Postgres", () => {
  let db: typeof import("./db");
  let crm: typeof import("./crm");
  let dialogs: typeof import("./dialogs");

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(url!, "crm");
    db = await import("./db");
    const s = db.sql();
    await s.unsafe(
      "DROP TABLE IF EXISTS message_relay, client_messages, client_tasks, client_notes, client_events, crm_audit, leads, clients, photos, profiles, settings, club_payments, club_access CASCADE",
    );
    crm = await import("./crm");
    dialogs = await import("./dialogs");
  });

  it("links an earlier request on first use, then new ones by Telegram and by phone", async () => {
    await db.ensureSchema();
    const early = await db.insertLead({
      name: "Ранний",
      city: "Москва",
      method: "phone",
      contact: "8 (999) 111-22-33",
      locale: "ru",
    });
    await crm.ensureCrmSchema(); // backfill
    const [row] = await db.sql()<
      { client_id: string }[]
    >`SELECT client_id FROM leads WHERE id = ${early}`;
    expect(row.client_id).toBeTruthy();

    const tgLead = await db.insertLead({
      name: "Иван",
      city: "Дубай",
      method: "telegram",
      contact: "@ivan_test",
      locale: "ru",
      tg_user_id: 101,
      tg_username: "ivan_test",
    });
    await crm.linkNewLead(tgLead, { id: 101, username: "ivan_test", first_name: "Иван" });

    // The same person later writes from the website with the same phone.
    const site = await db.insertLead({
      name: "Ранний",
      city: "Москва",
      method: "whatsapp",
      contact: "+7 999 111 22 33",
      locale: "ru",
    });
    await crm.linkNewLead(site);
    const { rows } = await crm.listClients({});
    expect(rows).toHaveLength(2);
    const early2 = rows.find((r) => r.phones.includes("+79991112233"))!;
    expect(early2.leads_total).toBe(2);
    expect(early2.consent_at).toBeTruthy();
  });

  it("searches, filters and opens a card", async () => {
    expect((await crm.listClients({ q: "ivan" })).rows).toHaveLength(1);
    expect((await crm.listClients({ q: "1112233" })).rows).toHaveLength(1);
    expect((await crm.listClients({ q: "101" })).rows).toHaveLength(0); // ids need 4+ digits
    expect((await crm.listClients({ leads: "open" })).rows).toHaveLength(2);
    expect((await crm.listClients({ temperature: "hot" })).rows).toHaveLength(2);
    expect((await crm.listClients({ paid: "paid" })).rows).toHaveLength(0);
    const ivan = (await crm.listClients({ q: "ivan" })).rows[0];
    await crm.updateClient(ivan.id, { status: "vip", tags: ["Дубай", " Дубай "] }, "@admin");
    await crm.addNote(ivan.id, "Любит тишину", "@admin");
    const taskId = "11111111-1111-4111-8111-111111111111";
    expect(
      await crm.addTask(ivan.id, {
        id: taskId,
        text: "Позвонить",
        dueAt: new Date(Date.now() - 1000),
        author: "@admin",
        assigneeId: 1,
      }),
    ).toBe(taskId);
    expect(
      await crm.addTask(ivan.id, {
        id: taskId,
        text: "Позвонить",
        dueAt: new Date(Date.now() - 1000),
        author: "@admin",
        assigneeId: 1,
      }),
    ).toBeNull();
    await crm.setTaskDone(taskId, true, "@admin");
    await crm.setTaskDone(taskId, true, "@admin");
    expect(
      (
        await db.sql()<{ n: number }[]>`
          SELECT COUNT(*)::int AS n FROM client_events
          WHERE client_id = ${ivan.id} AND kind = 'task_done'`
      )[0].n,
    ).toBe(1);
    await crm.setTaskDone(taskId, false, "@admin");
    await crm.setTaskDone(taskId, false, "@admin");
    expect(
      (
        await db.sql()<{ n: number }[]>`
          SELECT COUNT(*)::int AS n FROM client_events
          WHERE client_id = ${ivan.id} AND kind = 'task_reopened'`
      )[0].n,
    ).toBe(1);
    await crm.setTaskDone(taskId, true, "@admin");
    /* A failed follow-up creation must roll back its partial work. */
    await expect(
      crm.addTask("00000000-0000-4000-8000-000000000000", {
        text: "Не создавать",
        dueAt: new Date(),
        author: "@admin",
        assigneeId: 1,
      }),
    ).rejects.toThrow("Клиент не найден");
    expect(
      (
        await db.sql()<{ n: number }[]>`
          SELECT COUNT(*)::int AS n FROM client_tasks WHERE text = 'Не создавать'`
      )[0].n,
    ).toBe(0);
    // The task was deliberately completed above while checking idempotency.
    // Reopen it before asserting the due-task queue, which only contains
    // unfinished tasks.
    await crm.setTaskDone(taskId, false, "@admin");
    const card = (await crm.getClientCard(ivan.id))!;
    expect(card.client.status).toBe("vip");
    expect(card.client.tags).toEqual(["Дубай"]);
    expect(card.notes[0].text).toBe("Любит тишину");
    expect(card.tasks).toHaveLength(1);
    expect(card.events.map((e) => e.kind)).toContain("inquiry");
    expect((await crm.listClients({ tasksDue: true })).rows).toHaveLength(1);
    const due = await crm.takeDueTasks();
    expect(due).toHaveLength(1);
    expect(await crm.takeDueTasks()).toHaveLength(0);
  });

  it("archives the conversation and counts unread", async () => {
    const id = await dialogs.storeIncoming(
      { id: 101, first_name: "Иван" },
      { text: "Здравствуйте", media: null, fileId: null, messageId: 5 },
    );
    await dialogs.rememberRelay(1, 77, id);
    expect((await dialogs.clientForRelay(1, 77))?.id).toBe(id);
    expect((await crm.listClients({ unread: true })).rows).toHaveLength(1);
    await dialogs.storeMessage({
      clientId: id,
      direction: "out",
      text: "Добрый день",
      author: "@admin",
    });
    expect(await dialogs.storeClientMessage(id, "Подскажите, пожалуйста")).toEqual({ ok: true });
    // A new incoming message is unread until a manager opens the thread.
    expect((await crm.listClients({ unread: true })).rows).toHaveLength(1);
    await dialogs.markRead(id);
    expect((await crm.listClients({ unread: true })).rows).toHaveLength(0);
    const card = (await crm.getClientCard(id))!;
    expect(card.messages.map((m) => m.text)).toEqual([
      "Здравствуйте",
      "Добрый день",
      "Подскажите, пожалуйста",
    ]);
  });

  it("exports and imports back without duplicates", async () => {
    const t = await crm.exportClients({});
    expect(t.rows).toHaveLength(2);
    const dry = await crm.importClients(t.header, t.rows, { dryRun: true, actor: "@admin" });
    expect(dry).toMatchObject({ created: 0, updated: 2 });
    const res = await crm.importClients(
      ["Telegram ID", "Имя", "Телефон", "Статус", "Теги", "Заметка"],
      [
        ["202", "Новая", "+971 50 123 4567", "Постоянный", "Импорт", "Из старой базы"],
        ["abc", "Сломанная", "", "", "", ""],
        ["", "", "", "Нечто", "", ""],
      ],
      { dryRun: false, actor: "@admin" },
    );
    expect(res.created).toBe(1);
    expect(res.errors).toHaveLength(2);
    const imported = (await crm.listClients({ q: "Новая" })).rows[0];
    expect(imported.status).toBe("regular");
    expect(imported.notes_count).toBe(1);
  });

  it("reads payments when the paid catalogue tables exist", async () => {
    const s = db.sql();
    await s`CREATE TABLE club_access (tg_user_id BIGINT, scope TEXT, tg_username TEXT, expires_at TIMESTAMPTZ NOT NULL, PRIMARY KEY (tg_user_id, scope))`;
    await s`CREATE TABLE club_payments (id SERIAL, tg_user_id BIGINT, plan TEXT, days INT, stars INT, status TEXT, charge_id TEXT, scope TEXT NOT NULL DEFAULT 'all', created_at TIMESTAMPTZ DEFAULT now())`;
    await s`CREATE TABLE club_manual_orders (id UUID PRIMARY KEY, tg_user_id BIGINT, plan TEXT, scope TEXT, method TEXT, amount TEXT, status TEXT, expires_at TIMESTAMPTZ, created_at TIMESTAMPTZ)`;
    await s`INSERT INTO club_payments (tg_user_id, plan, days, stars, status, charge_id) VALUES (101, 'month', 30, 1500, 'paid', 'x')`;
    await s`INSERT INTO club_access VALUES (101, 'all', 'ivan_test', now() + interval '10 days'), (101, 'moscow', 'ivan_test', now() + interval '20 days')`;
    await s`INSERT INTO club_manual_orders (id, tg_user_id, plan, scope, method, amount, status, expires_at) VALUES (gen_random_uuid(), 101, 'year', 'all', 'rub', '12 000 ₽', 'pending', now() + interval '1 day')`;
    const { rows } = await crm.listClients({ paid: "member" });
    expect(rows).toHaveLength(1);
    expect(rows[0].stars_total).toBe(1500);
    const me = await crm.getMyProfile({ id: 101 });
    expect(me.payments).toHaveLength(1);
    expect(me.memberUntil).toBeTruthy();
    expect(me.leads).toHaveLength(1);
    expect(me.manualOrders).toHaveLength(1);
    expect(me.activity.map((item) => item.kind)).toContain("manual_payment");
  });

  it("finds duplicates, merges and erases", async () => {
    const a = (await crm.listClients({ q: "1112233" })).rows[0];
    const dupLead = await db.insertLead({
      name: "Двойник",
      city: "",
      method: "email",
      contact: "x@y.ru",
      locale: "ru",
    });
    await crm.linkNewLead(dupLead);
    const b = (await crm.listClients({ q: "x@y.ru" })).rows[0];
    await crm.updateClient(b.id, { phones: ["+7 999 111 22 33"] }, "@admin");
    const card = (await crm.getClientCard(a.id))!;
    expect(card.duplicates.map((d) => d.id)).toContain(b.id);
    await crm.mergeClients(a.id, b.id, "@admin");
    const merged = (await crm.getClientCard(a.id))!;
    expect(merged.client.emails).toContain("x@y.ru");
    expect(merged.leads).toHaveLength(3);
    const removed = await crm.eraseClient(a.id);
    expect(removed).toBe(3);
    expect(await crm.getClientCard(a.id)).toBeNull();
  });
});
