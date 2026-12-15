import { promises as fs } from "node:fs";
import path from "node:path";
import { CITIES } from "@/lib/cities";
import { hasPublicUpdateDate } from "@/lib/freshness";
import { priceGuideLabel, priceGuideOf } from "@/lib/price-guide";
import { getBotStatus } from "@/bot/status";
import {
  claimChannelPost as claimAnnouncement,
  confirmChannelPost as confirmAnnouncement,
  dbAvailable,
  getProfileById,
  getSettings,
  listPhotos,
  releaseChannelPost as releaseAnnouncement,
  setChannelMessage,
  type DBProfile,
} from "./db";
import { escapeHtml, notifyAdmins } from "./inquiry";
import { UPLOAD_DIR } from "./uploads";

export {
  channelSourceKey,
  channelSourceLabel,
  channelSourceProvenance,
  updateChannelSource,
  type ChannelSourceMessage,
  type ChannelSourceProvenance,
} from "./channel-provenance";

// The agency's public info channel: newly published profiles are announced
// there with a button that opens the profile in the Mini App, and the app links
// back to the channel. The channel is an owner setting (`info_channel`); the
// bot must be an administrator of it with the right to post.

/**
 * "@name", "t.me/name", "https://t.me/name" or a numeric id ("-100…") → the
 * chat_id for the Bot API, or null when the value is empty or unusable.
 */
