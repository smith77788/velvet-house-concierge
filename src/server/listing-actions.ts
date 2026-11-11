import { deleteProfile } from "./db";
import { escapeHtml as esc } from "./inquiry";
import { deletePhotoFiles } from "./uploads";
import { announceProfile, retractOrAlert } from "./channel";
import { webAppUrl } from "./webapp-url";
import { logBotMessage } from "./dialogs";
import { htmlToPlain } from "./guest-message";
import {
  LISTING_PRODUCTS,
  closeReports,
  hasOpenReports,
  getListing,
  listingPrices,
  patchListing,
  type ListingRow,
} from "./listings";
import { quietBody } from "./quiet";

// Moderation decisions shared by the bot (buttons on admin cards) and the web
// admin panel, so both behave the same and tell the model/owner the same thing.

export const PRODUCT_LABEL: Record<string, string> = {
  place30: "Размещение на 30 дней",
  vip30: "🔒 Закрытый каталог на 30 дней",
  top1: "Топ на 24 часа",
  top7: "Топ на 7 дней",
  top30: "Топ на 30 дней",
};

export const REJECT_TEXT = {
  photo: "фото не подходят (нужны настоящие фото модели без откровенных снимков)",
  text: "описание не подходит (без интим-услуг, цен и контактов)",
  age: "возраст 18+ не подтверждён документом",
} as const;
export type RejectCode = keyof typeof REJECT_TEXT;

type InlineKb = {
  inline_keyboard: { text: string; callback_data?: string; web_app?: { url: string } }[][];
};

export function fmtDate(d: Date | string | null): string {
  if (!d) return "—";
  return new Date(d).toLocaleDateString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "Europe/Moscow",
  });
}

/** One HTML message through the Bot API. Best effort: false when it fails. */
export async function botSend(chatId: number, text: string, kb?: InlineKb): Promise<boolean> {
  const token = process.env.BOT_TOKEN?.trim();
  if (!token) return false;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(
        quietBody("sendMessage", {
          chat_id: chatId,
          text,
          parse_mode: "HTML",
          link_preview_options: { is_disabled: true },
          ...(kb ? { reply_markup: kb } : {}),
        }),
      ),
      signal: AbortSignal.timeout(10_000),
    });
    // Archived in the person's CRM conversation, delivered or not.
    await logBotMessage(chatId, htmlToPlain(text), res.ok);
    return res.ok;
  } catch (e) {
    console.warn(`[listings] message to ${chatId} failed:`, (e as Error).message);
    await logBotMessage(chatId, htmlToPlain(text), false);
    return false;
  }
}

/** The owner and the model (one person when a model placed herself). */
export async function tellParties(l: ListingRow, text: string, kb?: InlineKb): Promise<void> {
  const to = new Set<number>();
  if (l.owner_tg_id) to.add(Number(l.owner_tg_id));
  if (l.model_tg_id) to.add(Number(l.model_tg_id));
  for (const id of to) await botSend(id, text, kb);
}

export async function buyKeyboard(id: string, kind: "place" | "top"): Promise<InlineKb> {
  const [prices, l] = await Promise.all([listingPrices(), getListing(id)]);
  // A profile already in the closed catalogue renews there: the cheaper open
  // placement is not offered, so it never looks like a way to pay less.
  const offered = LISTING_PRODUCTS.filter(
    (p) => p.kind === kind && !(kind === "place" && l?.private && !p.private),
  );
  return {
    inline_keyboard: [
      ...offered.map((p) => [
        {
          text: `${PRODUCT_LABEL[p.id]} · ${prices[p.id]} ⭐`,
          callback_data: `ls:buy:${p.id}:${id}`,
        },
      ]),
      // Many partners have no Stars yet: a manager can take payment another way.
      [
        {
          text: "💬 Оплатить через менеджера",
          callback_data: `ls:mgr:${kind === "place" && l?.private ? "vip" : kind}:${id}`,
        },
      ],
    ],
  };
}

/**
 * Turn on placement or top by hand after a manager took payment outside
 * Telegram Stars. Same rules as a Stars payment: only an approved profile
 * without an urgent report goes live; days add up.
 */
export async function grantListing(
  id: string,
  kind: "place" | "vip" | "top",
  days: number,
): Promise<Decision> {
  const l = await getListing(id);
  if (!l || l.moderation !== "approved")
    return { ok: false, message: "Анкета не одобрена или удалена." };
  if (l.moderation_note === "reported") return { ok: false, message: "По анкете открыта жалоба." };
  const from = (d: Date | null) => (d && new Date(d) > new Date() ? new Date(d) : new Date());
  if (kind === "place" || kind === "vip") {
    const closed = kind === "vip" || l.private;
    const until = new Date(from(l.listed_until).getTime() + days * 86_400_000);
    await patchListing(id, {
      listed_until: until,
      status: "published",
      ...(closed ? { private: true } : {}),
    });
    // Closed-catalogue profiles are never announced in the public channel.
    if (closed) void retractOrAlert(id, "closed");
    else void announceProfile(id);
    await tellParties(
      l,
      closed
        ? `🔒 Анкета <b>${esc(l.name)}</b> размещена в закрытом каталоге до ${fmtDate(until)}.`
        : `✅ Анкета <b>${esc(l.name)}</b> опубликована до ${fmtDate(until)}.`,
      openKb(id),
    );
    return {
      ok: true,
      message: closed
        ? `🔒 В закрытом каталоге до ${fmtDate(until)}`
        : `✅ Опубликовано до ${fmtDate(until)}`,
    };
  }
  if (l.status !== "published") return { ok: false, message: "Сначала нужно размещение анкеты." };
  const until = new Date(from(l.top_until).getTime() + days * 86_400_000);
  await patchListing(id, { top_until: until, top_at: new Date() });
  await tellParties(l, `⭐ Анкета <b>${esc(l.name)}</b> в топе до ${fmtDate(until)}.`, openKb(id));
  return { ok: true, message: `⭐ В топе до ${fmtDate(until)}` };
}

