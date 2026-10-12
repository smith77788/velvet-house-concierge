import { beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// Real Postgres only when TEST_DATABASE_URL is set (own empty database).
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("managers on Postgres", () => {
  let db: typeof import("./db");
  let staff: typeof import("./staff");
  let auth: typeof import("./telegram-auth");

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(url!, "staff");
    process.env.ADMIN_IDS = "100";
    db = await import("./db");
    staff = await import("./staff");
    auth = await import("./telegram-auth");
  });

  it("lets only an owner invite, once per link, and removes access", async () => {
    await expect(staff.createInvite(200)).rejects.toThrow("FORBIDDEN");
    const token = await staff.createInvite(100);
    expect(staff.STAFF_RE.test(`staff_${token}`)).toBe(true);

    expect(await staff.acceptInvite(token, { id: 100, name: "Владелец" })).toEqual({
      ok: false,
      reason: "owner",
    });
    expect(await staff.acceptInvite(token, { id: 300, name: "Анна" })).toEqual({
      ok: true,
      invitedBy: 100,
    });
    // The same link cannot add anyone else.
    expect(await staff.acceptInvite(token, { id: 400, name: "Чужой" })).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(await staff.acceptInvite(token, { id: 300, name: "Анна" })).toEqual({
      ok: false,
      reason: "already",
    });

    // A manager is an admin (gets leads, the menu) but not an owner.
    expect(auth.adminIds().sort()).toEqual([100, 300]);
    expect(auth.isOwnerId(300)).toBe(false);
    expect(auth.isAdminUser({ id: 300 })).toBe(true);
    expect((await staff.listStaff()).map((m) => m.name)).toEqual(["Анна"]);

    expect(await staff.removeStaff(300)).toBe(true);
    expect(auth.adminIds()).toEqual([100]);
    expect(auth.isAdminUser({ id: 300 })).toBe(false);
  });

  it("rejects an expired invitation", async () => {
    const token = await staff.createInvite(100);
    await db.sql()`UPDATE staff_invites SET expires_at = now() - interval '1 minute' WHERE token = ${token}`;
    expect(await staff.acceptInvite(token, { id: 500, name: "Поздно" })).toEqual({
      ok: false,
      reason: "invalid",
    });
  });
});
