import { InlineKeyboard, type Bot, type Context } from "grammy";
import { dbAvailable, setSettingWithAudit } from "@/server/db";
import { hasPerm } from "@/server/telegram-auth";
import { aiDayStats } from "@/server/ai-staff/journal";
import { providerStatus } from "@/server/ai-staff/providers";
import {
  ADDRESS_LABEL,
  ADDRESSES,
  hasPayment,
  AI_STAFF_KEYS,
  nextIn,
  PROVIDER_CHOICES,
  PROVIDER_LABEL,
  readAiStaffSettings,
  ROLE_AVAILABLE_MODES,
  ROLE_LABEL,
  ROLE_MODE_LABEL,
  roleKey,
  ROLES,
  TONE_LABEL,
  TONES,
  type Role,
} from "@/server/ai-staff/settings";
import { keepMessage } from "./screen";
import { recordBotError } from "./status";

// «⚙️ Настройки → 🤖 ИИ-сотрудник»: the owner's light controls for the AI
// employee, one tap each — on/off, which model answers, the mode of every role,
// tone and emoji; name, rules, limit and model names are typed through the
// ordinary settings screen (group «a» in menu.ts). Every change is audited.
//
// Callback data: "as:menu" · "as:on" · "as:prov" · "as:tone" · "as:emoji" ·
// "as:addr" · "as:role:<role>".

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function minutes(ms: number): string {
  const m = Math.ceil(ms / 60_000);
  return m >= 60 ? `${Math.ceil(m / 60)} ч` : `${m} мин`;
}

