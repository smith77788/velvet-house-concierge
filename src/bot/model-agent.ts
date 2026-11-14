/* eslint-disable @typescript-eslint/no-explicit-any */
import { InlineKeyboard, type Api, type Bot } from "grammy";
import { dbAvailable } from "@/server/db";
import { escapeHtml as esc, notifyAdmins } from "@/server/inquiry";
import { withDistributedJobLock } from "@/server/distributed-job-lock";
import {
  ASK_TTL_MIN,
  agentProfiles,
  answerAgentAsk,
  canSetAgent,
  expireAgentAsks,
  getAgentRules,
  requeueStuckAgentTasks,
  saveAgentRules,
  setAgentKick,
  settleAgentTask,
  takeAgentTasks,
  takeMovedAgentAsks,
  withdrawStaleAgentAsks,
  type AgentTask,
} from "@/server/model-agent";
import {
  WEEKDAYS_RU,
  daysLine,
  durationsLine,
  ruDay,
  type AgentRules,
  type Duration,
} from "@/lib/model-agent";
import { DURATIONS, DURATION_LABEL } from "@/lib/durations";
import { addDays, todayKey } from "@/lib/calendar";
import { recordBotError } from "./status";
import { unavailableText } from "./fallback";
import { rulesFromText } from "@/lib/agent-rules-text";
import { normalizeRules } from "@/lib/model-agent";
import { llmAvailable, llmJson } from "@/server/llm";
import { refreshEvening } from "./evening";

// «Агент модели» in Telegram (rules in src/lib/model-agent.ts, storage in
// src/server/model-agent.ts). The model sets her rules once with /agent; from
// then on a request for her profile is answered by her agent: an instant "no"
// with the reason to the managers when it is outside her rules, otherwise one
// question to her with two buttons (or a "yes" for her, if she allowed it).
// Her answer reaches the managers at once. The guest's name and contacts are
// never shown to her.

const SWEEP_MS = 30_000;

const when = (t: { day: string | null; time?: string | null; duration: string | null }) =>
  [t.day ? ruDay(t.day) : "дата не указана", t.time, t.duration].filter(Boolean).join(", ");

// ---------- settings ----------

function settingsText(name: string, r: AgentRules): string {
  const paused = r.pausedUntil && r.pausedUntil >= todayKey() ? r.pausedUntil : null;
  return [
    `🤖 <b>Агент · ${esc(name)}</b>`,
    "",
    "Агент отвечает на запросы по вашей анкете за вас. Что не подходит под правила ниже, " +
      "он сразу отклоняет и называет менеджеру причину. Остальное спрашивает у вас одной кнопкой.",
    "",
    `Агент: <b>${r.enabled ? "включён" : "выключен"}</b>`,
    `Дни: <b>${daysLine(r.days)}</b>`,
    `Формат: <b>${durationsLine(r.durations)}</b>`,
    `Пауза: <b>${paused ? `до ${ruDay(paused)}` : "нет"}</b>`,
    `Подходящие запросы: <b>${r.autoConfirm ? "подтверждает сам" : "спрашивает вас"}</b>`,
    "",
    "Занятые дни из вашего календаря агент учитывает сам.",
  ].join("\n");
}

function settingsKeyboard(pid: string, r: AgentRules): InlineKeyboard {
  const kb = new InlineKeyboard();
  kb.text(r.enabled ? "⏸ Выключить агента" : "▶️ Включить агента", `ag:on:${pid}`).row();
  WEEKDAYS_RU.forEach((d, i) =>
    kb.text(`${r.days.includes(i) ? "✓" : "·"} ${d}`, `ag:day:${i}:${pid}`),
  );
  kb.row();
  DURATIONS.forEach((d, i) => {
    kb.text(`${r.durations.includes(d) ? "✓" : "·"} ${DURATION_LABEL[d].ru}`, `ag:dur:${d}:${pid}`);
    if (i % 3 === 2) kb.row();
  });
  kb.row();
  kb.text("Пауза 3 дня", `ag:pause:3:${pid}`)
    .text("Неделя", `ag:pause:7:${pid}`)
    .text("Снять паузу", `ag:pause:0:${pid}`)
    .row();
  kb.text(
    r.autoConfirm ? "Спрашивать меня о каждом запросе" : "Подтверждать подходящие за меня",
    `ag:auto:${pid}`,
  );
  kb.row().text("✍️ Написать правила своими словами", `ag:words:${pid}`);
  return kb;
}

