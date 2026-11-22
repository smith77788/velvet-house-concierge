import { AsyncLocalStorage } from "node:async_hooks";
import type { Bot, Context } from "grammy";
import { isKeptMessage, keepMessage, screenPart } from "./screen";

const OPT_IN = Symbol("section-art.opt-in");
/** Explicitly illustrate a persistent instruction, without making it disposable. */
export function allowSectionArt<T extends object>(other: T): T {
  return { ...other, [OPT_IN]: true };
}

/** Static assets: distinct compositions, no runtime image-generation requests. */
export const SECTION_ART = [
  "start",
  "menu",
  "catalogue",
  "club",
  "evening",
  "chats",
  "gift",
  "bonus",
  "verify",
  "payment-help",
  "quiet",
  "privacy",
  "signs",
  "recall",
  "persona",
  "workspace",
  "my-records",
  "request-room",
  "help",
  "more",
  "mirror",
  "admin-inbox",
  "admin-settings",
  "admin-quick",
  "admin-records",
  "admin-requests",
  "admin-contacts",
  "admin-appearance",
  "admin-channels",
  "admin-texts",
  "admin-team",
  "admin-users",
  "admin-backup",
  "admin-status",
  "admin-help",
  "admin-placement",
  "admin-billing",
  "admin-posts",
  "admin-broadcast",
  "admin-mirrors",
  "admin-privileges",
  "admin-pricing",
] as const;
export type SectionArt = (typeof SECTION_ART)[number];

const CALLBACK: Record<string, SectionArt> = {
  "gm:home": "menu",
  "gm:more": "more",
  "gm:browse": "catalogue",
  "gb:home": "catalogue",
  "gm:club": "club",
  "club:home": "club",
  "club:cities": "club",
  "ev:start": "evening",
  "gm:chats": "chats",
  "gm:gift": "gift",
  "gift:home": "gift",
  "gm:bonus": "bonus",
  "gm:check": "verify",
  "gm:pay": "payment-help",
  "gm:quiet": "quiet",
  "gm:vanish": "privacy",
  "sg:open": "signs",
  "gm:recall": "recall",
  "gm:persona": "persona",
  "gp:client": "menu",
  "gp:model": "workspace",
  "gp:agency": "workspace",
  "gm:join": "workspace",
  "gm:my": "my-records",
  "mir:new": "mirror",
};
const ADMIN_CALLBACK: Record<string, SectionArt> = {
  "inbox:list": "admin-inbox",
  "qr:menu": "admin-quick",
  "m:ll": "admin-requests",
  "m:lla": "admin-requests",
  "m:st:c": "admin-contacts",
  "m:st:b": "admin-appearance",
  "m:st:o": "admin-channels",
  "m:tx": "admin-texts",
  "sf:list": "admin-team",
  "usr:new": "admin-users",
  "bk:now": "admin-backup",
  "m:status": "admin-status",
  "m:howto": "admin-help",
  "ls:menu": "admin-placement",
  "club:stats": "admin-billing",
  "cp:list": "admin-posts",
  "bc:new": "admin-broadcast",
  "mir:list": "admin-mirrors",
  "m:st:l": "admin-privileges",
  "m:st:p": "admin-pricing",
};
const COMMAND: Record<string, SectionArt> = {
  menu: "menu",
  browse: "catalogue",
  premium: "club",
  club: "club",
  evening: "evening",
  chats: "chats",
  gift: "gift",
  bonus: "bonus",
  check: "verify",
  verify: "verify",
  paysupport: "payment-help",
  quiet: "quiet",
  vanish: "privacy",
  signs: "signs",
  role: "persona",
  persona: "persona",
  join: "workspace",
  place: "workspace",
  my: "my-records",
  brief: "request-room",
  profile: "request-room",
  help: "help",
  mirror: "mirror",
};
const ADMIN_COMMAND: Record<string, SectionArt> = {
  inbox: "admin-inbox",
  staff: "admin-team",
  user: "admin-users",
  backup: "admin-backup",
  status: "admin-status",
  help: "admin-help",
  listings: "admin-placement",
  broadcast: "admin-broadcast",
};
const START_SECTION: Record<string, SectionArt> = {
  evening: "evening",
  premium: "club",
  bonus: "bonus",
  profile: "request-room",
  join: "workspace",
};