export async function aiStaffScreen(): Promise<{ text: string; kb: InlineKeyboard }> {
  const [s, providers, stats] = await Promise.all([
    readAiStaffSettings(),
    providerStatus(),
    aiDayStats(),
  ]);
  const lines = [
    "<b>🤖 ИИ-сотрудник</b>",
    s.enabled ? "Статус: <b>включён</b>" : "Статус: <b>выключен</b> — ИИ ничего не делает",
    `Мозг: <b>${PROVIDER_LABEL[s.provider]}</b>`,
    "",
    "<b>Модели</b>",
    ...providers.map((p) => {
      const state = !p.ready
        ? "нет ключа"
        : p.pausedMs
          ? `пауза ${minutes(p.pausedMs)} (лимит бесплатного тарифа)`
          : "готова";
      const mark = !p.ready ? "▫️" : p.pausedMs ? "⏸" : "✅";
      return `${mark} ${esc(p.label)}${p.paid ? " (платно)" : ""} — ${state}`;
    }),
    "",
    `<b>Сегодня</b>: запросов ${stats.total}${s.dailyCalls ? ` из ${s.dailyCalls}` : ""}` +
      (stats.failed ? `, неудачных ${stats.failed}` : ""),
    "",
    "<b>Роли</b>",
    ...ROLES.map((r) => {
      const soon = ROLE_AVAILABLE_MODES[r].length < 2 ? " · <i>скоро</i>" : "";
      return `${ROLE_LABEL[r]}: ${ROLE_MODE_LABEL[s.modes[r]]}${soon}`;
    }),
    "",
    `Имя: <b>${esc(s.name)}</b> · тон: ${TONE_LABEL[s.tone]} · ${ADDRESS_LABEL[s.address]} · эмодзи: ${s.emoji ? "да" : "нет"}`,
    s.rules
      ? `Правила: <i>${esc(s.rules.length > 200 ? s.rules.slice(0, 199) + "…" : s.rules)}</i>`
      : "Правила: —",
  ];
  if (!providers.some((p) => p.ready && !p.paid))
    lines.push(
      "",
      "Чтобы ИИ заработал бесплатно, добавьте в переменные Railway ключ " +
        "<code>GEMINI_API_KEY</code> (aistudio.google.com/apikey) или " +
        "<code>GROQ_API_KEY</code> (console.groq.com/keys).",
    );
  const autopilot =
    s.modes.content === "auto"
      ? "сам публикует в канал (вам приходит превью с кнопкой отмены)"
      : s.modes.content === "draft"
        ? "готовит пост и присылает вам на одобрение в одно касание"
        : "выключен";
  lines.push(
    "",
    `<b>Автопилот постов</b>: ${autopilot}`,
    ...(s.modes.content === "off"
      ? []
      : [
          s.postTimes.length
            ? `Время (МСК): ${s.postTimes.join(", ")}`
            : "Время не задано — автопилот молчит",
        ]),
    "Разовый пост: «📣 Посты для канала → 🤖 Пост от ИИ».",
    "",
    "<b>Приёмная</b>: " +
      (s.modes.reception === "auto"
        ? "ИИ сам отвечает гостям, выясняет детали и оформляет заявку"
        : s.modes.reception === "draft"
          ? "ИИ пишет ответ, менеджер отправляет его одной кнопкой"
          : "выключена"),
    "<b>Касса</b>: " +
      (s.modes.cashier === "off"
        ? "выключена"
        : !hasPayment(s)
          ? "реквизиты не заданы — добавьте текст или фото QR-кода в «✍️ Имя, правила…»"
          : s.modes.cashier === "auto"
            ? "реквизиты уходят гостю сразу после заявки"
            : "реквизиты отправляет менеджер кнопкой") +
      ". Чек от гостя проверяет человек.",
    "<b>Дежурный</b>: " +
      (s.modes.duty === "auto"
        ? "напоминает замолчавшим гостям, торопит неподтверждённые заявки, утром присылает отчёт"
        : "выключен"),
  );

  const autonomous = ROLES.every((r) => s.modes[r] === "auto") && s.enabled;
  const kb = new InlineKeyboard().text(s.enabled ? "⏻ Выключить всё" : "⏻ Включить", "as:on").row();
  if (!autonomous) kb.text("🚀 Полная автономия: всё на автопилот", "as:full").row();
  kb.text(`🧠 Мозг: ${PROVIDER_LABEL[s.provider]}`, "as:prov").row();
  for (const r of ROLES) {
    if (ROLE_AVAILABLE_MODES[r].length < 2) continue;
    kb.text(`${ROLE_LABEL[r]}: ${ROLE_MODE_LABEL[s.modes[r]]}`, `as:role:${r}`).row();
  }
  kb.text(`🎭 Тон: ${TONE_LABEL[s.tone]}`, "as:tone")
    .text(s.emoji ? "😊 Эмодзи: да" : "😐 Эмодзи: нет", "as:emoji")
    .row()
    .text(`💬 Обращение: ${ADDRESS_LABEL[s.address]}`, "as:addr")
    .row()
    .text("✍️ Имя, правила, реквизиты, время постов", "m:st:a")
    .row()
    .text("📣 Посты для канала", "cp:list")
    .row()
    .text("« Настройки", "m:more");
  return { text: lines.join("\n"), kb };
}