export function channelChatId(value: string | undefined | null): string | null {
  const v = (value ?? "").trim();
  if (!v || v === "-") return null;
  if (/^-100\d{5,}$/.test(v)) return v;
  const name = v
    .replace(/^https?:\/\//i, "")
    .replace(/^(?:t\.me|telegram\.me)\//i, "")
    .replace(/^@/, "")
    .split(/[/?#]/)[0];
  return /^[a-z][a-z0-9_]{3,31}$/i.test(name) ? `@${name}` : null;
}

/** Public link to the channel (only for channels with a username). */
export function channelUrl(value: string | undefined | null): string | null {
  const id = channelChatId(value);
  return id?.startsWith("@") ? `https://t.me/${id.slice(1)}` : null;
}

export const MAX_CHANNEL_CAPTION_LENGTH = 1_024;

/** Truncate escaped text without cutting an HTML entity in half. */
function truncateEscaped(value: string, maxLength: number): string {
  let out = "";
  for (const char of value) {
    const escaped = escapeHtml(char);
    if (out.length + escaped.length > maxLength) break;
    out += escaped;
  }
  return out;
}

/** Link that opens the bot, which answers with a button to the profile in the Mini App. */
export function profileStartLink(botUsername: string, profileId: string): string {
  // "c_" opens the profile like a shared "p_" link, but tells /sources the
  // guest came from our channel rather than from a friend's share.
  return `https://t.me/${botUsername}?start=c_${profileId}`;
}

/** Channel caption for a profile (Telegram HTML, ≤ 1024 characters). */
export function channelCaption(
  p: Pick<DBProfile, "name" | "age" | "city_slug" | "short_intro"> &
    Partial<Pick<DBProfile, "price_from" | "price_currency" | "price_unit">>,
) {
  const city = truncateEscaped(CITIES.find((c) => c.slug === p.city_slug)?.ru ?? p.city_slug, 160);
  const header = `✦ <b>${truncateEscaped(p.name, 240)}, ${p.age}</b>`;
  const cityLine = city ? `📍 ${city}` : null;
  // The price guide answers the channel reader's first question before they tap.
  const guide = priceGuideOf(p.price_from, p.price_currency, p.price_unit);
  const priceLine = guide ? `💎 ${escapeHtml(priceGuideLabel(guide, "ru"))}` : null;
  const prefix = [header, cityLine, priceLine].filter((x): x is string => x !== null).join("\n");
  const introBudget = Math.max(0, MAX_CHANNEL_CAPTION_LENGTH - prefix.length - 2);
  const intro = truncateEscaped((p.short_intro ?? "").trim().slice(0, 600), introBudget);
  return intro ? `${prefix}\n\n${intro}` : prefix;
}

async function botApi(method: string, body: FormData | Record<string, unknown>) {
  const token = process.env.BOT_TOKEN?.trim();
  if (!token) throw new Error("BOT_TOKEN not set");
  const isForm = body instanceof FormData;
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    ...(isForm
      ? { body }
      : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(20_000),
  });
  const json = (await res.json().catch(() => null)) as {
    ok?: boolean;
    result?: { message_id?: number };
    description?: string;
  } | null;
  if (!res.ok || !json?.ok) {
    throw new Error(`${method} failed: ${json?.description ?? `HTTP ${res.status}`}`);
  }
  return json.result;
}

/** A real post id (not empty and not a claim in progress). */
export function hasChannelPost(p: { channel_message_id: number | string | null }): boolean {
  return Number(p.channel_message_id ?? 0) > 0;
}

/**
 * Post a published profile to the info channel once. Best effort: any failure
 * is logged and never breaks publishing. Returns true when a post was made.
 */
export async function announceProfile(id: string): Promise<boolean> {
  if (!dbAvailable() || !process.env.BOT_TOKEN?.trim()) return false;
  try {
    const chatId = channelChatId((await getSettings()).info_channel);
    if (!chatId) return false;
    const p = await getProfileById(id);
    // Closed-catalogue (paid) profiles are never shown in the public channel.
    if (!p || p.status !== "published" || p.private || !hasPublicUpdateDate(p.updated_at))
      return false;
    // Claim the post before sending, so "publish" and "announce" pressed
    // together (or two managers) post once, and a take-down that lands while
    // the photo uploads is not lost (see confirmAnnouncement).
    const claim = await claimAnnouncement(p.id);
    if (claim === null) return false;

    const bot = getBotStatus().username;
    const markup = bot
      ? { inline_keyboard: [[{ text: "Открыть анкету", url: profileStartLink(bot, p.id) }]] }
      : undefined;
    const caption = channelCaption(p);
    const [cover] = await listPhotos(p.id);

    let result: { message_id?: number } | undefined;
    try {
      if (cover && /^https:\/\//i.test(cover.file_name)) {
        result = await botApi("sendPhoto", {
          chat_id: chatId,
          photo: cover.file_name,
          caption,
          parse_mode: "HTML",
          ...(markup ? { reply_markup: markup } : {}),
        });
      } else if (cover) {
        const file = await fs.readFile(path.join(UPLOAD_DIR, path.basename(cover.file_name)));
        const form = new FormData();
        form.set("chat_id", chatId);
        form.set("caption", caption);
        form.set("parse_mode", "HTML");
        if (markup) form.set("reply_markup", JSON.stringify(markup));
        form.set("photo", new Blob([new Uint8Array(file)]), path.basename(cover.file_name));
        result = await botApi("sendPhoto", form);
      } else {
        result = await botApi("sendMessage", {
          chat_id: chatId,
          text: caption,
          parse_mode: "HTML",
          ...(markup ? { reply_markup: markup } : {}),
        });
      }
    } catch (e) {
      await releaseAnnouncement(p.id, claim);
      throw e;
    }
    if (!result?.message_id) {
      await releaseAnnouncement(p.id, claim);
      return false;
    }
    if (!(await confirmAnnouncement(p.id, claim, result.message_id))) {
      // Deleted, hidden or moved into the closed catalogue while posting:
      // the post must not stay public.
      await botApi("deleteMessage", { chat_id: chatId, message_id: result.message_id }).catch((e) =>
        console.error(`[channel] could not undo the post of ${p.id}:`, (e as Error).message),
      );
      return false;
    }
    console.log(`[channel] profile ${p.id} announced in ${chatId}`);
    return true;
  } catch (e) {
    console.error(`[channel] could not announce profile ${id}:`, (e as Error).message);
    return false;
  }
}

/**
 * Remove a profile's post from the info channel, e.g. when the profile moves
 * into the closed catalogue: its name, photo and city must not stay public.
 * Best effort. True when no post is left (or there never was one); false when
 * the post could not be deleted and a manager has to remove it by hand.
 */
export async function retractAnnouncement(id: string): Promise<boolean> {
  if (!dbAvailable()) return false;
  try {
    const p = await getProfileById(id);
    if (!p?.channel_message_id) return true;
    if (!hasChannelPost(p)) {
      // A post is being sent right now: dropping the claim makes the sender
      // delete it as soon as it lands.
      await setChannelMessage(p.id, null);
      return true;
    }
    if (!process.env.BOT_TOKEN?.trim()) return false;
    const chatId = channelChatId((await getSettings()).info_channel);
    if (!chatId) return false;
    try {
      await botApi("deleteMessage", { chat_id: chatId, message_id: p.channel_message_id });
    } catch (e) {
      // Already deleted by hand: nothing left to retract.
      if (!/message to delete not found/i.test((e as Error).message)) throw e;
    }
    await setChannelMessage(p.id, null);
    console.log(`[channel] post of profile ${p.id} removed from ${chatId}`);
    return true;
  } catch (e) {
    console.error(`[channel] could not remove the post of profile ${id}:`, (e as Error).message);
    return false;
  }
}

/** Link to a post in the channel, so a manager can open and delete it by hand. */
export function channelPostUrl(value: string | undefined | null, messageId: number): string | null {
  const id = channelChatId(value);
  if (!id) return null;
  return id.startsWith("@")
    ? `https://t.me/${id.slice(1)}/${messageId}`
    : `https://t.me/c/${id.replace(/^-100/, "")}/${messageId}`;
}

/**
 * Take a profile's post down from the public channel before the profile is
 * deleted (or moved into the closed catalogue). When Telegram refuses (bots
 * cannot always delete posts older than 48 hours) every admin gets a link to
 * remove it by hand. Must run while the profile row still exists: the post id
 * lives on it. True when no post is left.
 */
export async function retractOrAlert(id: string, reason: "deleted" | "closed"): Promise<boolean> {
  if (!dbAvailable()) return true;
  let p: DBProfile | null;
  try {
    p = await getProfileById(id);
  } catch {
    return true;
  }
  if (!p?.channel_message_id) return true;
  if (await retractAnnouncement(id)) return true;
  if (!hasChannelPost(p)) return true;
  const settings = await getSettings().catch(() => ({}) as Record<string, string>);
  const url = channelPostUrl(settings.info_channel, p.channel_message_id);
  const what = reason === "deleted" ? "удалена" : "перенесена в закрытый каталог";
  await notifyAdmins(
    `⚠️ Анкета <b>${escapeHtml(p.name)}</b> ${what}, но её пост в канале удалить не удалось ` +
      `(Telegram не всегда даёт боту удалять посты старше 48 часов). Удалите его вручную` +
      (url ? `: ${url}` : "."),
  ).catch(() => 0);
  return false;
}
