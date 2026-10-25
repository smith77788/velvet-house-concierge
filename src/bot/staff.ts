import { InlineKeyboard, Keyboard, type Bot, type Context } from "grammy";
import { dbAvailable } from "@/server/db";
import { escapeHtml as esc } from "@/server/inquiry";
import { audit } from "@/server/crm";
import { isOwnerId, ownerIds } from "@/server/telegram-auth";
import {
  STAFF_RE,
  acceptInvite,
  createInvite,
  listStaff,
  removeStaff,
  revokeAllStaff,
  setStaffPerms,
  staffInviteLink,
} from "@/server/staff";
import {
  DEFAULT_STAFF_PERMS,
  STAFF_PERMS,
  STAFF_PERM_LABEL,
  isStaffPerm,
  type StaffPerm,
} from "@/lib/staff-perms";
import { MENU_BUTTON } from "./menu";
import { guestMenuReplyKeyboard } from "./guest-menu";

// Owner side: /staff lists managers, invites one by a one-time link and
// removes access. Manager side: opening the link in the bot (handled from
// /start) grants access at once.

const NO_DB = "Нужна база данных (DATABASE_URL): менеджеры хранятся в ней.";

/** The reply keyboard of an admin: one button that opens the admin menu. */
const adminKeyboard = () => new Keyboard().text(MENU_BUTTON).resized().persistent(true);

/** "• Заявки…\n• Анкеты…" or a note that nothing is switched on yet. */
export function permsList(perms: readonly StaffPerm[]): string {
  return perms.length
    ? perms.map((p) => `• ${STAFF_PERM_LABEL[p]}`).join("\n")
    : "Пока ни один раздел не включён: владелец выдаст права в /staff.";
}

/** The "/" list of a manager: the admin commands their rights let them use. */
export function managerCommands(
  perms: readonly StaffPerm[],
): { command: string; description: string }[] {
  const has = (p: StaffPerm) => perms.includes(p);
  return [
    { command: "menu", description: "Админ-меню" },
    ...(has("leads") ? [{ command: "inbox", description: "Входящие: кто ждёт ответа" }] : []),
    { command: "status", description: "Состояние бота" },
    { command: "help", description: "Справка по админке" },
    ...(has("placement")
      ? [
          { command: "members", description: "Закрытый каталог: у кого доступ" },
          { command: "listings", description: "Размещение анкет: модерация и оплаты" },
        ]
      : []),
    ...(has("stats")
      ? [{ command: "sources", description: "Откуда пришли люди и ссылки для рекламы" }]
      : []),
  ];
}

/**
 * A manager who lost access still has the «Админ-меню» button under the
 * message field; tell them once and give back the guest keyboard, so the
 * button text is never sent on to the concierge as a guest's message.
 */
async function tellAccessRemoved(ctx: Context, ids: number[]): Promise<void> {
  for (const id of ids) {
    await ctx.api
      .sendMessage(
        id,
        "Доступ менеджера отключён владельцем. Бот снова работает для вас как для гостя: меню — кнопкой внизу.",
        { reply_markup: guestMenuReplyKeyboard("ru") },
      )
      .catch(() => {});
    // Back to the guests' "/" list: the admin commands no longer apply.
    await ctx.api.deleteMyCommands({ scope: { type: "chat", chat_id: id } }).catch(() => {});
  }
}

const displayName = (u: { first_name?: string; last_name?: string; username?: string }) =>
  [u.first_name, u.last_name].filter(Boolean).join(" ") || (u.username ? `@${u.username}` : "");

export async function staffScreen(): Promise<{ text: string; kb: InlineKeyboard }> {
  const staff = await listStaff();
  const lines = [
    "<b>👥 Менеджеры</b>",
    "У каждого менеджера свои права: нажмите на имя, чтобы включить или выключить разделы. Удобнее всего — в полной админке, раздел «Команда»: там же можно добавить менеджера по Telegram ID.",
    "Только у владельца: команда, удаление анкет, выгрузка базы и резервные копии.",
    "",
    staff.length
      ? staff
          .map(
            (m) =>
              `• ${esc(m.name || "без имени")} (<code>${m.tg_user_id}</code>): ${
                m.perms.length ? m.perms.map((p) => STAFF_PERM_LABEL[p]).join(", ") : "без прав"
              }`,
          )
          .join("\n")
      : "Менеджеров пока нет.",
  ];
  const kb = new InlineKeyboard().text("➕ Пригласить менеджера", "sf:inv").row();
  for (const m of staff) {
    kb.text(`⚙️ ${m.name || m.tg_user_id}`.slice(0, 60), `sf:m:${m.tg_user_id}`).row();
  }
  if (staff.length) kb.text("🔒 Оставить доступ только владельцу", "sf:lock").row();
  kb.text("« Меню", "m:home");
  return { text: lines.join("\n"), kb };
}

