import { beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)("reception draft authority receipts", () => {
  let db: typeof import("../db");
  let crm: typeof import("../crm");
  let dialogs: typeof import("../dialogs");
  let mod: typeof import("./reception");
  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(url!, "reception_authority");
    db = await import("../db");
    crm = await import("../crm");
    dialogs = await import("../dialogs");
    mod = await import("./reception");
    await crm.ensureCrmSchema();
  });
  async function fixture(tg: number) {
    const clientId = await crm.upsertTelegramClient({ id: tg, first_name: "Synthetic" }, "test");
    const state = { ...(await mod.loadState(clientId)), pendingReply: "Уточним дату" };
    await mod.saveState(state);
    return await mod.loadState(clientId);
  }
  const key = (st: Awaited<ReturnType<typeof fixture>>) =>
    mod.receptionDraftKey(st.clientId, st.revision!, st.pendingReply);

  it("retired card cannot send a newer draft; exact current draft can be used once", async () => {
    const old = await fixture(970001);
    await mod.saveState({ ...old, pendingReply: "Другой вопрос" });
    const current = await mod.loadState(old.clientId);
    expect(await mod.claimReceptionDraft(old, key(old))).toBe(false);
    expect(await mod.claimReceptionDraft(current, key(old))).toBe(false);
    expect((await mod.loadState(old.clientId)).pendingReply).toBe("Другой вопрос");
    const results = await Promise.all([
      mod.claimReceptionDraft(current, key(current)),
      mod.claimReceptionDraft(current, key(current)),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect((await mod.loadState(old.clientId)).pendingReply).toBe("");
  });
  it("a delivered manual objection after the draft invalidates the matching approval", async () => {
    const st = await fixture(970002);
    await dialogs.storeMessage({
      clientId: st.clientId,
      direction: "out",
      author: "operator",
      text: "Нет, дата не подходит",
      delivered: true,
    });
    expect(await mod.claimReceptionDraft(st, key(st))).toBe(false);
    expect((await mod.loadState(st.clientId)).pendingReply).toBe(st.pendingReply);
    expect(await mod.claimNudge(st.clientId)).toBe(false);
  });
  it("failed or automated outgoing messages are not mistaken for human authority", async () => {
    const st = await fixture(970003);
    await dialogs.storeMessage({
      clientId: st.clientId,
      direction: "out",
      author: "operator",
      text: "not delivered",
      delivered: false,
    });
    await dialogs.storeMessage({
      clientId: st.clientId,
      direction: "out",
      author: "бот",
      text: "automation",
      delivered: true,
    });
    expect(await mod.claimReceptionDraft(st, key(st))).toBe(true);
  });
});
