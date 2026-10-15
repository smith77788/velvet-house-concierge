import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { hasPerm, isAdminUser, resolveUser } from "@/server/telegram-auth";
import {
  completeQuoteRefund,
  createQuoteLock,
  getQuoteLock,
  QuoteLockError,
  recordQuotePayment,
  requestQuotePayment,
  startQuoteRefund,
  type QuoteLine,
  type QuoteLockView,
} from "@/server/quote-lock";

const initData = z.string().max(16_384).default("");
const roomId = z.string().uuid();
const quoteId = z.string().uuid();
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
        | "refund_reference_required";
    };

function viewer(init: string): { id: number; role: "client" | "manager" } | null {
  const user = resolveUser(init);
  if (!user) return null;
  return {
    id: user.id,
    role: isAdminUser(user) && hasPerm(user.id, "leads") ? "manager" : "client",
  };
}

function reason(error: unknown): Extract<QuoteLockResult, { ok: false }>["reason"] {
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
  };
  return map[error.code];
}

const quoteInput = z.object({
  requestId: roomId,
  idempotencyKey: idem,
  lines: z.array(line).min(1).max(8),
  amountMinor: z.number().int().positive().safe(),
  currency: z.string().trim().length(3),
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
      return { ok: false, reason: reason(error) };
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
          validUntil: data.validUntil,
        },
        data.idempotencyKey,
      );
      return { ok: true, quote: result.quote, viewer: "manager", replayed: result.replayed };
    } catch (error) {
      return { ok: false, reason: reason(error) };
    }
  });

export const quoteLockRequestPayment = createServerFn({ method: "POST" })
  .validator((value: unknown) =>
    z.object({ initData, quoteId, idempotencyKey: idem, requestId: roomId }).parse(value),
  )
  .handler(async ({ data }): Promise<QuoteLockResult> => {
    const actor = viewer(data.initData);
    if (!actor) return { ok: false, reason: "unauthorized" };
    try {
      const result = await requestQuotePayment(data.quoteId, actor.id, data.idempotencyKey);
      return { ok: true, quote: result.quote, viewer: actor.role, replayed: result.replayed };
    } catch (error) {
      return { ok: false, reason: reason(error) };
    }
  });

export const quoteLockRecordPayment = createServerFn({ method: "POST" })
  .validator((value: unknown) =>
    z
      .object({
        initData,
        quoteId,
        requestId: roomId,
        idempotencyKey: idem,
        paymentReference: z.string().trim().min(1).max(160),
      })
      .parse(value),
  )
  .handler(async ({ data }): Promise<QuoteLockResult> => {
    const actor = viewer(data.initData);
    if (!actor) return { ok: false, reason: "unauthorized" };
    if (actor.role !== "manager") return { ok: false, reason: "forbidden" };
    try {
      const result = await recordQuotePayment(
        data.quoteId,
        actor.id,
        data.paymentReference,
        data.idempotencyKey,
      );
      return { ok: true, quote: result.quote, viewer: "manager", replayed: result.replayed };
    } catch (error) {
      return { ok: false, reason: reason(error) };
    }
  });

export const quoteLockStartRefund = createServerFn({ method: "POST" })
  .validator((value: unknown) =>
    z.object({ initData, quoteId, requestId: roomId, idempotencyKey: idem }).parse(value),
  )
  .handler(async ({ data }): Promise<QuoteLockResult> => {
    const actor = viewer(data.initData);
    if (!actor) return { ok: false, reason: "unauthorized" };
    if (actor.role !== "manager") return { ok: false, reason: "forbidden" };
    // Refund initiation is intentionally kept separate from the external
    // provider call. The provider's reference is required before the durable
    // state can become refunded.
    try {
      const result = await startQuoteRefund(data.quoteId, actor.id, data.idempotencyKey);
      return { ok: true, quote: result.quote, viewer: "manager", replayed: result.replayed };
    } catch (error) {
      return { ok: false, reason: reason(error) };
    }
  });

export const quoteLockCompleteRefund = createServerFn({ method: "POST" })
  .validator((value: unknown) =>
    z
      .object({
        initData,
        quoteId,
        requestId: roomId,
        idempotencyKey: idem,
        refundReference: z.string().trim().min(1).max(160),
      })
      .parse(value),
  )
  .handler(async ({ data }): Promise<QuoteLockResult> => {
    const actor = viewer(data.initData);
    if (!actor) return { ok: false, reason: "unauthorized" };
    if (actor.role !== "manager") return { ok: false, reason: "forbidden" };
    try {
      const result = await completeQuoteRefund(
        data.quoteId,
        actor.id,
        data.refundReference,
        data.idempotencyKey,
      );
      return { ok: true, quote: result.quote, viewer: "manager", replayed: result.replayed };
    } catch (error) {
      return { ok: false, reason: reason(error) };
    }
  });