async function showSettings(ctx: any, pid: string, edit: boolean, note?: string): Promise<void> {
  const profiles = await agentProfiles(ctx.from.id);
  const p = profiles.find((x) => x.id === pid);
  if (!p) return;
  const rules = await getAgentRules(pid);
  const opts = { parse_mode: "HTML" as const, reply_markup: settingsKeyboard(pid, rules) };
  const text = (note ? `${note}\n\n` : "") + settingsText(p.name, rules);
  if (edit) await ctx.editMessageText(text, opts).catch(() => {});
  else await ctx.reply(text, opts);
}

function toggle<T>(list: readonly T[], v: T): T[] {
  return list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
}

// Models the bot waits on for rules in their own words, by profile.
const awaitingWords = new Map<number, { pid: string; until: number }>();
const WORDS_MS = 10 * 60_000;

const RULES_AI = (today: string) =>
  [
    "A model tells her booking assistant her working rules. Return ONLY a JSON object with the keys she spoke about:",
    '"days": weekdays she works, 0 = Monday … 6 = Sunday;',
    '"durations": formats she takes, from "2h","3h","evening","dinner","24h","weekend","travel";',
    `"pausedUntil": "YYYY-MM-DD" when she is away until a day (today is ${today}), or null when she is back.`,
    "Omit keys she did not mention. No prose.",
  ].join("\n");

/** Her words → rules: the rule reader first, a free AI model over it when configured. */
async function rulesFromWords(text: string, current: AgentRules): Promise<AgentRules> {
  const today = todayKey();
  const base = rulesFromText(text, current, today);
  if (!llmAvailable()) return base;
  const ai = await llmJson(RULES_AI(today), text);
  if (!ai) return base;
  const merged = normalizeRules({
    ...base,
    ...("days" in ai ? { days: ai.days } : {}),
    ...("durations" in ai ? { durations: ai.durations } : {}),
    ...("pausedUntil" in ai ? { pausedUntil: ai.pausedUntil } : {}),
  });
  // The AI may not empty what she has: a list it could not read stays as read by rules.
  return {
    ...merged,
    days: merged.days.length ? merged.days : base.days,
    durations: merged.durations.length ? merged.durations : base.durations,
  };
}

// ---------- the agent at work ----------

async function act(api: Api, t: AgentTask): Promise<void> {
  const head = `🤖 Агент · <b>${esc(t.profileName)}</b>`;
  const req = `запрос от ${esc(t.guestName)} (${esc(when(t))}, ${esc(t.city)})`;
  switch (t.decision.kind) {
    case "off":
      await settleAgentTask(t.askId, "off");
      return;
    case "decline":
      await settleAgentTask(t.askId, "declined", { reason: t.decision.reason });
      await notifyAdmins(
        `${head}: ${req} не подходит, ${esc(t.decision.reason)}. Предложите гостю другую модель.`,
      );
      return;
    case "confirm":
      await settleAgentTask(t.askId, "confirmed");
      await notifyAdmins(`${head}: ✅ ${req} подходит, подтверждено по её правилам.`);
      await api
        .sendMessage(
          t.responder,
          `🤖 Ваш агент подтвердил запрос на ${esc(when(t))}, ${esc(t.city)}. Менеджер напишет вам детали.`,
          { parse_mode: "HTML" },
        )
        .catch(() => {});
      return;
    case "ask": {
      try {
        const m = await api.sendMessage(
          t.responder,
          [
            `🤖 <b>Новый запрос · ${esc(t.profileName)}</b>`,
            "",
            `${esc(when(t))}, ${esc(t.city)}.`,
            "По вашим правилам подходит. Берёте?",
            "",
            `<i>Если не ответите за ${ASK_TTL_MIN} минут, менеджер предложит гостю другую модель.</i>`,
          ].join("\n"),
          {
            parse_mode: "HTML",
            reply_markup: new InlineKeyboard()
              .text("✅ Беру", `ag:y:${t.askId}`)
              .text("❌ Не могу", `ag:n:${t.askId}`),
          },
        );
        await settleAgentTask(t.askId, "asked", { messageId: m.message_id });
        await notifyAdmins(`${head}: ${req} подходит по её правилам, спросил у неё.`);
      } catch (e) {
        // She blocked the bot or never opened it: the managers handle it as usual.
        await settleAgentTask(t.askId, "failed", { reason: (e as Error).message.slice(0, 200) });
      }
      return;
    }
  }
}

