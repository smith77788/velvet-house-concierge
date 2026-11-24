import { dbAvailable, sql } from "../db";

// The AI employee's morning report to the owner: what it did in the last 24
// hours. Every number is read independently, so a missing table (a feature
// never used) shows a zero instead of breaking the report.

export type DayReport = {
  requests: number;
  failed: number;
  dialogs: number;
  leads: number;
  awaitingPayment: number;
  paid: number;
  handoffs: number;
  posts: number;
  draftsWaiting: number;
};

async function count(q: Promise<{ n: number }[]>): Promise<number> {
  try {
    return (await q)[0]?.n ?? 0;
  } catch {
    return 0;
  }
}

export async function dayReport(): Promise<DayReport> {
  const zero: DayReport = {
    requests: 0,
    failed: 0,
    dialogs: 0,
    leads: 0,
    awaitingPayment: 0,
    paid: 0,
    handoffs: 0,
    posts: 0,
    draftsWaiting: 0,
  };
  if (!dbAvailable()) return zero;
  const s = sql();
  const day = "24 hours";
  const [requests, failed, dialogs, leads, awaitingPayment, paid, handoffs, posts, draftsWaiting] =
    await Promise.all([
      count(s`SELECT COUNT(*)::int AS n FROM ai_actions WHERE at > now() - ${day}::interval`),
      count(
        s`SELECT COUNT(*)::int AS n FROM ai_actions WHERE NOT ok AND at > now() - ${day}::interval`,
      ),
      count(
        s`SELECT COUNT(*)::int AS n FROM ai_reception WHERE updated_at > now() - ${day}::interval`,
      ),
      count(
        s`SELECT COUNT(*)::int AS n FROM client_events WHERE kind = 'ai'
          AND summary LIKE 'ИИ-консьерж оформил%' AND created_at > now() - ${day}::interval`,
      ),
      count(s`SELECT COUNT(*)::int AS n FROM ai_reception WHERE stage = 'await_payment'`),
      count(
        s`SELECT COUNT(*)::int AS n FROM client_events WHERE kind = 'payment'
          AND summary LIKE 'Предоплата подтверждена%' AND created_at > now() - ${day}::interval`,
      ),
      count(
        s`SELECT COUNT(*)::int AS n FROM ai_reception WHERE stage = 'handoff'
          AND updated_at > now() - ${day}::interval`,
      ),
      count(
        s`SELECT COUNT(*)::int AS n FROM scheduled_posts WHERE status = 'sent'
          AND label LIKE 'ИИ ·%' AND sent_at > now() - ${day}::interval`,
      ),
      count(s`SELECT COUNT(*)::int AS n FROM ai_post_drafts WHERE status = 'pending'`),
    ]);
  return {
    requests,
    failed,
    dialogs,
    leads,
    awaitingPayment,
    paid,
    handoffs,
    posts,
    draftsWaiting,
  };
}

export function reportText(r: DayReport, name: string): string {
  const lines = [
    `☀️ <b>Отчёт ${name} за сутки</b>`,
    "",
    `💬 Диалогов с гостями: <b>${r.dialogs}</b>`,
    `📝 Заявок оформлено: <b>${r.leads}</b>`,
    `💳 Оплат подтверждено: <b>${r.paid}</b>` +
      (r.awaitingPayment ? ` · ждут оплаты: ${r.awaitingPayment}` : ""),
    `🙋 Передано менеджеру: <b>${r.handoffs}</b>`,
    `📣 Постов в канале: <b>${r.posts}</b>` +
      (r.draftsWaiting ? ` · черновиков ждут вас: ${r.draftsWaiting}` : ""),
    `🧠 Запросов к ИИ: ${r.requests}` + (r.failed ? ` (неудачных ${r.failed})` : ""),
  ];
  if (r.requests > 0 && r.failed / r.requests > 0.3)
    lines.push("", "⚠️ Много неудачных запросов: проверьте ключи моделей в «🤖 ИИ-сотрудник».");
  return lines.join("\n");
}