export function registerAiStaff(bot: Bot, opts: { isAdmin: (id?: number) => boolean }): void {
  const may = (ctx: Context) => opts.isAdmin(ctx.from?.id) && hasPerm(ctx.from?.id, "settings");

  async function show(ctx: Context): Promise<void> {
    const s = await aiStaffScreen();
    await ctx
      .editMessageText(s.text, { parse_mode: "HTML", reply_markup: s.kb })
      .catch(() => ctx.reply(s.text, { parse_mode: "HTML", reply_markup: s.kb, ...keepMessage() }));
  }

  async function change(ctx: Context, key: string, value: string, what: string): Promise<void> {
    if (!dbAvailable())
      return void (await ctx.answerCallbackQuery({
        text: "База данных не подключена.",
        show_alert: true,
      }));
    try {
      const actor = ctx.from?.username ? `@${ctx.from.username}` : String(ctx.from?.id ?? "admin");
      await setSettingWithAudit(key, value, actor, `ИИ-сотрудник: ${what}`);
      await ctx.answerCallbackQuery({ text: "Сохранено" });
    } catch (e) {
      recordBotError(e);
      await ctx.answerCallbackQuery({ text: "Не удалось сохранить.", show_alert: true });
      return;
    }
    await show(ctx);
  }

  bot.callbackQuery("as:menu", async (ctx) => {
    if (!may(ctx)) return void (await ctx.answerCallbackQuery());
    await ctx.answerCallbackQuery();
    await show(ctx);
  });

  bot.callbackQuery("as:on", async (ctx) => {
    if (!may(ctx)) return void (await ctx.answerCallbackQuery());
    const s = await readAiStaffSettings();
    await change(
      ctx,
      AI_STAFF_KEYS.enabled,
      s.enabled ? "0" : "1",
      s.enabled ? "выключен" : "включён",
    );
  });

  bot.callbackQuery("as:prov", async (ctx) => {
    if (!may(ctx)) return void (await ctx.answerCallbackQuery());
    const s = await readAiStaffSettings();
    const next = nextIn(PROVIDER_CHOICES, s.provider);
    await change(ctx, AI_STAFF_KEYS.provider, next, `мозг ${next}`);
  });

  bot.callbackQuery("as:tone", async (ctx) => {
    if (!may(ctx)) return void (await ctx.answerCallbackQuery());
    const s = await readAiStaffSettings();
    await change(ctx, AI_STAFF_KEYS.tone, nextIn(TONES, s.tone), "тон");
  });

  bot.callbackQuery("as:emoji", async (ctx) => {
    if (!may(ctx)) return void (await ctx.answerCallbackQuery());
    const s = await readAiStaffSettings();
    await change(ctx, AI_STAFF_KEYS.emoji, s.emoji ? "0" : "1", "эмодзи");
  });

  // One tap: every role on autopilot (each change is audited; roles can be
  // turned back one by one).
  bot.callbackQuery("as:full", async (ctx) => {
    if (!may(ctx)) return void (await ctx.answerCallbackQuery());
    if (!dbAvailable())
      return void (await ctx.answerCallbackQuery({
        text: "База данных не подключена.",
        show_alert: true,
      }));
    const actor = ctx.from?.username ? `@${ctx.from.username}` : String(ctx.from?.id ?? "admin");
    try {
      await setSettingWithAudit(
        AI_STAFF_KEYS.enabled,
        "1",
        actor,
        "ИИ-сотрудник: полная автономия",
      );
      for (const r of ROLES)
        await setSettingWithAudit(roleKey(r), "auto", actor, "ИИ-сотрудник: полная автономия");
    } catch (e) {
      recordBotError(e);
      return void (await ctx.answerCallbackQuery({
        text: "Не удалось сохранить.",
        show_alert: true,
      }));
    }
    const s = await readAiStaffSettings();
    await ctx.answerCallbackQuery({
      text: hasPayment(s)
        ? "Готово: ИИ-сотрудник работает сам."
        : "Готово. Добавьте реквизиты кассы в «✍️ Имя, правила, реквизиты…», иначе гостям не уйдут реквизиты.",
      show_alert: !hasPayment(s),
    });
    await show(ctx);
  });

  bot.callbackQuery("as:addr", async (ctx) => {
    if (!may(ctx)) return void (await ctx.answerCallbackQuery());
    const s = await readAiStaffSettings();
    await change(ctx, AI_STAFF_KEYS.address, nextIn(ADDRESSES, s.address), "обращение");
  });

  bot.callbackQuery(/^as:role:([a-z]{2,12})$/, async (ctx) => {
    if (!may(ctx)) return void (await ctx.answerCallbackQuery());
    const role = ctx.match[1] as Role;
    if (!ROLES.includes(role)) return void (await ctx.answerCallbackQuery());
    const s = await readAiStaffSettings();
    const modes = ROLE_AVAILABLE_MODES[role];
    await change(ctx, roleKey(role), nextIn(modes, s.modes[role]), `режим ${role}`);
  });
}
