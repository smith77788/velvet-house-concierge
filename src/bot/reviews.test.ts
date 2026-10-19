/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";
import { setStaffIds } from "@/server/telegram-auth";
import { Bot } from "grammy";

const LEAD = "33333333-3333-4333-8333-333333333333";
const REV = "44444444-4444-4444-8444-444444444444";

const store = vi.hoisted(() => ({
  lead: null as any,
  review: null as any,
  moderated: [] as any[],
}));

vi.mock("@/server/intake-drafts", () => ({
  saveIntakeDraft: async () => {},
  loadIntakeDraft: async () => null,
  deleteIntakeDraft: async () => {},
}));
vi.mock("@/server/db", () => ({
  dbAvailable: () => true,
  getLeadById: async (id: string) => (store.lead?.id === id ? store.lead : null),
}));
vi.mock("@/server/reviews", async (importOriginal) => {
  const real: any = await importOriginal();
  return {
    ...real,
    saveRating: async (lead: any, rating: number, author: string) =>
      (store.review = { id: REV, lead_id: lead.id, rating, author, text: "", status: "pending" }),
    setPromptMessage: async (_id: string, mid: number) => {
      store.review.prompt_message_id = mid;
    },
    findByPrompt: async (uid: number, mid: number) =>
      store.review && store.lead.tg_user_id === uid && store.review.prompt_message_id === mid
        ? store.review
        : null,
    saveReviewText: async (_id: string, text: string) =>
      Object.assign(store.review, { text: real.cleanReviewText(text) }),
    getReviewById: async (id: string) => (store.review?.id === id ? store.review : null),
    setReviewStatus: async (_id: string, status: string) => {
      store.review.status = status;
    },
    notifyModerators: async (r: any) => {
      store.moderated.push({ ...r });
    },
  };
});

const { registerReviews } = await import("./reviews");

const bot = new Bot("1:test", {
  botInfo: { id: 1, is_bot: true, first_name: "b", username: "b" } as any,
});
const calls: { method: string; payload: any }[] = [];
let mid = 500;
bot.api.config.use(async (_prev, method, payload) => {
  calls.push({ method, payload });
  return { ok: true, result: method.startsWith("send") ? { message_id: ++mid } : true } as any;
});
registerReviews(bot, { isAdmin: (id) => id === 5 });
const fallthrough = vi.fn();
bot.on("message:text", fallthrough);

const guest = { id: 77, is_bot: false, first_name: "Иван", last_name: "Петров" };
const admin = { id: 5, is_bot: false, first_name: "A" };
let uid = 1;
const press = (data: string, from: any = guest) =>
  bot.handleUpdate({
    update_id: uid++,
    callback_query: {
      id: "q",
      from,
      chat_instance: "c",
      data,
      message: { message_id: 9, date: 0, chat: { id: from.id, type: "private" }, text: "x" },
    },
  } as any);
const say = (text: string, replyTo?: number) =>
  bot.handleUpdate({
    update_id: uid++,
    message: {
      message_id: uid,
      date: 0,
      chat: { id: guest.id, type: "private" },
      from: guest,
      text,
      ...(replyTo
        ? { reply_to_message: { message_id: replyTo, date: 0, chat: { id: 77, type: "private" } } }
        : {}),
    },
  } as any);
const last = (m: string) => [...calls].reverse().find((c) => c.method === m)!;

beforeEach(() => {
  calls.length = 0;
  store.lead = { id: LEAD, tg_user_id: 77, locale: "ru", profile_id: null, profile_name: "Алина" };
  store.review = null;
  store.moderated = [];
  fallthrough.mockClear();
});

describe("guest review", () => {
  test("rating → prompt → text → moderation card", async () => {
    await press(`rv:5:${LEAD}`);
    expect(store.review).toMatchObject({ rating: 5, author: "Иван П." });
    const prompt = last("sendMessage");
    const promptId = mid; // the id our stub gave that message
    expect(prompt.payload.reply_markup.force_reply).toBe(true);
    expect(store.moderated).toHaveLength(1);

    await say("Всё было безупречно, спасибо! +7 999 123 45 67", promptId);
    expect(store.review.text).toBe("Всё было безупречно, спасибо!");
    expect(last("sendMessage").payload.text).toContain("после проверки");
    expect(store.moderated).toHaveLength(2);
    expect(fallthrough).not.toHaveBeenCalled();
  });

  test("someone else cannot rate the request", async () => {
    await press(`rv:1:${LEAD}`, { id: 99, is_bot: false, first_name: "X" });
    expect(store.review).toBeNull();
  });

  test("'not now' leaves no review", async () => {
    await press(`rv:0:${LEAD}`);
    expect(store.review).toBeNull();
    expect(last("editMessageText").payload.text).toContain("не будем беспокоить");
  });

  test("ordinary text passes through to the next handler", async () => {
    await say("привет");
    expect(fallthrough).toHaveBeenCalledOnce();
  });
});

afterAll(() => setStaffIds([]));

describe("moderation", () => {
  test("only admins with the moderation right publish", async () => {
    await press(`rv:4:${LEAD}`);
    await press(`rvm:a:${REV}`);
    expect(store.review.status).toBe("pending");
    // A manager whose "moderation" was taken away still holds the old card.
    setStaffIds([5], new Map([[5, ["leads"]]]));
    await press(`rvm:a:${REV}`, admin);
    expect(store.review.status).toBe("pending");
    setStaffIds([5], new Map([[5, ["moderation"]]]));
    await press(`rvm:a:${REV}`, admin);
    expect(store.review.status).toBe("approved");
    expect(last("editMessageText").payload.text).toContain("опубликован");
  });
});
