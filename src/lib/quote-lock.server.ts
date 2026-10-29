import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { hasPerm, isAdminUser, isOwnerId, resolveUser } from "@/server/telegram-auth";
import {
  createQuoteLock,
  getQuoteLock,
  QuoteLockError,
  requestQuotePayment,
  type QuoteLine,
  type QuoteLockView,
} from "@/server/quote-lock";
import {
  createQuoteStarsInvoice,
  QuoteStarsProviderError,
  refundQuoteStarsPayment,
} from "@/server/quote-lock-stars";

const initData = z.string().max(16_384).default("");
const roomId = z.string().guid();
const quoteId = z.string().guid();
const idem = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/);
const line = z.object({
  label: z.string().trim().min(1).max(120),
  amountMinor: z.number().int().positive().safe(),
});

export type QuoteLockResult =
  | { ok: true; quote: QuoteLockView | null; viewer: "client" | "manager"; replayed?: boolean }
  | {
      ok: false;
      reason:
        | "unauthorized"
        | "forbidden"
        | "not_found"
        | "unavailable"
        | "idempotency_conflict"
        | "concurrent_update"
        | "quote_exists"
        | "quote_not_ready"
        | "invalid_quote"
        | "quote_expired"
        | "invalid_state"
        | "payment_reference_required"
        | "payment_reference_reused"
        | "refund_reference_required"
        | "stars_amount_required"
        | "stars_payment_required"
        | "stars_payment_mismatch"
        | "stars_payment_reused"
        | "stars_invoice_expired"
        | "refund_unavailable"
        | "provider_unavailable";
    };

function viewer(init: string): { id: number; role: "client" | "manager" } | null {
  const user = resolveUser(init);
  if (!user) return null;
  return {
    id: user.id,
    role: isAdminUser(user) && hasPerm(user.id, "leads") ? "manager" : "client",
  };
}

function reason(
  error: unknown,
  role?: "client" | "manager",
): Extract<QuoteLockResult, { ok: false }>["reason"] {
  if (!(error instanceof QuoteLockError)) return "unavailable";
  const map: Record<QuoteLockError["code"], Extract<QuoteLockResult, { ok: false }>["reason"]> = {
    DATABASE_UNAVAILABLE: "unavailable",
    NOT_FOUND: "not_found",
    FORBIDDEN: "forbidden",
    IDEMPOTENCY_CONFLICT: "idempotency_conflict",
    CONCURRENT_UPDATE: "concurrent_update",
    QUOTE_EXISTS: "quote_exists",
    QUOTE_NOT_READY: "quote_not_ready",
    INVALID_QUOTE: "invalid_quote",
    QUOTE_EXPIRED: "quote_expired",
    INVALID_STATE: "invalid_state",
    PAYMENT_REFERENCE_REQUIRED: "payment_reference_required",
    PAYMENT_REFERENCE_REUSED: "payment_reference_reused",
    REFUND_REFERENCE_REQUIRED: "refund_reference_required",
    STARS_AMOUNT_REQUIRED: "stars_amount_required",
    STARS_PAYMENT_REQUIRED: "stars_payment_required",
    STARS_PAYMENT_MISMATCH: "stars_payment_mismatch",
    STARS_PAYMENT_REUSED: "stars_payment_reused",
    STARS_INVOICE_EXPIRED: "stars_invoice_expired",
    REFUND_UNAVAILABLE: "refund_unavailable",
  };
  const mapped = map[error.code] ?? "unavailable";
  // A client must not be able to use quote UUIDs as an existence oracle.
  return role === "client" && mapped === "forbidden" ? "not_found" : mapped;
}

const quoteInput = z.object({
  requestId: roomId,
  idempotencyKey: idem,
  lines: z.array(line).min(1).max(8),
  amountMinor: z.number().int().positive().safe(),
  currency: z.string().trim().length(3),
  starsAmount: z.number().int().positive().max(100_000).nullable().optional(),
  validUntil: z.string().datetime(),
});

