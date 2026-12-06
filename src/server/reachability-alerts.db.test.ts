import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

const URL = process.env.TEST_DATABASE_URL;
describe.skipIf(!URL)("reminders and SLA use confirmed blocks for the relevant bot", () => {
  let db: typeof import("./db");
  let reach: typeof import("./bot-reachability");
  let reminders: typeof import("./reminders");
  let automation: typeof import("./crm-automation");
  const sent: string[] = [];
  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(URL!, "reachability_alerts");
    process.env.BOT_TOKEN = "123:fake";
    process.env.ADMIN_IDS = "99";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: unknown, init?: { body?: string }) => {
        const body = JSON.parse(init?.body ?? "{}");
        if (body.chat_id === 99) sent.push(body.text);
        return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), {
          status: 200,
        });
      }),
    );
    db = await import("./db");
    reach = await import("./bot-reachability");
    reminders = await import("./reminders");
    automation = await import("./crm-automation");
    await reminders.ensureReminderSchema();
    await automation.ensureCrmAutomationSchema();
  });
  afterAll(async () => {
    vi.unstubAllGlobals();
    await db.sql().end();
    await db.lockSql().end();
  });

  it("keeps reminders/escalations for legacy, missing-chat, transient and other-bot cases", async () => {
    const cases = [
      "Confirmed",
      "Legacy",
      "MissingChat",
      "Temporary",
      "OtherBot",
      "MirrorConversation",
    ];
    for (const [i, name] of cases.entries()) {
      const user = 1000 + i;
      const [c] = await db.sql()<
        { id: string }[]
      >`INSERT INTO clients (tg_user_id, display_name) VALUES (${user}, ${name}) RETURNING id`;
      await db.sql()`INSERT INTO leads (name, profile_name, city, client_id, tg_user_id, created_at)
        VALUES (${name}, ${name}, 'moscow', ${c.id}, ${user}, now() - interval '70 minutes')`;
      await db.sql()`INSERT INTO client_messages (client_id, direction, text, created_at, bot_id)
        VALUES (${c.id}, 'in', ${name}, now() - interval '70 minutes', ${name === "MirrorConversation" ? 456 : 123})`;
      if (name === "Confirmed" || name === "MirrorConversation")
        await reach.observeBotReachability(123, user, "blocked", "telegram-api");
      if (name === "Legacy")
        await db.sql()`UPDATE clients SET bot_blocked_at = now() WHERE id = ${c.id}`;
      if (name === "MissingChat")
        await reach.observeDeliveryFailure(123, user, {
          error_code: 400,
          description: "Bad Request: chat not found",
        });
      if (name === "Temporary") await reach.observeDeliveryFailure(123, user, { error_code: 503 });
      if (name === "OtherBot")
        await reach.observeBotReachability(456, user, "blocked", "telegram-api");
    }
    await reminders.runReminders();
    const nudges = sent.filter((t) => t.includes("Заявка ждёт ответа")).join("\n");
    for (const name of ["Legacy", "MissingChat", "Temporary", "OtherBot"])
      expect(nudges).toContain(name);
    expect(nudges).not.toContain("Confirmed");
    sent.length = 0;
    await automation.runPass();
    const escalations = sent.filter((t) => t.includes("Эскалация SLA")).join("\n");
    for (const name of cases.slice(1)) expect(escalations).toContain(name);
    expect(escalations).not.toContain("Confirmed");
  });

  it("suppresses a previously queued escalation if that same bot is now blocked", async () => {
    const [c] = await db.sql()<
      { id: string }[]
    >`INSERT INTO clients (tg_user_id, display_name) VALUES (2000, 'QueuedBlocked') RETURNING id`;
    await db.sql()`INSERT INTO crm_automation_jobs (kind, dedupe_key, client_id, payload)
      VALUES ('escalation', 'test:queued', ${c.id}, ${db.sql().json({ clientId: c.id, botId: 123, displayName: "QueuedBlocked", minutes: 60 })})`;
    await reach.observeBotReachability(123, 2000, "blocked", "telegram-update");
    sent.length = 0;
    await automation.runPass();
    expect(sent.join("\n")).not.toContain("QueuedBlocked");
    const [job] =
      await db.sql()`SELECT status FROM crm_automation_jobs WHERE dedupe_key = 'test:queued'`;
    expect(job.status).toBe("done");
  });
});
