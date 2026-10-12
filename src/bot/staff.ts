import { InlineKeyboard, type Bot, type Context } from "grammy";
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
  staffInviteLink,
} from "@/server/staff";

// Owner side: /staff lists managers, invites one by a one-time link and
// removes access. Manager side: opening the link in the bot (handled from
// /start) grants access at once.

const NO_DB = "Нужна база данных (DATABASE_URL): менеджеры хранятся в ней.";

const displayName = (u: { first_name?: string; last_name?: string; username?: string }) =>
  [u.first_name, u.last_name].filter(Boolean).join(" ") || (u.username ? `@${u.username}` : "");

export async function staffScreen(): Promise<{ text: string; kb: InlineKeyboard }> {
  const staff = await listStaff();
  const lines = [
    "<b>👥 Менеджеры</b>",
    "Менеджер получает новые заявки, отвечает клиентам, ведёт анкеты, клиентов и отзывы.",
    "Только у владельца: настройки и цены, тексты сайта, возвраты, удаление анкет, выгрузка базы, резервные копии и журнал действий.",
    "",
    staff.length
      ? staff
          .map((m) => `• ${esc(m.name || "без имени")} (<code>${m.tg_user_id}</code>)`)
          .join("\n")
      : "Менеджеров пока нет.",
  ];
  const kb = new InlineKeyboard().text("➕ Пригласить менеджера", "sf:inv").row();
  for (const m of staff) {
    kb.text(`✖️ Отключить ${m.name || m.tg_user_id}`.slice(0, 60), `sf:del:${m.tg_user_id}`).row();
  }
  kb.text("« Меню", "m:home");
  return { text: lines.join("\n"), kb };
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
    await ctx.reply(
      res.reason === "owner"
        ? "Вы владелец: у вас и так полный доступ."
        : res.reason === "already"
          ? "Вы уже менеджер."
          : "Ссылка-приглашение недействительна: её уже использовали или прошли сутки. Попросите владельца прислать новую.",
    );
    return true;
  }
  await ctx.reply(
    "✅ Вы подключены как менеджер. Новые заявки будут приходить сюда, управление — кнопкой меню внизу.",
  );
  await audit(ctx.from, "Менеджер подключён", `${displayName(ctx.from)} (${ctx.from.id})`);
  const note = `👥 Новый менеджер: <b>${esc(displayName(ctx.from) || String(ctx.from.id))}</b>${
    ctx.from.username ? ` @${esc(ctx.from.username)}` : ""
  }\nОтключить: /staff`;
  for (const owner of ownerIds()) {
    await ctx.api.sendMessage(owner, note, { parse_mode: "HTML" }).catch(() => {});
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
        "Менеджер откроет её в Telegram и сразу получит доступ.",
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

  bot.callbackQuery(/^sf:del:(\d+)$/, async (ctx) => {
    if (!(await ownerOnly(ctx))) return;
    const id = Number(ctx.match[1]);
    const ok = await removeStaff(id);
    await ctx.answerCallbackQuery({ text: ok ? "Доступ отключён" : "Уже отключён" });
    if (ok) await audit(ctx.from, "Менеджер отключён", String(id));
    const s = await staffScreen();
    await ctx.editMessageText(s.text, { parse_mode: "HTML", reply_markup: s.kb }).catch(() => {});
  });
}
