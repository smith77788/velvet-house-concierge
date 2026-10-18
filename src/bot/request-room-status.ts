import { InlineKeyboard, type Context } from "grammy";
import { BRAND } from "@/lib/site";
import { dbAvailable } from "@/server/db";
import { escapeHtml, guestLocale } from "@/server/inquiry";
import {
  listRequestRoomBotStatuses,
  type RequestRoomBotStatus,
} from "@/server/request-room-status";
import type { WorkActionCode } from "@/server/state-derived-work-kernel";

type Lang = "ru" | "en" | "ar";
type BotStatusWithAction = RequestRoomBotStatus & { workAction?: WorkActionCode | null };

const COPY = {
  ru: {
    title: "✦ Мои приватные запросы",
    empty: "У вас пока нет приватных запросов. Откройте приложение, чтобы создать новый.",
    openApp: `Открыть ${BRAND.name}`,
    openRoom: "Открыть запрос",
    version: (version: number) => `версия ${version}`,
    unavailable: "Не удалось загрузить запросы. Откройте приложение — там будет актуальный статус.",
    next: "Следующий шаг",
    action: {
      request_clarification: "уточнить запрос",
      review_contradiction: "проверка противоречий менеджером",
      show_options: "посмотреть варианты",
      request_disclosure: "обновить проверку",
      pay: "оплата по зафиксированным условиям",
      confirm: "финальное подтверждение менеджера",
      cancel: "отменить запрос",
      contact_manager: "связаться с консьержем",
      no_action: "действий не требуется",
    },
    state: {
      received: "принят",
      clarification: "нужно уточнение",
      matching: "подбираем варианты",
      availability: "проверяем наличие",
      quote: "условия готовы",
      payment: "ожидаем оплату",
      confirmed: "подтверждён",
      completed: "завершён",
      cancelled: "отменён",
    },
  },
  en: {
    title: "✦ My private requests",
    empty: "You have no private requests yet. Open the app to create one.",
    openApp: `Open ${BRAND.name}`,
    openRoom: "Open request",
    version: (version: number) => `version ${version}`,
    unavailable: "We could not load your requests. Open the app for the latest status.",
    next: "Next step",
    action: {
      request_clarification: "clarify the request",
      review_contradiction: "manager review of conflicting information",
      show_options: "review options",
      request_disclosure: "refresh verification",
      pay: "pay against the locked terms",
      confirm: "final manager confirmation",
      cancel: "cancel the request",
      contact_manager: "contact concierge",
      no_action: "no action needed",
    },
    state: {
      received: "received",
      clarification: "clarification needed",
      matching: "matching options",
      availability: "checking availability",
      quote: "terms ready",
      payment: "awaiting payment",
      confirmed: "confirmed",
      completed: "completed",
      cancelled: "cancelled",
    },
  },
  ar: {
    title: "✦ طلباتي الخاصة",
    empty: "لا توجد لديك طلبات خاصة بعد. افتح التطبيق لإنشاء طلب جديد.",
    openApp: `افتح ${BRAND.name}`,
    openRoom: "افتح الطلب",
    version: (version: number) => `الإصدار ${version}`,
    unavailable: "تعذر تحميل الطلبات. افتح التطبيق لعرض الحالة الأحدث.",
    next: "الخطوة التالية",
    action: {
      request_clarification: "توضيح الطلب",
      review_contradiction: "مراجعة المعلومات المتعارضة من المدير",
      show_options: "مراجعة الخيارات",
      request_disclosure: "تحديث التحقق",
      pay: "الدفع وفق الشروط المثبتة",
      confirm: "التأكيد النهائي من المدير",
      cancel: "إلغاء الطلب",
      contact_manager: "التواصل مع الكونسيرج",
      no_action: "لا يلزم إجراء",
    },
    state: {
      received: "تم الاستلام",
      clarification: "نحتاج إلى توضيح",
      matching: "جارٍ البحث عن الخيارات",
      availability: "جارٍ التحقق من التوفر",
      quote: "الشروط جاهزة",
      payment: "بانتظار الدفع",
      confirmed: "تم التأكيد",
      completed: "مكتمل",
      cancelled: "ملغى",
    },
  },
} satisfies Record<
  Lang,
  {
    title: string;
    empty: string;
    openApp: string;
    openRoom: string;
    version: (version: number) => string;
    unavailable: string;
    next: string;
    action: Record<WorkActionCode, string>;
    state: Record<RequestRoomBotStatus["state"], string>;
  }
>;

export function requestRoomStatusText(lang: Lang, rooms: BotStatusWithAction[]): string {
  const copy = COPY[lang];
  if (!rooms.length) return `<b>${copy.title}</b>\n\n${copy.empty}`;
  return [
    `<b>${copy.title}</b>`,
    "",
    ...rooms.map(
      (room) =>
        `• <b>${escapeHtml(room.profileName)}</b> · ${escapeHtml(room.city)}\n` +
        `${copy.state[room.state]} · ${copy.version(room.version)}` +
        (room.workAction ? `\n${copy.next}: ${copy.action[room.workAction]}` : ""),
    ),
  ].join("\n");
}

export function requestRoomStatusKeyboard(
  lang: Lang,
  webAppUrl: string,
  rooms: RequestRoomBotStatus[],
): InlineKeyboard | undefined {
  if (!webAppUrl.startsWith("https://")) return undefined;
  const copy = COPY[lang];
  const keyboard = new InlineKeyboard().webApp(copy.openApp, webAppUrl).row();
  for (const room of rooms) {
    keyboard.webApp(copy.openRoom, `${webAppUrl}/request-room/${room.id}`).row();
  }
  return keyboard;
}

export async function sendRequestRoomStatus(ctx: Context, webAppUrl: string): Promise<void> {
  if (!ctx.from) return;
  const lang = guestLocale(ctx.from.language_code) as Lang;
  if (!dbAvailable()) {
    await ctx.reply(COPY[lang].unavailable);
    return;
  }
  let rooms: RequestRoomBotStatus[] = [];
  try {
    rooms = await listRequestRoomBotStatuses(ctx.from.id);
  } catch {
    await ctx.reply(COPY[lang].unavailable);
    return;
  }
  const roomsWithActions: BotStatusWithAction[] = await Promise.all(
    rooms.map(async (room) => ({
      ...room,
      // The bot status projection intentionally stays server-only. The Mini App
      // remains the source of the richer state-derived action projection.
      workAction: null,
    })),
  );
  await ctx.reply(requestRoomStatusText(lang, roomsWithActions), {
    parse_mode: "HTML",
    reply_markup: requestRoomStatusKeyboard(lang, webAppUrl, rooms),
    link_preview_options: { is_disabled: true },
  });
}
