import { AsyncLocalStorage } from "node:async_hooks";
import type { Bot, Context } from "grammy";
import type { Message, MessageEntity } from "grammy/types";
import { guestLocale } from "@/server/inquiry";

// One live screen per private chat. Navigation used to leave a long tape of
// menus, cards and offers behind; now the bot keeps a single screen message
// and redraws it in place, so the chat reads like an app.
//
// It works under every handler at once, as an API transformer plus a
// middleware that remembers which update is being answered:
//
// * a tap on a screen button: the first message the handler sends replaces
//   the tapped message in place. A change of kind normally sends the new
//   message and deletes the old one. A plain text answer without buttons
//   gets a "← Back" button that restores the screen it replaced; short
//   answers on a photo update its caption, longer ones use a text screen.
// * a command or the menu button: the screen is sent anew at the bottom of
//   the chat, the previous screen and the command itself are deleted.
// * everything else (answers to typed text, notifications, relayed chats,
//   invoices, payment receipts) is sent as before and never touched later.
//
// Screens are the bot's messages with inline buttons sent while answering
// someone in their private chat. Their ids live in memory: after a restart
// a tap on an old navigation button still counts as a screen (NAV_RE).
//
// Callback data: "scr:back".

/** Marks a send as a message to keep: never edited or deleted as a screen. */
const KEEP = Symbol("screen.keep");
const PART = Symbol("screen.part");

export const isKeptMessage = (other: object): boolean => !!(other as Record<symbol, unknown>)[KEEP];

/** A header or reply-keyboard greeting belonging to the next navigation screen. */
export function screenPart<T extends object>(other: T): T {
  return { ...other, [PART]: true };
}

/** Options for a message that must stay in the chat (links, codes, receipts). */
export function keepMessage<T extends object>(other?: T): T {
  return { ...(other ?? ({} as T)), [KEEP]: true };
}

/** Navigation buttons whose message is a screen even when not remembered. */
const NAV_RE =
  /^(gm|gp|gb|m|gift|alerts|qt|vn|scr):|^(club:(home|cities|city|buy|mo|ask|stars|cry|crypay|man|stats)|ls:menu|inbox:list|qr:menu)(:|$)/;

const BACK = { ru: "← Назад", en: "← Back", ar: "→ رجوع" } as const;
const BACK_DATA = "scr:back";

const SEND = new Set([
  "sendMessage",
  "sendPhoto",
  "sendVideo",
  "sendAnimation",
  "sendDocument",
  "sendAudio",
  "sendVoice",
  "sendMediaGroup",
]);
const MEDIA_FIELD: Record<string, "photo" | "video" | "animation" | "document"> = {
  sendPhoto: "photo",
  sendVideo: "video",
  sendAnimation: "animation",
  sendDocument: "document",
};
const TOUCH = new Set([
  "editMessageText",
  "editMessageCaption",
  "editMessageMedia",
  "editMessageReplyMarkup",
  "deleteMessage",
  "deleteMessages",
]);

type Turn = {
  chatId: number;
  lang: keyof typeof BACK;
  /** The tapped message when it is a screen. */
  target?: Message;
  photoTarget?: Message;
  /** The handler edited or deleted the tapped message itself. */
  touched: boolean;
  /** This answer has already put up its screen. */
  shown: boolean;
  /** The user's command / menu button message, deleted once a screen is up. */
  userMsgId?: number;
  done: boolean;
  parts: number[];
};

type Saved = {
  text: string;
  entities?: MessageEntity[];
  reply_markup?: unknown;
  /** A photo screen's caption and reusable Telegram photo id. */
  photo?: string;
};

const turns = new AsyncLocalStorage<Turn>();
/** chat id → ids of the messages that make up its current screen. */
const screens = new Map<number, number[]>();
/** "chat:message" → screens a plain answer replaced (for "← Back"). */
const backs = new Map<string, Saved[]>();
const LIMIT = 20_000;

function remember<K, V>(map: Map<K, V>, key: K, value: V): void {
  map.delete(key);
  map.set(key, value);
  if (map.size > LIMIT) map.delete(map.keys().next().value as K);
}