/** Exact entry points only: not receipts, moderation actions or personal messages. */
export function sectionFor(input: {
  text?: string;
  callback?: string;
  admin: boolean;
}): SectionArt | null {
  if (input.callback) {
    if (input.admin) {
      if (/^m:pl:\d+$/.test(input.callback)) return "admin-records";
      if (/^m:ts:[\w-]+:\d+$/.test(input.callback)) return "admin-texts";
      return ADMIN_CALLBACK[input.callback] ?? CALLBACK[input.callback] ?? null;
    }
    if (/^qt:(night|always|off|tz:(msk|gst))$/.test(input.callback)) return "quiet";
    return CALLBACK[input.callback] ?? null;
  }
  if (/^☰ (Меню|Menu|القائمة)$/.test(input.text ?? "")) return "menu";
  const match = /^\/(\w+)(?:@[\w]+)?(?:\s+(.+))?$/s.exec(input.text?.trim() ?? "");
  if (!match) return null;
  const command = match[1].toLowerCase();
  if (command === "start") {
    const arg = match[2]?.trim() ?? "";
    if (!arg || /^(src_|ref_)/.test(arg)) return "start";
    return START_SECTION[arg] ?? null;
  }
  // An argument-bearing command may be checking a specific account, not opening a room.
  if (match[2]) return null;
  if (input.admin) return ADMIN_COMMAND[command] ?? null;
  return COMMAND[command] ?? null;
}

export function sectionArtUrl(base: string, section: SectionArt): string | null {
  try {
    const origin = new URL(base);
    if (origin.protocol !== "https:") return null;
    return `${origin.origin}/bot-ui/sections/${section}-v1.png`;
  } catch {
    return null;
  }
}

type Payload = Record<string | symbol, unknown>;
type Result = { ok: boolean; result?: unknown; description?: string };
type Turn = { chat: number; section: SectionArt; used: boolean; done: boolean; ctx: Context };
const active = new AsyncLocalStorage<Turn>();
const files = new Map<string, string>();
const inline = (p: Payload) =>
  Array.isArray((p.reply_markup as { inline_keyboard?: unknown } | undefined)?.inline_keyboard);