let running = false;
let again = false;

async function sweep(api: Api): Promise<void> {
  if (running) {
    again = true;
    return;
  }
  running = true;
  try {
    do {
      again = false;
      await withDistributedJobLock("job:model-agent", async () => {
        await requeueStuckAgentTasks();
        // Closed or moved requests first, so she is never asked about a
        // meeting that no longer exists or about the old date.
        for (const x of await withdrawStaleAgentAsks()) {
          await refreshEvening(api, x.leadId);
          if (x.messageId)
            await api
              .editMessageText(
                x.responder,
                x.messageId,
                `🤖 Запрос на ${esc(when(x))} больше не актуален: его отменили. Отвечать не нужно.`,
                { parse_mode: "HTML" },
              )
              .catch(() => {});
        }
        for (const x of await takeMovedAgentAsks())
          if (x.messageId)
            await api
              .editMessageText(
                x.responder,
                x.messageId,
                "🔁 Гость перенёс этот запрос на другую дату, прежний ответ не действует. " +
                  "Если новая дата вам подходит по правилам, пришлю вопрос отдельно.",
              )
              .catch(() => {});
        const tasks = await takeAgentTasks();
        for (const t of tasks) {
          await act(api, t).catch((e) => {
            console.error("[model-agent] act failed:", e);
            recordBotError(e);
          });
          await refreshEvening(api, t.leadId);
        }
        for (const x of await expireAgentAsks()) {
          await refreshEvening(api, x.leadId);
          if (x.messageId)
            await api
              .editMessageText(
                x.responder,
                x.messageId,
                `🤖 Запрос на ${esc(when(x))} закрыт: время на ответ вышло.`,
                { parse_mode: "HTML" },
              )
              .catch(() => {});
          await notifyAdmins(
            `🤖 Агент · <b>${esc(x.profileName)}</b>: не ответила за ${ASK_TTL_MIN} минут на запрос от ${esc(x.guestName)} (${esc(when(x))}). Предложите гостю другую модель.`,
          );
        }
      });
    } while (again);
  } catch (e) {
    console.error("[model-agent] sweep failed:", e);
    recordBotError(e);
  } finally {
    running = false;
  }
}

let timer: ReturnType<typeof setInterval> | null = null;

export function startModelAgent(api: Api): void {
  if (timer || !dbAvailable()) return;
  setAgentKick(() => void sweep(api));
  void sweep(api);
  timer = setInterval(() => void sweep(api), SWEEP_MS);
  timer.unref?.();
}