type Raw = (
  method: string,
  body: unknown,
  signal?: unknown,
) => Promise<{ ok: boolean; result?: unknown; description?: string }>;

type Payload = Record<string | symbol, unknown> & { chat_id?: unknown; reply_markup?: unknown };

const inlineKb = (markup: unknown): boolean =>
  !!markup && Array.isArray((markup as { inline_keyboard?: unknown }).inline_keyboard);

/** Reply keyboards, keyboard removal and force-reply can't sit on an edited message. */
const otherKb = (markup: unknown): boolean => !!markup && !inlineKb(markup);

const notModified = (e: unknown) => String((e as Error)?.message ?? e).includes("not modified");

export type ScreenOptions = {
  /** The user's own message that only opens a screen (a command, a menu button). */
  isOpener?: (text: string) => boolean;
  /** Draws the user's home screen when "← Back" has nothing to restore. */
  home: (ctx: Context) => Promise<void>;
};

/** Keep one live screen per private chat (see the header). */
export function registerScreens(bot: Bot, opts: ScreenOptions): void {
  const isOpener = opts.isOpener ?? ((t: string) => t.startsWith("/"));

  bot.api.config.use(async (prev, method, payload, signal) => {
    const turn = turns.getStore();
    const p = payload as unknown as Payload;
    if (!turn || turn.done || Number(p.chat_id) !== turn.chatId) {
      return prev(method, payload, signal);
    }
    const call = (m: string, body: Record<string, unknown>) =>
      (prev as unknown as Raw)(m, body, signal);

    if (SEND.has(method) && p[PART] && !p[KEEP]) {
      const res = await prev(method, payload, signal);
      if (res.ok) turn.parts.push(...idsOf(res.result));
      return res;
    }

    // Existing handlers edit text. Once a section has a photo, the same
    // operation edits its caption instead, including after a process restart.
    if (
      method === "editMessageText" &&
      turn.photoTarget?.message_id === p.message_id &&
      typeof p.text === "string"
    ) {
      if (p.text.length > 1024) {
        // A detail screen may outgrow the illustrated root's caption limit.
        // Send all of it before removing a tracked navigation screen.
        const { message_id: _messageId, ...body } = p;
        const res = await call("sendMessage", body);
        if (res.ok && turn.target) {
          turn.touched = true;
          turn.shown = true;
          settle(
            turn.chatId,
            idsOf(res.result),
            [...(screens.get(turn.chatId) ?? []), turn.target.message_id],
            call,
          );
        }
        return res as never;
      }
      const res = await call("editMessageCaption", {
        chat_id: p.chat_id,
        message_id: p.message_id,
        caption: p.text,
        parse_mode: p.parse_mode,
        caption_entities: p.entities,
        reply_markup: p.reply_markup,
      });
      if (turn.target && (res.ok || notModified(res.description))) {
        turn.touched = true;
        turn.shown = true;
        settle(turn.chatId, [turn.target.message_id], screens.get(turn.chatId) ?? [], call);
      }
      return (notModified(res.description) ? { ok: true, result: turn.photoTarget } : res) as never;
    }

    if (TOUCH.has(method) && turn.target) {
      const ids = (p.message_ids as number[] | undefined) ?? [p.message_id as number];
      if (ids.includes(turn.target.message_id)) turn.touched = true;
      const res = await prev(method, payload, signal);
      // Handlers can edit their own screens, including after a restart when
      // only the callback identifies the screen. Remember successful edits
      // too, so the next /menu can replace them instead of leaving a duplicate.
      if (
        ids.includes(turn.target.message_id) &&
        method.startsWith("editMessage") &&
        inlineKb(p.reply_markup) &&
        (res.ok || notModified(res.description))
      ) {
        turn.shown = true;
        settle(turn.chatId, [turn.target.message_id], screens.get(turn.chatId) ?? [], call);
      }
      return res;
    }
    if (!SEND.has(method) || p[KEEP] || p.reply_parameters || otherKb(p.reply_markup)) {
      return prev(method, payload, signal);
    }
    const hasKb = inlineKb(p.reply_markup);
    const chat = turn.chatId;
    const tracked = screens.get(chat) ?? [];

    // A tap on a screen: redraw the tapped message in place.
    if (turn.target && !turn.shown) {
      const target = turn.target;
      const id = target.message_id;
      if (method === "sendMessage" && target.photo && !hasKb && !turn.touched) {
        const saved: Saved = {
          text: target.caption ?? "",
          entities: target.caption_entities,
          reply_markup: target.reply_markup,
          photo: target.photo.at(-1)!.file_id,
        };
        const markup = { inline_keyboard: [[{ text: BACK[turn.lang], callback_data: BACK_DATA }]] };
        if (typeof p.text === "string" && p.text.length <= 1024) {
          const res = await call("editMessageCaption", {
            chat_id: chat,
            message_id: id,
            caption: p.text,
            parse_mode: p.parse_mode,
            caption_entities: p.entities,
            reply_markup: markup,
          }).catch((e: unknown) => ({ ok: false, description: String(e) }));
          if (res.ok || notModified(res.description)) {
            remember(backs, `${chat}:${id}`, [...(backs.get(`${chat}:${id}`) ?? []), saved]);
            turn.shown = true;
            settle(chat, [id], tracked, call);
            return (res.ok ? res : { ok: true, result: target }) as never;
          }
        }
        // A long answer must stay whole, not be truncated to a photo caption.
        const res = await call("sendMessage", { ...p, reply_markup: markup });
        if (res.ok) {
          const ids = idsOf(res.result);
          if (ids.length)
            remember(backs, `${chat}:${ids[0]}`, [...(backs.get(`${chat}:${id}`) ?? []), saved]);
          turn.shown = true;
          settle(chat, ids, [...tracked, id], call);
        }
        return res as never;
      }
      if (method === "sendMessage" && target.text !== undefined && (hasKb || !turn.touched)) {
        let markup = p.reply_markup;
        if (!hasKb) {
          const key = `${chat}:${id}`;
          remember(backs, key, [
            ...(backs.get(key) ?? []),
            { text: target.text, entities: target.entities, reply_markup: target.reply_markup },
          ]);
          markup = { inline_keyboard: [[{ text: BACK[turn.lang], callback_data: BACK_DATA }]] };
        }
        const res = await call("editMessageText", {
          chat_id: chat,
          message_id: id,
          text: p.text,
          parse_mode: p.parse_mode,
          entities: p.entities,
          link_preview_options: p.link_preview_options,
          reply_markup: markup,
        }).catch((e: unknown) => ({ ok: false, description: String(e) }));
        if (res.ok || notModified(res.description)) {
          turn.shown = true;
          settle(chat, [id], tracked, call);
          return (res.ok ? res : { ok: true, result: target }) as never;
        }
        // Too old, gone or not text after all: send it anew below.
      }
      const field = MEDIA_FIELD[method];
      if (hasKb && field && field in target && typeof p[field] === "string") {
        const res = await call("editMessageMedia", {
          chat_id: chat,
          message_id: id,
          media: {
            type: field,
            media: p[field],
            caption: p.caption,
            parse_mode: p.parse_mode,
            caption_entities: p.caption_entities,
            has_spoiler: p.has_spoiler,
            show_caption_above_media: p.show_caption_above_media,
          },
          reply_markup: p.reply_markup,
        }).catch(() => ({ ok: false }));
        if (res.ok || ("description" in res && notModified(res.description))) {
          turn.shown = true;
          settle(chat, [id], tracked, call);
          return (res.ok ? res : { ok: true, result: target }) as never;
        }
      }
      const res = await prev(method, payload, signal);
      if (!res.ok) return res;
      if (hasKb) {
        // A change of kind (text ⇄ media): the new message, then the old one goes.
        turn.shown = true;
        settle(chat, idsOf(res.result), [...tracked, id], call);
      } else {
        // A plain addition that can't take the screen's place: it joins the screen.
        remember(screens, chat, [...tracked, ...idsOf(res.result)]);
      }
      return res;
    }

    // The screen is up already: more parts of the same answer join it.
    if (turn.shown) {
      const res = await prev(method, payload, signal);
      if (res.ok && (hasKb || turn.target)) {
        remember(screens, chat, [...(screens.get(chat) ?? []), ...idsOf(res.result)]);
      }
      return res;
    }

    // A command, the menu button or a tap elsewhere opens a screen: a new
    // message at the bottom, the old screen (and the command) deleted.
    if (hasKb) {
      const res = await prev(method, payload, signal);
      if (res.ok) {
        turn.shown = true;
        const stale = turn.userMsgId ? [...tracked, turn.userMsgId] : tracked;
        settle(chat, idsOf(res.result), stale, call);
      }
      return res;
    }
    return prev(method, payload, signal);
  });

  bot.use(async (ctx, next) => {
    const chat = ctx.chat;
    if (!chat || chat.type !== "private" || !ctx.from || ctx.message?.successful_payment) {
      return next();
    }
    const cbMsg = ctx.callbackQuery?.message as Message | undefined;
    const isScreen =
      !!cbMsg &&
      ((screens.get(chat.id) ?? []).includes(cbMsg.message_id) ||
        NAV_RE.test(ctx.callbackQuery?.data ?? ""));
    const text = ctx.message?.text;
    const turn: Turn = {
      chatId: chat.id,
      lang: guestLocale(ctx.from.language_code),
      target: isScreen ? cbMsg : undefined,
      photoTarget: cbMsg?.photo ? cbMsg : undefined,
      touched: false,
      shown: false,
      userMsgId: text && isOpener(text) ? ctx.message!.message_id : undefined,
      done: false,
      parts: [],
    };
    let completed = false;
    try {
      await turns.run(turn, next);
      completed = true;
    } finally {
      turn.done = true;
      if (turn.parts.length) {
        const parts = turn.parts.splice(0);
        if (completed) {
          const stale = [
            ...(screens.get(chat.id) ?? []),
            ...(turn.userMsgId ? [turn.userMsgId] : []),
          ];
          settle(chat.id, parts, stale, async (_method, body) =>
            ctx.api.deleteMessages(chat.id, body.message_ids as number[]),
          );
        } else {
          // Failed content must not replace the old usable screen with an orphan header.
          await ctx.api.deleteMessages(chat.id, parts).catch(() => {});
        }
      }
    }
  });

  bot.callbackQuery(BACK_DATA, async (ctx) => {
    await ctx.answerCallbackQuery();
    const msg = ctx.callbackQuery.message;
    const key = msg ? `${msg.chat.id}:${msg.message_id}` : "";
    const stack = backs.get(key);
    const saved = stack?.pop();
    if (stack && !stack.length) backs.delete(key);
    if (saved) {
      try {
        if (saved.photo) {
          await ctx.editMessageMedia(
            {
              type: "photo",
              media: saved.photo,
              caption: saved.text,
              caption_entities: saved.entities,
            },
            { reply_markup: saved.reply_markup as never },
          );
          return;
        }
        await ctx.editMessageText(saved.text, {
          entities: saved.entities,
          reply_markup: saved.reply_markup as never,
          link_preview_options: { is_disabled: true },
        });
        return;
      } catch (e) {
        if (notModified(e)) return;
      }
      if (saved.photo) {
        await ctx.replyWithPhoto(saved.photo, {
          caption: saved.text,
          caption_entities: saved.entities,
          reply_markup: saved.reply_markup as never,
        });
        return;
      }
    }
    await opts.home(ctx);
  });
}

function idsOf(result: unknown): number[] {
  const list = Array.isArray(result) ? result : [result];
  return list
    .map((m) => (m as { message_id?: unknown })?.message_id)
    .filter((id): id is number => typeof id === "number");
}

/** Make `current` the chat's screen and delete the rest of `stale` (in the background). */
function settle(
  chat: number,
  current: number[],
  stale: number[],
  call: (m: string, body: Record<string, unknown>) => Promise<unknown>,
): void {
  const turn = turns.getStore();
  if (turn?.chatId === chat && turn.parts.length) {
    current = [...turn.parts.splice(0), ...current];
  }
  remember(screens, chat, current);
  const gone = [...new Set(stale)].filter((id) => !current.includes(id));
  if (!gone.length) return;
  void call("deleteMessages", { chat_id: chat, message_ids: gone }).catch(() => undefined);
}

/** Test hook: forget every remembered screen. */
export function resetScreens(): void {
  screens.clear();
  backs.clear();
}
