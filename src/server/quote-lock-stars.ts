import crypto from "node:crypto";
import { Api } from "grammy";
import {
  bindQuoteStarsPayment,
  getQuoteStarsPaymentContext,
  markQuoteStarsRefunded,
  QuoteLockError,
  saveQuoteStarsInvoice,
  startQuoteRefund,
  type QuoteLockView,
} from "./quote-lock";
import { dbAvailable } from "./db";

export const QUOTE_STARS_CURRENCY = "XTR" as const;
const PAYLOAD_PREFIX = "ql1";
const PAYLOAD_SIGNATURE_LENGTH = 18;
const MAX_RETRY_ATTEMPTS = 3;

export type QuoteStarsPayload = {
  quoteId: string;
  userId: number;
  stars: number;
  expiresAt: number;
};

export class QuoteStarsProviderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QuoteStarsProviderError";
  }
}

function secret(value = process.env.BOT_TOKEN?.trim()): string {
  if (!value) throw new QuoteStarsProviderError("BOT_TOKEN is not set");
  return value;
}

function signature(body: string, signingSecret: string): string {
  return crypto
    .createHmac("sha256", signingSecret)
    .update(body)
    .digest("base64url")
    .slice(0, PAYLOAD_SIGNATURE_LENGTH);
}

export function encodeQuoteStarsPayload(
  input: QuoteStarsPayload,
  signingSecret = process.env.BOT_TOKEN?.trim() ?? "",
): string {
  if (!signingSecret) throw new QuoteStarsProviderError("BOT_TOKEN is not set");
  const body = [PAYLOAD_PREFIX, input.quoteId, input.userId, input.stars, input.expiresAt].join(
    ":",
  );
  return `${body}:${signature(body, signingSecret)}`;
}

export function parseQuoteStarsPayload(
  value: string,
  signingSecret = process.env.BOT_TOKEN?.trim() ?? "",
): QuoteStarsPayload | null {
  if (!signingSecret || value.length > 128) return null;
  const parts = value.split(":");
  if (parts.length !== 6 || parts[0] !== PAYLOAD_PREFIX) return null;
  const [, quoteId, userRaw, starsRaw, expiresRaw, givenSignature] = parts;
  if (
    !quoteId ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(quoteId) ||
    !/^\d+$/.test(userRaw ?? "") ||
    !/^\d+$/.test(starsRaw ?? "") ||
    !/^\d+$/.test(expiresRaw ?? "") ||
    !givenSignature
  )
    return null;
  const body = parts.slice(0, 5).join(":");
  const expected = signature(body, signingSecret);
  const a = Buffer.from(givenSignature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const userId = Number(userRaw);
  const stars = Number(starsRaw);
  const expiresAt = Number(expiresRaw);
  if (
    !Number.isSafeInteger(userId) ||
    userId < 1 ||
    !Number.isSafeInteger(stars) ||
    stars < 1 ||
    stars > 100_000 ||
    !Number.isSafeInteger(expiresAt) ||
    expiresAt <= 0
  )
    return null;
  return { quoteId, userId, stars, expiresAt };
}

export type QuoteStarsCheckoutProblem = "stale" | "other_account" | "expired" | "amount_changed";

/** Why a Quote Lock invoice can't be paid right now, as a code the bot words in the guest's language. */
export function quoteStarsPreCheckoutProblem(
  value: string,
  fromId: number,
  currency: string,
  totalAmount: number,
  now = Date.now(),
  signingSecret = process.env.BOT_TOKEN?.trim() ?? "",
): QuoteStarsCheckoutProblem | null {
  const payload = parseQuoteStarsPayload(value, signingSecret);
  if (!payload) return "stale";
  if (payload.userId !== fromId) return "other_account";
  if (payload.expiresAt * 1000 <= now) return "expired";
  if (currency !== QUOTE_STARS_CURRENCY || totalAmount !== payload.stars) return "amount_changed";
  return null;
}

const PRE_CHECKOUT_RU: Record<QuoteStarsCheckoutProblem, string> = {
  stale: "Этот счёт устарел. Откройте quote заново.",
  other_account: "Этот счёт выписан на другой аккаунт.",
  expired: "Срок quote истёк. Запросите новый счёт.",
  amount_changed: "Сумма quote изменилась. Запросите новый счёт.",
};

export function quoteStarsPreCheckoutError(
  value: string,
  fromId: number,
  currency: string,
  totalAmount: number,
  now = Date.now(),
  signingSecret = process.env.BOT_TOKEN?.trim() ?? "",
): string | null {
  const problem = quoteStarsPreCheckoutProblem(
    value,
    fromId,
    currency,
    totalAmount,
    now,
    signingSecret,
  );
  return problem ? PRE_CHECKOUT_RU[problem] : null;
}

export async function retryTelegram<T>(operation: () => Promise<T>): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_RETRY_ATTEMPTS; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (attempt === MAX_RETRY_ATTEMPTS) break;
    }
  }
  throw new QuoteStarsProviderError(
    lastError instanceof Error ? lastError.message : "Telegram Stars request failed",
  );
}

