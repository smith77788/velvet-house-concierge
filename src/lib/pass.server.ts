import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { isOwnerId, requireOwner, requirePerm } from "@/server/telegram-auth";
import { actorName } from "@/server/crm";

// Admin API of «Пропуск по списку». Results: anyone with the leads permission.
// Lists, resources and the showcase: the owner only (the owner vouches for
// the consent of everyone on a list).

const init = z.string().max(8192).default("");
const id = z.string().regex(/^\d{1,18}$/);

async function botApi() {
  const token = process.env.BOT_TOKEN?.trim();
  if (!token) throw new Error("Бот не запущен: проверьте BOT_TOKEN и /status");
  const { Api } = await import("grammy");
  return new Api(token);
}

/** PassError texts are written for the owner; anything else stays generic. */
async function friendly<T>(fn: () => Promise<T>): Promise<T> {
  const { PassError } = await import("@/server/pass");
  try {
    return await fn();
  } catch (e) {
    if (e instanceof PassError) throw new Error(e.message);
    const msg = String((e as Error)?.message ?? "");
    if (/Telegram ID|согласие/.test(msg)) throw e;
    console.error("[pass]", e);
    throw new Error("Telegram не принял действие. Проверьте права бота и попробуйте снова");
  }
}

export const passOverview = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ initData: init }).parse(d))
  .handler(async ({ data }) => {
    const user = requirePerm(data.initData, "leads");
    const { passReport, DEFAULT_BASIS } = await import("@/server/pass");
    const { getBotStatus } = await import("@/bot/status");
    return {
      owner: isOwnerId(user.id),
      bot: getBotStatus().username ?? null,
      defaultBasis: DEFAULT_BASIS,
      report: await passReport(),
    };
  });

export const passAddList = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        initData: init,
        title: z.string().max(120).default(""),
        basis: z.string().min(10).max(500),
        text: z.string().min(1).max(2_000_000),
        consent: z.literal(true),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const user = requireOwner(data.initData);
    const { addList } = await import("@/server/pass");
    const { audit } = await import("@/server/crm");
    const r = await friendly(() =>
      addList({ title: data.title, basis: data.basis, text: data.text, actor: actorName(user) }),
    );
    await audit(user, "pass_list", `«${data.title || "Участники чата"}»: ${r.added}`);
    return r;
  });

export const passDeleteList = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ initData: init, id }).parse(d))
  .handler(async ({ data }) => {
    const user = requireOwner(data.initData);
    const { deleteList } = await import("@/server/pass");
    const { audit } = await import("@/server/crm");
    const ok = await deleteList(data.id);
    await audit(user, "pass_list_delete", `список ${data.id}`);
    return { ok };
  });

export const passAddResource = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        initData: init,
        ref: z.string().min(2).max(200),
        // Premiere: open when this many from the list are waiting, and/or at a time.
        quorum: z.number().int().min(2).max(100_000).nullable().default(null),
        opensAt: z.string().max(40).nullable().default(null),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const user = requireOwner(data.initData);
    const api = await botApi();
    const { addResource, refreshShowcases } = await import("@/server/pass");
    const r = await friendly(() =>
      addResource(api, data.ref, actorName(user), {
        quorum: data.quorum,
        opensAt: data.opensAt,
      }),
    );
    await refreshShowcases(api);
    return r;
  });

/** Open a premiere now, whatever the count. */
export const passOpenPremiere = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ initData: init, id }).parse(d))
  .handler(async ({ data }) => {
    const user = requireOwner(data.initData);
    const { openPremiere } = await import("@/server/pass");
    const { audit } = await import("@/server/crm");
    const api = await botApi();
    // Letting hundreds in at Telegram's pace takes minutes: it runs on, and
    // the managers get the total when it is done.
    void openPremiere(api, data.id).catch((e) => console.error("[pass] premiere failed:", e));
    await audit(user, "pass_premiere_open", `ресурс ${data.id}`);
    return { started: true };
  });

export const passToggleResource = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ initData: init, id, active: z.boolean() }).parse(d))
  .handler(async ({ data }) => {
    requireOwner(data.initData);
    const { setResourceActive, refreshShowcases } = await import("@/server/pass");
    const ok = await setResourceActive(data.id, data.active);
    await refreshShowcases(await botApi()).catch(() => {});
    return { ok };
  });

export const passShowcase = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z.object({ initData: init, chat: z.string().min(2).max(200) }).parse(d),
  )
  .handler(async ({ data }) => {
    requireOwner(data.initData);
    const api = await botApi();
    const { publishShowcase } = await import("@/server/pass");
    return friendly(() => publishShowcase(api, data.chat));
  });

// ---------- bringing back those who left ----------

export const passReturnOverview = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ initData: init }).parse(d))
  .handler(async ({ data }) => {
    const user = requirePerm(data.initData, "leads");
    const m = await import("@/server/pass-return");
    const api = process.env.BOT_TOKEN?.trim() ? await botApi() : null;
    const [report, manual] = await Promise.all([
      m.returnReport(),
      m.manualReturns(api, { key: String(user.id), firstName: user.first_name ?? "" }),
    ]);
    return { owner: isOwnerId(user.id), botDaily: m.RETURN_BOT_DAILY, report, manual };
  });

export const passFindGone = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ initData: init }).parse(d))
  .handler(async ({ data }) => {
    const user = requireOwner(data.initData);
    const { startScan } = await import("@/server/pass-return");
    const { audit } = await import("@/server/crm");
    const started = await friendly(async () => startScan(await botApi()));
    await audit(user, "pass_find_gone", started ? "запущено" : "уже идёт");
    return { started };
  });

export const passSendReturns = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ initData: init }).parse(d))
  .handler(async ({ data }) => {
    const user = requireOwner(data.initData);
    const { sendReturns } = await import("@/server/pass-return");
    const { audit } = await import("@/server/crm");
    const r = await friendly(async () => sendReturns(await botApi(), actorName(user)));
    await audit(user, "pass_returns", `отправлено ${r.sent}, не доставлено ${r.failed}`);
    return r;
  });

export const passMarkReturn = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z.object({ initData: init, id, mark: z.enum(["sent", "skip", "declined"]) }).parse(d),
  )
  .handler(async ({ data }) => {
    requirePerm(data.initData, "leads");
    const { markManual } = await import("@/server/pass-return");
    return { ok: await markManual(data.id, data.mark) };
  });