/** One manager: a toggle per permission, and removal. */
async function managerScreen(id: number): Promise<{ text: string; kb: InlineKeyboard } | null> {
  const m = (await listStaff()).find((x) => x.tg_user_id === id);
  if (!m) return null;
  const kb = new InlineKeyboard();
  for (const p of STAFF_PERMS) {
    kb.text(`${m.perms.includes(p) ? "✅" : "▫️"} ${STAFF_PERM_LABEL[p]}`, `sf:t:${id}:${p}`).row();
  }
  kb.text(`✖️ Отключить менеджера`, `sf:del:${id}`).row().text("« Менеджеры", "sf:list");
  return {
    text: `<b>${esc(m.name || "Менеджер")}</b> (<code>${id}</code>)\nОтметьте, что ему можно.`,
    kb,
  };
}

/** t.me/<bot>?start=staff_<token>: returns true when the link was handled. */
export async function handleStaffStart(ctx: Context): Promise<boolean> {
  const m = STAFF_RE.exec(String(ctx.match ?? ""));
  if (!m || !ctx.from) return false;
  if (!dbAvailable()) {
    await ctx.reply(NO_DB);
    return true;
  }
  const res = await acceptInvite(m[1], { id: ctx.from.id, name: displayName(ctx.from) });
  if (!res.ok) {
    if (res.reason === "invalid") {
      await ctx.reply(
        "Ссылка-приглашение недействительна: её уже использовали или прошли сутки. Попросите владельца прислать новую.",
      );
    } else {
      await ctx.reply(
        res.reason === "owner"
          ? "Вы владелец: у вас и так полный доступ."
          : "Вы уже менеджер. Управление — кнопкой «Админ-меню» внизу.",
        { reply_markup: adminKeyboard() },
      );
    }
    return true;
  }
  const me = (await listStaff()).find((x) => x.tg_user_id === ctx.from!.id);
  const perms = me?.perms ?? [];
  await ctx.reply(
    [
      "✅ Вы подключены как менеджер. Управление — кнопкой «Админ-меню» внизу.",
      "",
      "<b>Вам доступно:</b>",
      permsList(perms),
      ...(perms.includes("leads") ? ["", "Новые заявки будут приходить сюда."] : []),
    ].join("\n"),
    { parse_mode: "HTML", reply_markup: adminKeyboard() },
  );
  await ctx.api
    .setMyCommands(managerCommands(perms), { scope: { type: "chat", chat_id: ctx.from.id } })
    .catch((e) => console.warn("[staff] manager commands failed:", (e as Error).message));
  await audit(ctx.from, "Менеджер подключён", `${displayName(ctx.from)} (${ctx.from.id})`);
  const note = `👥 Новый менеджер: <b>${esc(displayName(ctx.from) || String(ctx.from.id))}</b>${
    ctx.from.username ? ` @${esc(ctx.from.username)}` : ""
  }\n\n<b>Права:</b>\n${permsList(perms)}`;
  const manage = new InlineKeyboard().text("⚙️ Права и отключение", `sf:m:${ctx.from.id}`);
  for (const owner of ownerIds()) {
    await ctx.api
      .sendMessage(owner, note, { parse_mode: "HTML", reply_markup: manage })
      .catch(() => {});
  }
  return true;
}

