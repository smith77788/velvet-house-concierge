import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("operator CRM list and export use the configured bot evidence", () => {
  let db: typeof import("./db");
  let crm: typeof import("./crm");

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(url!, "crm_list_reach");
    vi.stubEnv("BOT_TOKEN", "123:fixture");
    db = await import("./db");
    crm = await import("./crm");
    const reach = await import("./bot-reachability");
    await reach.ensureBotReachability();
  });

  afterAll(async () => {
    await db.sql().end();
    await db.lockSql().end();
    vi.unstubAllEnvs();
  });

  it("keeps labels, filters and export aligned without changing legacy consumers", async () => {
    const s = db.sql();
    const ids = new Map<string, string>();
    const fixture = [
      ["mirror-only", 97001, 124, "blocked", "new", true, 41, "unknown"],
      ["deactivated", 97002, 123, "deactivated", "new", false, 41, "deactivated"],
      ["not-linked", null, null, null, "new", false, 41, "no_link"],
      ["agency-ban", 97004, 123, "active", "blocked", false, 41, "agency_banned"],
      ["verified-block", 97005, 123, "blocked", "new", false, 41, "blocked"],
      ["verified-active", 97006, 123, "active", "new", true, 41, "active"],
      ["not-found", 97007, 123, "chat_not_found", "new", false, 41, "chat_not_found"],
      ["other-manager", 97008, 123, "blocked", "new", false, 42, "blocked"],
    ] as const;
    for (const [name, user, bot, observed, status, legacyBlock, manager, expected] of fixture) {
      const [{ id }] = await s<{ id: string }[]>`INSERT INTO clients
        (tg_user_id, display_name, status, bot_started_at, bot_blocked_at, manager_id, tags)
        VALUES (${user}, ${name}, ${status}, now(), CASE WHEN ${legacyBlock} THEN now() END,
                ${manager}, ARRAY['synthetic-list-reach']) RETURNING id::text`;
      ids.set(name, id);
      if (bot != null && user != null && observed != null)
        await s`INSERT INTO bot_chat_reachability(bot_id,tg_user_id,state,observed_at,blocked_at,source)
                VALUES(${bot},${user},${observed},now(),
                       CASE WHEN ${observed} = 'blocked' THEN '2026-01-02 03:04+00'::timestamptz END,'fixture')`;
      expect((await crm.getClientCard(id, { primaryBotStatus: true }))?.botReachability).toBe(
        expected,
      );
    }
    const scope = { tag: "synthetic-list-reach", managerId: 41 };
    const opt = { primaryBotStatus: true } as const;
    const modern = await crm.listClients(scope, opt);
    expect(modern.total).toBe(7);
    const evidence = Object.fromEntries(
      modern.rows.map((row) => [row.display_name, row.botReachability]),
    );
    expect(evidence).toEqual(
      Object.fromEntries(fixture.filter((row) => row[6] === 41).map((row) => [row[0], row[7]])),
    );
    const counts = await crm.countClientAccess({ ...scope, limit: 1, offset: 25 });
    expect(counts).toEqual({
      total: modern.total,
      byAccess: {
        active: 1,
        banned: 1,
        bot_blocked: 1,
        never: 1,
        unconfirmed: 1,
        deactivated: 1,
        chat_not_found: 1,
      },
    });
    for (const [access, count] of Object.entries(counts.byAccess)) {
      expect(
        (await crm.exportClients({ ...scope, access: access as keyof typeof counts.byAccess }, opt))
          .rows,
      ).toHaveLength(count);
    }
    const one = await crm.countClientAccess({ ...scope, q: "verified-block", bot: "blocked" });
    expect(one.total).toBe(1);
    expect(one.byAccess.bot_blocked).toBe(1);
    expect(Object.values(one.byAccess).filter((x) => x !== 0)).toEqual([1]);
    expect((await crm.countClientAccess({ ...scope, q: "other-manager" })).total).toBe(0);
    const legacy = await crm.listClients({ ...scope, access: "bot_blocked" });
    expect(legacy.rows.map((row) => row.display_name).sort()).toEqual([
      "mirror-only",
      "verified-active",
    ]);
    const known = { ...scope, access: "bot_blocked" } as const;
    const escaped = await crm.listClients(known, opt);
    expect(escaped.rows.map((row) => row.display_name)).toEqual(["verified-block"]);
    expect((await crm.clientsMatching(known, opt)).map((row) => row.id)).toEqual([
      ids.get("verified-block"),
    ]);
    const exported = await crm.exportClients(known, opt);
    expect(exported.rows.map((row) => row[0])).toEqual([ids.get("verified-block")]);
    expect(exported.rows[0]).toContain("Заблокировал бота");
    const checkedBlockColumn = exported.header.indexOf("Блокировка основного бота");
    expect(checkedBlockColumn).toBeGreaterThan(-1);
    expect(exported.rows[0][checkedBlockColumn]).toBe("2026-01-02 03:04");
    const activeExport = await crm.exportClients({ ...scope, access: "active" }, opt);
    expect(activeExport.rows.map((row) => row[0])).toEqual([ids.get("verified-active")]);
    expect(activeExport.rows[0][checkedBlockColumn]).toBe("");
    const legacyExport = await crm.exportClients({ ...scope, access: "bot_blocked" });
    expect(legacyExport.header).toContain("Остановил бота");
    expect(legacyExport.rows[0][legacyExport.header.indexOf("Остановил бота")]).not.toBe("");
    const unknownExport = await crm.exportClients({ ...scope, access: "unconfirmed" }, opt);
    expect(unknownExport.rows.map((row) => row[0])).toEqual([ids.get("mirror-only")]);
    expect(unknownExport.rows[0]).toContain("Связь не подтверждена");
    expect(unknownExport.rows[0][checkedBlockColumn]).toBe("");
    expect(
      (await crm.listClients({ ...scope, access: "deactivated" }, opt)).rows.map((row) => row.id),
    ).toEqual([ids.get("deactivated")]);
    expect(
      (await crm.listClients({ ...scope, access: "unconfirmed" }, opt)).rows.map((row) => row.id),
    ).toEqual([ids.get("mirror-only")]);
    // Update both statuses in the same commit. Each grouped answer must see
    // one complete snapshot, never one old and one new group.
    await Promise.all([
      (async () => {
        for (let i = 0; i < 12; i++) {
          await s`UPDATE bot_chat_reachability
            SET state = CASE WHEN (tg_user_id = 97005) = ${i % 2 === 0}
              THEN 'active' ELSE 'blocked' END
            WHERE bot_id = 123 AND tg_user_id IN (97005, 97006)`;
        }
      })(),
      (async () => {
        for (let i = 0; i < 12; i++) {
          const counts = await crm.countClientAccess(scope);
          expect(counts.total).toBe(7);
          expect(counts.byAccess.active).toBe(1);
          expect(counts.byAccess.bot_blocked).toBe(1);
        }
      })(),
    ]);
    // The optional evidence lookup can disappear after cached initialization;
    // never fall back to the legacy mark in that case.
    await s`ALTER TABLE bot_chat_reachability RENAME TO fixture_reachability_missing`;
    try {
      const unavailable = await crm.listClients(scope, opt);
      expect(unavailable.total).toBe(7);
      expect(
        unavailable.rows.find((row) => row.id === ids.get("agency-ban"))?.botReachability,
      ).toBe("agency_banned");
      expect(
        unavailable.rows.find((row) => row.id === ids.get("not-linked"))?.botReachability,
      ).toBe("no_link");
      expect(
        unavailable.rows.find((row) => row.id === ids.get("verified-block"))?.botReachability,
      ).toBe("unknown");
      expect((await crm.listClients(known, opt)).total).toBe(0);
      expect((await crm.listClients({ ...scope, access: "unconfirmed" }, opt)).total).toBe(5);
      expect((await crm.listClients(known)).total).toBe(2);
      const fallbackCounts = await crm.countClientAccess(scope);
      expect(fallbackCounts.total).toBe(7);
      expect(fallbackCounts.byAccess).toMatchObject({
        unconfirmed: 5,
        banned: 1,
        never: 1,
        bot_blocked: 0,
      });
    } finally {
      await s`ALTER TABLE fixture_reachability_missing RENAME TO bot_chat_reachability`;
    }
  });
});
