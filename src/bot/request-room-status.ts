import { InlineKeyboard, type Context } from "grammy";
import { BRAND } from "@/lib/site";
import { dbAvailable } from "@/server/db";
import { escapeHtml, guestLocale } from "@/server/inquiry";
import {
  listRequestRoomBotStatuses,
  type RequestRoomBotStatus,
} from "@/server/request-room-status";

type Lang = "ru" | "en" | "ar";

const COPY = {
  ru: {
    title: "✦ Мои приватные запросы",
    empty: "У вас пока нет приватных запросов. Откройте приложение, чтобы создать новый.",
    openApp: `Открыть ${BRAND.name}`,
    openRoom: "Открыть запрос",
    version: (version: number) => `версия ${version}`,
    unavailable: "Не удалось загрузить запросы. Откройте приложение — там будет актуальный статус.",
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
    state: Record<RequestRoomBotStatus["state"], string>;
  }
>;

export function requestRoomStatusText(lang: Lang, rooms: RequestRoomBotStatus[]): string {
  const copy = COPY[lang];
  if (!rooms.length) return `<b>${copy.title}</b>\n\n${copy.empty}`;
  return [
    `<b>${copy.title}</b>`,
    "",
    ...rooms.map(
      (room) =>
        `• <b>${escapeHtml(room.profileName)}</b> · ${escapeHtml(room.city)}\n` +
        `${copy.state[room.state]} · ${copy.version(room.version)}`,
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
  await ctx.reply(requestRoomStatusText(lang, rooms), {
    parse_mode: "HTML",
    reply_markup: requestRoomStatusKeyboard(lang, webAppUrl, rooms),
    link_preview_options: { is_disabled: true },
  });
}