export function registerStaff(bot: Bot) {
  const ownerOnly = async (ctx: Context) => {
    if (isOwnerId(ctx.from?.id)) return true;
    if (ctx.callbackQuery) await ctx.answerCallbackQuery({ text: "Это может только владелец." });
    return false;
  };

  bot.command("staff", async (ctx, next) => {
    if (!isOwnerId(ctx.from?.id)) return next();
    if (!dbAvailable()) return void (await ctx.reply(NO_DB));
    const s = await staffScreen();
    await ctx.reply(s.text, { parse_mode: "HTML", reply_markup: s.kb });
  });

  bot.callbackQuery("sf:list", async (ctx) => {
    if (!(await ownerOnly(ctx))) return;
    await ctx.answerCallbackQuery();
    const s = await staffScreen();
    await ctx.editMessageText(s.text, { parse_mode: "HTML", reply_markup: s.kb }).catch(() => {});
  });

  bot.callbackQuery("sf:inv", async (ctx) => {
    if (!(await ownerOnly(ctx))) return;
    const token = await createInvite(ctx.from.id);
    const link = staffInviteLink(ctx.me.username, token);
    await ctx.answerCallbackQuery();
    await audit(ctx.from, "Приглашение менеджера создано");
    await ctx.reply(
      [
        "Отправьте эту ссылку менеджеру. Она одноразовая и действует сутки:",
        link,
        "",
        "Менеджер откроет её в Telegram и сразу получит доступ к разделам:",
        permsList(DEFAULT_STAFF_PERMS),
        "",
        "Поменять права можно после подключения: /staff → имя менеджера.",
      ].join("\n"),
      {
        link_preview_options: { is_disabled: true },
        reply_markup: new InlineKeyboard().url(
          "↗ Переслать",
          `https://t.me/share/url?url=${encodeURIComponent(link)}`,
        ),
      },
    );
  });

  bot.callbackQuery("sf:lock", async (ctx) => {
    if (!(await ownerOnly(ctx))) return;
    await ctx.answerCallbackQuery();
    await ctx
      .editMessageText(
        "Отключить всех менеджеров и отозвать все ссылки-приглашения? Доступ останется только у владельцев из ADMIN_IDS.",
        {
          reply_markup: new InlineKeyboard()
            .text("🔒 Да, только владелец", "sf:lock:yes")
            .row()
            .text("« Отмена", "sf:list"),
        },
      )
      .catch(() => {});
  });

  bot.callbackQuery("sf:lock:yes", async (ctx) => {
    if (!(await ownerOnly(ctx))) return;
    const before = (await listStaff()).map((m) => m.tg_user_id);
    const res = await revokeAllStaff();
    await ctx.answerCallbackQuery({ text: "Доступ только у владельца" });
    await tellAccessRemoved(ctx, before);
    await audit(
      ctx.from,
      "Доступ оставлен только владельцу",
      `менеджеров отключено: ${res.removed}, приглашений отозвано: ${res.invites}`,
    );
    const s = await staffScreen();
    await ctx.editMessageText(s.text, { parse_mode: "HTML", reply_markup: s.kb }).catch(() => {});
  });

  bot.callbackQuery(/^sf:m:(\d+)$/, async (ctx) => {
    if (!(await ownerOnly(ctx))) return;
    const screen = await managerScreen(Number(ctx.match[1]));
    await ctx.answerCallbackQuery(screen ? {} : { text: "Менеджер уже отключён" });
    const s = screen ?? (await staffScreen());
    await ctx.editMessageText(s.text, { parse_mode: "HTML", reply_markup: s.kb }).catch(() => {});
  });

  bot.callbackQuery(/^sf:t:(\d+):(\w+)$/, async (ctx) => {
    if (!(await ownerOnly(ctx))) return;
    const id = Number(ctx.match[1]);
    const perm = ctx.match[2];
    const m = (await listStaff()).find((x) => x.tg_user_id === id);
    if (!m || !isStaffPerm(perm)) return void (await ctx.answerCallbackQuery());
    const on = !m.perms.includes(perm);
    const next = on ? [...m.perms, perm] : m.perms.filter((p) => p !== perm);
    await setStaffPerms(id, next);
    await ctx.api
      .setMyCommands(managerCommands(next), { scope: { type: "chat", chat_id: id } })
      .catch(() => {});
    await ctx.answerCallbackQuery({ text: on ? "Включено" : "Выключено" });
    await audit(
      ctx.from,
      "Права менеджера изменены",
      `${id}: ${on ? "+" : "−"}${STAFF_PERM_LABEL[perm]}`,
    );
    const s = await managerScreen(id);
    if (s)
      await ctx.editMessageText(s.text, { parse_mode: "HTML", reply_markup: s.kb }).catch(() => {});
  });

  bot.callbackQuery(/^sf:del:(\d+)$/, async (ctx) => {
    if (!(await ownerOnly(ctx))) return;
    const id = Number(ctx.match[1]);
    const ok = await removeStaff(id);
    await ctx.answerCallbackQuery({ text: ok ? "Доступ отключён" : "Уже отключён" });
    if (ok) {
      await audit(ctx.from, "Менеджер отключён", String(id));
      await tellAccessRemoved(ctx, [id]);
    }
    const s = await staffScreen();
    await ctx.editMessageText(s.text, { parse_mode: "HTML", reply_markup: s.kb }).catch(() => {});
  });
}
