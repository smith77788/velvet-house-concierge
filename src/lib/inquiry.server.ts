import { createServerFn } from "@tanstack/react-start";
import { getRequestIP } from "@tanstack/react-start/server";
import { z } from "zod";
import { verifyInitData } from "@/server/telegram-auth";
import {
  allowSubmission,
  clientText,
  deliverInquiry,
  inquirySchema,
  notifyClient,
} from "@/server/inquiry";

export type SubmitInquiryResult =
  { ok: true } | { ok: false; reason: "rate_limited" | "undeliverable" };

const input = inquirySchema.extend({
  // Signed Telegram initData (empty on the website). Used only to attribute the
  // lead to a verified Telegram user; never required.
  initData: z.string().max(8192).default(""),
  // Honeypot: hidden from people, filled in by naive bots.
  website: z.string().max(200).default(""),
});

/**
 * Submit an inquiry from the website or the Mini App, regardless of how the
 * Mini App was opened (reply keyboard, inline button, menu button, direct link).
 */
export const submitInquiry = createServerFn({ method: "POST" })
  .validator((d: unknown) => input.parse(d))
  .handler(async ({ data }): Promise<SubmitInquiryResult> => {
    const { initData, website, ...inquiry } = data;
    // Pretend success to bots so they don't retry with a different payload.
    if (website.trim()) return { ok: true };

    const user = initData ? verifyInitData(initData) : null;
    const ip = getRequestIP({ xForwardedFor: true }) ?? "unknown";
    if (!allowSubmission(user ? `tg:${user.id}` : `ip:${ip}`)) {
      return { ok: false, reason: "rate_limited" };
    }

    const result = await deliverInquiry(inquiry, user ?? undefined, user ? "Mini App" : "сайт");
    // A guest writing from the Mini App also gets a confirmation in the bot chat.
    if (result.ok && user) await notifyClient(user.id, clientText("received", inquiry.locale));
    return result.ok ? { ok: true } : { ok: false, reason: "undeliverable" };
  });