function openKb(id: string): InlineKb | undefined {
  const base = webAppUrl();
  return base
    ? {
        inline_keyboard: [[{ text: "Открыть анкету", web_app: { url: `${base}/profiles/${id}` } }]],
      }
    : undefined;
}

export type Decision = { ok: boolean; message: string };

const paidTimeLeft = (l: ListingRow) => !!l.listed_until && new Date(l.listed_until) > new Date();

/**
 * Approve a profile waiting for moderation. `free` also publishes it for 30
 * days. A profile that still has paid time (an edit of a live profile) goes
 * straight back to the catalogue.
 */
export async function approveListing(
  id: string,
  adminId: number,
  free: boolean,
): Promise<Decision> {
  const l = await getListing(id);
  if (!l || l.moderation !== "pending") {
    return { ok: false, message: "Уже решено другим админом или анкета удалена." };
  }
  const freeUntil = free ? new Date(Date.now() + 30 * 86_400_000) : null;
  const goesLive = free || paidTimeLeft(l);
  await patchListing(id, {
    moderation: "approved",
    moderation_note: null,
    age_verified_at: new Date(),
    age_verified_by: adminId,
    age_doc_file_id: null,
    ...(free ? { listed_until: freeUntil } : {}),
    ...(goesLive ? { status: "published" as const } : {}),
  });
  if (goesLive) void announceProfile(id);
  if (goesLive) {
    const until = free ? freeUntil : l.listed_until;
    await tellParties(
      l,
      `✅ Анкета <b>${esc(l.name)}</b> одобрена и опубликована до ${fmtDate(until)}. Управление: /my`,
      openKb(id),
    );
    return {
      ok: true,
      message: free
        ? `🎁 Одобрено и опубликовано бесплатно до ${fmtDate(freeUntil)}`
        : `✅ Одобрено, анкета снова в каталоге до ${fmtDate(until)}`,
    };
  }
  await tellParties(l, `✅ Анкета <b>${esc(l.name)}</b> одобрена.`);
  if (l.owner_tg_id) {
    await botSend(
      Number(l.owner_tg_id),
      "Чтобы анкета появилась в каталоге, оплатите размещение. Звёзды можно купить прямо " +
        "в окне оплаты Telegram (картой, Apple Pay или Google Pay), это занимает минуту:",
      await buyKeyboard(id, "place"),
    );
  }
  return { ok: true, message: "✅ Одобрено, ждёт оплаты размещения" };
}

export async function rejectListing(id: string, code: RejectCode): Promise<Decision> {
  const l = await getListing(id);
  if (!l || l.moderation !== "pending") {
    return { ok: false, message: "Уже решено другим админом или анкета удалена." };
  }
  await patchListing(id, {
    moderation: "rejected",
    moderation_note: code,
    age_doc_file_id: null,
    status: "draft",
  });
  await tellParties(
    l,
    `Анкета <b>${esc(l.name)}</b> не прошла модерацию: ${REJECT_TEXT[code]}. ` +
      "Исправьте её в /my (кнопка «Изменить анкету») и отправьте снова.",
  );
  return { ok: true, message: `✖ Отклонено: ${REJECT_TEXT[code]}` };
}

export type ReportAction = "back" | "hide" | "keep" | "delete";

/** An admin's decision on the reports of one profile. */
export async function resolveReports(id: string, action: ReportAction): Promise<Decision> {
  const l = await getListing(id);
  if (!l) return { ok: false, message: "Анкета уже удалена." };
  // A report decision acts only on a reported profile, so it cannot be used
  // to hide, republish or delete any profile by id.
  if (!(await hasOpenReports(id))) return { ok: false, message: "Открытых жалоб на анкету нет." };
  if (action === "back") {
    // Only a profile that may be live goes back: moderated self-placement with
    // paid time left, or one the agency added itself.
    const canLive = !l.owner_tg_id || (l.moderation === "approved" && paidTimeLeft(l));
    await patchListing(id, {
      moderation_note: null,
      ...(canLive ? { status: "published" as const } : {}),
    });
    await closeReports(id, "dismissed");
    return {
      ok: true,
      message: canLive ? "↩︎ Жалоба отклонена, анкета снова в каталоге" : "Жалоба отклонена",
    };
  }
  if (action === "hide") {
    await patchListing(id, { status: "draft" });
    await closeReports(id, "resolved");
    return { ok: true, message: "🙈 Анкета скрыта" };
  }
  if (action === "keep") {
    await closeReports(id, "dismissed");
    return { ok: true, message: "Оставлено как есть" };
  }
  await retractOrAlert(id, "deleted");
  await deletePhotoFiles(await deleteProfile(id));
  if (l.owner_tg_id) {
    await tellParties(l, `Анкета <b>${esc(l.name)}</b> удалена модератором после жалобы.`);
  }
  return { ok: true, message: "🗑 Анкета удалена" };
}
