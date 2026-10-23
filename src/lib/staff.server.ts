import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { ownerIds, requireOwner } from "@/server/telegram-auth";
import { dbAvailable } from "@/server/db";
import { audit } from "@/server/crm";
import {
  addStaff,
  createInvite,
  listStaff,
  pendingInvites,
  removeStaff,
  revokeAllStaff,
  setStaffPerms,
  staffInviteLink,
  type StaffMember,
} from "@/server/staff";
import { getBotStatus } from "@/bot/status";
import { STAFF_PERMS, STAFF_PERM_LABEL } from "./staff-perms";
import { adminAuthInput } from "./admin-auth.schemas";

// The owner's team screen in the web admin: list managers, add one by
// Telegram id or by invitation link, change their permissions, remove them.
// Owners only (ADMIN_IDS).

const TG_ID = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const PERMS = z.array(z.enum(STAFF_PERMS)).max(STAFF_PERMS.length);

function requireDb() {
  if (!dbAvailable()) throw new Error("NO_DB");
}

export type { StaffMember };

export const adminListStaff = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminAuthInput.parse(d))
  .handler(async ({ data }): Promise<StaffMember[]> => {
    requireOwner(data.initData);
    if (!dbAvailable()) return [];
    return await listStaff();
  });

export const adminAddStaff = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    adminAuthInput
      .extend({ id: TG_ID, name: z.string().trim().max(120).default(""), perms: PERMS })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const owner = requireOwner(data.initData);
    requireDb();
    const res = await addStaff(owner.id, { id: data.id, name: data.name, perms: data.perms });
    if (res !== "owner")
      await audit(
        owner,
        res === "added" ? "Менеджер добавлен" : "Права менеджера изменены",
        `${data.name || data.id} (${data.id}): ${data.perms.map((p) => STAFF_PERM_LABEL[p]).join(", ") || "без прав"}`,
      );
    return { ok: true as const, result: res };
  });

export const adminSetStaffPerms = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminAuthInput.extend({ id: TG_ID, perms: PERMS }).parse(d))
  .handler(async ({ data }) => {
    const owner = requireOwner(data.initData);
    requireDb();
    const ok = await setStaffPerms(data.id, data.perms);
    if (ok)
      await audit(
        owner,
        "Права менеджера изменены",
        `${data.id}: ${data.perms.map((p) => STAFF_PERM_LABEL[p]).join(", ") || "без прав"}`,
      );
    return { ok };
  });

export const adminRemoveStaff = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminAuthInput.extend({ id: TG_ID }).parse(d))
  .handler(async ({ data }) => {
    const owner = requireOwner(data.initData);
    requireDb();
    const ok = await removeStaff(data.id);
    if (ok) await audit(owner, "Менеджер отключён", String(data.id));
    return { ok };
  });

/** A one-time link (valid for a day) that makes whoever opens it a manager with these perms. */
export const adminInviteStaff = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminAuthInput.extend({ perms: PERMS }).parse(d))
  .handler(async ({ data }): Promise<{ ok: true; link: string } | { ok: false }> => {
    const owner = requireOwner(data.initData);
    requireDb();
    const bot = getBotStatus().username;
    if (!bot) return { ok: false };
    const token = await createInvite(owner.id, data.perms);
    await audit(owner, "Приглашение менеджера создано");
    return { ok: true, link: staffInviteLink(bot, token) };
  });

export type AccessSummary = {
  /** Telegram ids in ADMIN_IDS: full access, changed only in Railway. */
  owners: number[];
  /** The caller's own id, to tell "you" apart from other owners. */
  me: number;
  managers: number;
  pendingInvites: number;
};

/** Who can open the admin right now. */
export const adminAccessSummary = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminAuthInput.parse(d))
  .handler(async ({ data }): Promise<AccessSummary> => {
    const owner = requireOwner(data.initData);
    const db = dbAvailable();
    return {
      owners: ownerIds(),
      me: owner.id,
      managers: db ? (await listStaff()).length : 0,
      pendingInvites: db ? await pendingInvites() : 0,
    };
  });

/** Leave the admin to the owners alone: remove every manager and void open invitations. */
export const adminRevokeAllStaff = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminAuthInput.parse(d))
  .handler(async ({ data }) => {
    const owner = requireOwner(data.initData);
    requireDb();
    const res = await revokeAllStaff();
    await audit(
      owner,
      "Доступ оставлен только владельцу",
      `менеджеров отключено: ${res.removed}, приглашений отозвано: ${res.invites}`,
    );
    return { ok: true as const, ...res };
  });