export function registerModelAgent(
  bot: Bot,
  opts: {
    /** Reply-keyboard control buttons (menu) that must never be read as rules. */
    controlTexts?: readonly string[];
  } = {},
): void {
  bot.command("agent", async (ctx) => {
    if (!ctx.from || ctx.chat?.type !== "private") return;
    if (!dbAvailable()) return void (await ctx.reply(unavailableText(ctx)));
    const profiles = await agentProfiles(ctx.from.id);
    if (!profiles.length) {
      await ctx.reply(
        "Агент работает для моделей, которые привязали свой Telegram к анкете. " +
          "Попросите менеджера прислать ссылку для привязки.",
      );
      return;
    }
    if (profiles.length === 1) return void (await showSettings(ctx, profiles[0].id, false));
    const kb = new InlineKeyboard();
    for (const p of profiles) kb.text(p.name, `ag:open:${p.id}`).row();
    await ctx.reply("🤖 Для какой анкеты настроить агента?", { reply_markup: kb });
  });

  bot.callbackQuery(/^ag:words:([0-9a-f-]{36})$/, async (ctx) => {
    const pid = ctx.match[1];
    if (!(await canSetAgent(ctx.from.id, pid))) {
      await ctx.answerCallbackQuery({ text: "Нет доступа к этой анкете." });
      return;
    }
    await ctx.answerCallbackQuery();
    awaitingWords.set(ctx.from.id, { pid, until: Date.now() + WORDS_MS });
    await ctx.reply(
      "Напишите правила одним сообщением, как удобно. Например: «Работаю пт–вс, только вечер и ужин, " +
        "без суток. С 1 по 7 ноября в отпуске». Я поменяю только то, о чём вы написали.",
    );
  });

  // Only claims a message while the bot waits for this model's rules.
  bot.on("message:text", async (ctx, next) => {
    const w = awaitingWords.get(ctx.from.id);
    if (!w || ctx.chat.type !== "private" || ctx.message.text.startsWith("/")) return next();
    // The «☰ Меню» key arrives as plain text; it is navigation, not the rules.
    if (opts.controlTexts?.some((label) => label.trim() === ctx.message.text.trim())) {
      awaitingWords.delete(ctx.from.id);
      return next();
    }
    awaitingWords.delete(ctx.from.id);
    if (w.until < Date.now() || !(await canSetAgent(ctx.from.id, w.pid))) return next();
    const current = await getAgentRules(w.pid);
    const next_ = await rulesFromWords(ctx.message.text, current);
    await saveAgentRules(w.pid, next_);
    await showSettings(ctx, w.pid, false, "✅ Понял так. Если что-то не так, поправьте кнопками.");
  });

  bot.callbackQuery(/^ag:(y|n):([0-9a-f-]{36})$/, async (ctx) => {
    const yes = ctx.match[1] === "y";
    const r = await answerAgentAsk(ctx.match[2], ctx.from.id, yes);
    if (!r) {
      await ctx.answerCallbackQuery({ text: "На этот запрос уже ответили или время вышло." });
      return;
    }
    await ctx.answerCallbackQuery({
      text: yes ? "Передал менеджеру: берёте" : "Передал: не можете",
    });
    await refreshEvening(ctx.api, r.leadId);
    await ctx
      .editMessageText(
        yes
          ? `✅ Вы берёте запрос на ${esc(when(r))}. Менеджер напишет вам детали.`
          : `❌ Вы отказались от запроса на ${esc(when(r))}.`,
        { parse_mode: "HTML" },
      )
      .catch(() => {});
    await notifyAdmins(
      `🤖 Агент · <b>${esc(r.profileName)}</b>: ${
        yes ? "✅ она берёт" : "❌ она не может взять"
      } запрос от ${esc(r.guestName)} (${esc(when(r))}).${yes ? "" : " Предложите гостю другую модель."}`,
    );
  });

  bot.callbackQuery(
    /^ag:(open|on|auto|day|dur|pause):(?:([^:]+):)?([0-9a-f-]{36})$/,
    async (ctx) => {
      const [, action, arg, pid] = ctx.match;
      if (!(await canSetAgent(ctx.from.id, pid))) {
        await ctx.answerCallbackQuery({ text: "Нет доступа к этой анкете." });
        return;
      }
      if (action !== "open") {
        const r = await getAgentRules(pid);
        if (action === "on") r.enabled = !r.enabled;
        if (action === "auto") r.autoConfirm = !r.autoConfirm;
        if (action === "day") r.days = toggle(r.days, Number(arg));
        if (action === "dur" && (DURATIONS as readonly string[]).includes(arg))
          r.durations = toggle(r.durations, arg as Duration);
        if (action === "pause") {
          const n = Number(arg);
          r.pausedUntil = n > 0 ? addDays(todayKey(), n - 1) : null;
        }
        await saveAgentRules(pid, r);
      }
      await ctx.answerCallbackQuery();
      await showSettings(ctx, pid, action !== "open");
    },
  );
}