function providerApi(): Api {
  return new Api(secret());
}

export async function createQuoteStarsInvoice(
  quoteId: string,
  managerId: number,
  key: string,
): Promise<{ quote: QuoteLockView; replayed: boolean }> {
  if (!dbAvailable()) throw new QuoteLockError("DATABASE_UNAVAILABLE");
  const context = await getQuoteStarsPaymentContext(quoteId, { id: managerId, role: "manager" });
  const stars = context.quote.snapshot.starsAmount;
  if (!stars) throw new QuoteLockError("STARS_AMOUNT_REQUIRED");
  const expiresAt = Date.parse(context.quote.snapshot.validUntil);
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now())
    throw new QuoteLockError("STARS_INVOICE_EXPIRED");
  if (
    context.invoiceLink &&
    context.invoiceExpiresAt &&
    Date.parse(context.invoiceExpiresAt) > Date.now()
  )
    return { quote: context.quote, replayed: true };
  const payload = encodeQuoteStarsPayload({
    quoteId,
    userId: context.payerTgId,
    stars,
    expiresAt: Math.floor(expiresAt / 1000),
  });
  const link = await retryTelegram(() =>
    providerApi().raw.createInvoiceLink({
      title: "Secure quote payment",
      description: "Payment is bound to this immutable quote snapshot.",
      payload,
      currency: QUOTE_STARS_CURRENCY,
      prices: [{ label: "Quote Lock", amount: stars }],
    }),
  );
  return saveQuoteStarsInvoice(
    quoteId,
    managerId,
    { payerTgId: context.payerTgId, payload, link, expiresAt: new Date(expiresAt).toISOString() },
    key,
  );
}

export async function refundQuoteStarsPayment(
  quoteId: string,
  managerId: number,
  key: string,
): Promise<{ quote: QuoteLockView; replayed: boolean }> {
  if (!dbAvailable()) throw new QuoteLockError("DATABASE_UNAVAILABLE");
  const context = await getQuoteStarsPaymentContext(quoteId, { id: managerId, role: "manager" });
  if (!context.chargeId) throw new QuoteLockError("REFUND_UNAVAILABLE");
  if (context.quote.state === "paid") {
    await startQuoteRefund(quoteId, managerId, `${key}:requested`);
  } else if (context.quote.state !== "refund_pending") {
    if (context.quote.state === "refunded") return { quote: context.quote, replayed: true };
    throw new QuoteLockError("INVALID_STATE");
  }
  try {
    await retryTelegram(() =>
      providerApi().raw.refundStarPayment({
        user_id: context.payerTgId,
        telegram_payment_charge_id: context.chargeId!,
      }),
    );
  } catch (error) {
    // Telegram's already-refunded response is a successful money outcome. The
    // durable state is still finalized below; every other error remains retryable.
    if (!/CHARGE_ALREADY_REFUNDED/i.test(String(error))) throw error;
  }
  return markQuoteStarsRefunded(quoteId, managerId, context.chargeId, `${key}:completed`);
}

export async function applyQuoteStarsPayment(
  payloadValue: string,
  fromId: number,
  currency: string,
  totalAmount: number,
  chargeId: string,
): Promise<{ quote: QuoteLockView; replayed: boolean } | null> {
  const payload = parseQuoteStarsPayload(payloadValue);
  if (!payload) return null;
  if (payload.userId !== fromId || payload.expiresAt * 1000 <= Date.now())
    throw new QuoteLockError("QUOTE_EXPIRED");
  if (currency !== QUOTE_STARS_CURRENCY || totalAmount !== payload.stars)
    throw new QuoteLockError("STARS_PAYMENT_MISMATCH");
  return bindQuoteStarsPayment(
    payload.quoteId,
    fromId,
    { currency, totalAmount, chargeId },
    `stars-payment:${chargeId}`,
  );
}

export async function applyQuoteStarsRefundNotice(
  payloadValue: string,
  fromId: number,
  chargeId: string,
): Promise<{ quote: QuoteLockView; replayed: boolean } | null> {
  const payload = parseQuoteStarsPayload(payloadValue);
  if (!payload) return null;
  if (payload.userId !== fromId) throw new QuoteLockError("REFUND_UNAVAILABLE");
  return markQuoteStarsRefunded(payload.quoteId, fromId, chargeId, `stars-refund:${chargeId}`);
}