/** Registered AFTER registerScreens and BEFORE handlers, so all navigation shares its lifecycle. */
export function registerSectionArt(
  bot: Bot,
  options: { webAppUrl: string; isAdmin: (id?: number) => boolean },
): void {
  bot.api.config.use(async (prev, method, payload, signal) => {
    const turn = active.getStore();
    const p = payload as unknown as Payload;
    if (
      !turn ||
      turn.done ||
      turn.used ||
      Number(p.chat_id) !== turn.chat ||
      (isKeptMessage(p) && !p[OPT_IN])
    ) {
      return prev(method, payload, signal);
    }
    // Existing portraits, documents, photo albums and actual invoices remain untouched.
    if (
      ["sendPhoto", "sendVideo", "sendMediaGroup", "sendDocument", "sendInvoice"].includes(method)
    ) {
      turn.used = true;
      return prev(method, payload, signal);
    }
    if (
      !["sendMessage", "editMessageText"].includes(method) ||
      typeof p.text !== "string" ||
      p.reply_parameters ||
      (p.reply_markup as { force_reply?: boolean } | undefined)?.force_reply
    ) {
      return prev(method, payload, signal);
    }
    const url = sectionArtUrl(options.webAppUrl, turn.section);
    if (!url) return prev(method, payload, signal);
    turn.used = true;
    const cacheKey = `${turn.ctx.me.id}:${url}`;
    const photo = files.get(cacheKey) ?? url;
    const call = (name: string, body: Payload) =>
      (prev as unknown as (m: string, b: Payload, s: unknown) => Promise<Result>)(
        name,
        body,
        signal,
      );
    const remember = (res: Result) => {
      const id = (res.result as { photo?: { file_id: string }[] } | undefined)?.photo?.at(
        -1,
      )?.file_id;
      if (id) {
        files.delete(cacheKey);
        files.set(cacheKey, id);
        if (files.size > 200) files.delete(files.keys().next().value!);
      }
    };
    const fallback = () => {
      files.delete(cacheKey);
      return prev(method, payload, signal);
    };
    const part = (body: Payload) => (isKeptMessage(p) ? keepMessage(body) : screenPart(body));
    const message = (body: Payload) =>
      isKeptMessage(p) ? keepMessage(body) : inline(body) ? body : screenPart(body);
    const lang = turn.ctx.from?.language_code?.split("-")[0];
    const replyMarkup =
      p.reply_markup ??
      (turn.ctx.callbackQuery && !isKeptMessage(p)
        ? {
            inline_keyboard: [
              [
                {
                  text: lang === "ar" ? "→ القائمة" : lang === "en" ? "← Menu" : "← Меню",
                  callback_data: options.isAdmin(turn.ctx.from?.id) ? "m:home" : "gm:home",
                },
              ],
            ],
          }
        : undefined);
    const base: Payload = {
      chat_id: p.chat_id,
      message_thread_id: p.message_thread_id,
      business_connection_id: p.business_connection_id,
      disable_notification: p.disable_notification,
      protect_content: p.protect_content,
      reply_markup: replyMarkup,
    };
    // Keep long text whole: a grouped image header followed by the existing text/buttons.
    if (p.text.length > 1024) {
      const header = await call(
        "sendPhoto",
        part({ chat_id: p.chat_id, photo, disable_notification: true }),
      ).catch(() => ({ ok: false }));
      if (!header.ok) return fallback();
      remember(header);
      const body = {
        ...base,
        text: p.text,
        parse_mode: p.parse_mode,
        entities: p.entities,
        link_preview_options: p.link_preview_options,
      };
      return (await call("sendMessage", message(body))) as never;
    }
    const media = {
      type: "photo",
      media: photo,
      caption: p.text,
      parse_mode: p.parse_mode,
      caption_entities: p.entities,
    };
    if (method === "editMessageText") {
      const edited = await call("editMessageMedia", {
        chat_id: p.chat_id,
        message_id: p.message_id,
        media,
        reply_markup: replyMarkup,
      }).catch(() => ({ ok: false }));
      if (edited.ok) {
        remember(edited);
        return edited as never;
      }
      if ("description" in edited && String(edited.description).includes("not modified")) {
        return { ok: true, result: turn.ctx.callbackQuery?.message } as never;
      }
      // Preserve the handler's existing text fallback when the media cannot be used.
      return fallback();
    }
    const body = {
      ...base,
      photo,
      caption: p.text,
      parse_mode: p.parse_mode,
      caption_entities: p.entities,
    };
    const sent = await call("sendPhoto", message(body)).catch(() => ({ ok: false }));
    if (!sent.ok) return fallback();
    remember(sent);
    return sent as never;
  });

  bot.use(async (ctx, next) => {
    if (ctx.chat?.type !== "private" || !ctx.from || ctx.message?.successful_payment) return next();
    const section = sectionFor({
      text: ctx.message?.text,
      callback: ctx.callbackQuery?.data,
      admin: options.isAdmin(ctx.from.id),
    });
    if (!section) return next();
    const turn: Turn = { chat: ctx.chat.id, section, used: false, done: false, ctx };
    try {
      await active.run(turn, next);
    } finally {
      turn.done = true;
    }
  });
}