export const quoteLockGet = createServerFn({ method: "POST" })
  .validator((value: unknown) => z.object({ initData, requestId: roomId }).parse(value))
  .handler(async ({ data }): Promise<QuoteLockResult> => {
    const actor = viewer(data.initData);
    if (!actor) return { ok: false, reason: "unauthorized" };
    try {
      return {
        ok: true,
        quote: await getQuoteLock(data.requestId, actor),
        viewer: actor.role,
      };
    } catch (error) {
      return { ok: false, reason: reason(error, actor.role) };
    }
  });

export const quoteLockCreate = createServerFn({ method: "POST" })
  .validator((value: unknown) => z.object({ initData }).merge(quoteInput).parse(value))
  .handler(async ({ data }): Promise<QuoteLockResult> => {
    const actor = viewer(data.initData);
    if (!actor) return { ok: false, reason: "unauthorized" };
    if (actor.role !== "manager") return { ok: false, reason: "forbidden" };
    try {
      const result = await createQuoteLock(
        data.requestId,
        actor.id,
        {
          lines: data.lines as QuoteLine[],
          amountMinor: data.amountMinor,
          currency: data.currency,
          starsAmount: data.starsAmount,
          validUntil: data.validUntil,
        },
        data.idempotencyKey,
      );
      return { ok: true, quote: result.quote, viewer: "manager", replayed: result.replayed };
    } catch (error) {
      return { ok: false, reason: reason(error, actor.role) };
    }
  });

export const quoteLockRequestPayment = createServerFn({ method: "POST" })
  .validator((value: unknown) =>
    z.object({ initData, quoteId, idempotencyKey: idem, requestId: roomId }).parse(value),
  )
  .handler(async ({ data }): Promise<QuoteLockResult> => {
    const actor = viewer(data.initData);
    if (!actor) return { ok: false, reason: "unauthorized" };
    if (actor.role !== "client") return { ok: false, reason: "forbidden" };
    try {
      const result = await requestQuotePayment(
        data.quoteId,
        actor.id,
        data.idempotencyKey,
        data.requestId,
      );
      return { ok: true, quote: result.quote, viewer: actor.role, replayed: result.replayed };
    } catch (error) {
      return { ok: false, reason: reason(error, actor.role) };
    }
  });

export const quoteLockCreateInvoice = createServerFn({ method: "POST" })
  .validator((value: unknown) =>
    z.object({ initData, quoteId, requestId: roomId, idempotencyKey: idem }).parse(value),
  )
  .handler(async ({ data }): Promise<QuoteLockResult> => {
    const actor = viewer(data.initData);
    if (!actor) return { ok: false, reason: "unauthorized" };
    if (actor.role !== "manager") return { ok: false, reason: "forbidden" };
    try {
      const result = await createQuoteStarsInvoice(data.quoteId, actor.id, data.idempotencyKey);
      return { ok: true, quote: result.quote, viewer: "manager", replayed: result.replayed };
    } catch (error) {
      if (error instanceof QuoteStarsProviderError)
        return { ok: false, reason: "provider_unavailable" };
      return { ok: false, reason: reason(error) };
    }
  });

export const quoteLockRefund = createServerFn({ method: "POST" })
  .validator((value: unknown) =>
    z.object({ initData, quoteId, requestId: roomId, idempotencyKey: idem }).parse(value),
  )
  .handler(async ({ data }): Promise<QuoteLockResult> => {
    const actor = viewer(data.initData);
    if (!actor) return { ok: false, reason: "unauthorized" };
    if (actor.role !== "manager") return { ok: false, reason: "forbidden" };
    // Money goes back only by the owner's decision, as in every bot refund.
    if (!isOwnerId(actor.id)) return { ok: false, reason: "forbidden" };
    try {
      const result = await refundQuoteStarsPayment(data.quoteId, actor.id, data.idempotencyKey);
      return { ok: true, quote: result.quote, viewer: "manager", replayed: result.replayed };
    } catch (error) {
      if (error instanceof QuoteStarsProviderError)
        return { ok: false, reason: "provider_unavailable" };
      return { ok: false, reason: reason(error) };
    }
  });
