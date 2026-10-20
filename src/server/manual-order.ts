import {
  MANUAL_METHOD_LABEL,
  createManualOrder,
  manualOrderKeyboard,
  scopeLabel,
  type AccessScope,
  type ClubManualOrder,
  type ClubPlan,
  type ManualPaymentMethod,
} from "./club";
import { escapeHtml, notifyAdmins } from "./inquiry";

// A guest asks to pay by transfer (roubles or crypto to the owner's details):
// the order is stored and the managers get it with the confirm button. Shared
// by the bot and the Mini App; each then shows the details to the guest itself.

export type PlacedOrder = { order: ClubManualOrder; notified: boolean } | null;

export async function placeManualOrder(
  user: { id: number; username?: string | null; first_name?: string | null },
  plan: ClubPlan,
  scope: AccessScope,
  method: ManualPaymentMethod,
  source: "бот" | "Mini App" | "сайт",
): Promise<PlacedOrder> {
  const order = await createManualOrder({
    userId: user.id,
    username: user.username ?? null,
    plan,
    scope,
    method,
  });
  if (!order) return null;
  // A repeat tap returns the open order: the managers already have its card.
  if (!order.created) return { order, notified: true };
  const who = user.username
    ? "@" + escapeHtml(user.username)
    : escapeHtml(user.first_name || "гость");
  const sent = await notifyAdmins(
    [
      "💳 <b>Новая заявка на ручную оплату</b>",
      `От: ${who} (<code>${user.id}</code>) · ${source}`,
      `Способ: <b>${MANUAL_METHOD_LABEL[method]}</b> · ${escapeHtml(order.amount)}`,
      `Доступ: ${escapeHtml(scopeLabel(order.scope))} · ${escapeHtml(order.plan.label)}`,
      `Заявка: <code>${escapeHtml(order.id)}</code>`,
      "",
      "Клиент пришлёт квитанцию в бот, она придёт вам отдельно. После проверки перевода " +
        "нажмите «Подтвердить оплату». Кнопка выдаёт доступ один раз.",
    ].join("\n"),
    manualOrderKeyboard(order.id),
  );
  return { order, notified: sent > 0 };
}
