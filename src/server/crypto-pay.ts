import crypto from "node:crypto";
import { readBoundedResponse } from "./bounded-response";
import { Api, InlineKeyboard } from "grammy";
import { dbAvailable, getSettings, sql } from "./db";
import {
  CLUB_PLANS,
  copyForeverPrices,
  ensureClubSchema,
  fmtUsd,
  getPlan,
  recordPayment,
  scopeLabel,
  untilText,
  usdPrice,
  type AccessScope,
  type ClubPlan,
} from "./club";
import { escapeHtml, notifyAdmins } from "./inquiry";
import { logClubHistory } from "./club-history";
import { sendToGuest } from "./guest-message";
import { withDistributedJobLock } from "./distributed-job-lock";
import { noteJob } from "./job-health";

// Automatic crypto payments for the closed catalogue through NOWPayments.
// The guest pays an invoice on the provider's page in USDT, USDC, BTC, ETH or
// another coin; the provider calls our webhook (IPN) once the payment is
// confirmed, and access opens without a manager. Prices are the dollar prices
// from admin settings (club_price_usd_*). Off until both keys are set:
// NOWPAYMENTS_API_KEY and NOWPAYMENTS_IPN_SECRET.

const API = "https://api.nowpayments.io/v1";
export const CRYPTO_IPN_PATH = "/api/pay/nowpayments";

/** Statuses after which the coins are on the blockchain and the access can open. */
const PAID_STATUSES = new Set(["confirmed", "finished"]);

function apiKey(): string {
  return process.env.NOWPAYMENTS_API_KEY?.trim() ?? "";
}

function ipnSecret(): string {
  return process.env.NOWPAYMENTS_IPN_SECRET?.trim() ?? "";
}

/** Public https origin the provider calls back and returns the guest to. */
export function publicOrigin(): string | null {
  for (const raw of [process.env.PUBLIC_URL, process.env.SITE_URL, process.env.WEBAPP_URL]) {
    try {
      const u = new URL(raw?.trim() ?? "");
      if (u.protocol === "https:") return u.origin;
    } catch {
      // not set or not a URL: try the next one
    }
  }
  return null;
}

export function cryptoPayEnabled(): boolean {
  return !!apiKey() && !!ipnSecret() && !!publicOrigin() && dbAvailable();
}

let _schema: Promise<void> | null = null;

function ensureCryptoSchema(): Promise<void> {
  if (!_schema) {
    _schema = (async () => {
      await ensureClubSchema();
      const s = sql();
      await s`
        CREATE TABLE IF NOT EXISTS club_crypto_invoices (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          tg_user_id BIGINT NOT NULL,
          tg_username TEXT,
          plan TEXT NOT NULL,
          scope TEXT NOT NULL,
          price_usd NUMERIC(12, 2) NOT NULL,
          invoice_id TEXT,
          invoice_url TEXT,
          status TEXT NOT NULL DEFAULT 'new',
          payment_id TEXT,
          pay_currency TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`CREATE INDEX IF NOT EXISTS idx_club_crypto_invoices_user ON club_crypto_invoices(tg_user_id, created_at DESC)`;
    })().catch((e) => {
      _schema = null;
      throw e;
    });
  }
  return _schema;
}

/** Dollar prices for the plans of one scope; empty when automatic payment is off. */
export async function cryptoPrices(scope: AccessScope): Promise<Record<string, number>> {
  if (!cryptoPayEnabled()) return {};
  await copyForeverPrices();
  const settings = await getSettings();
  const out: Record<string, number> = {};
  for (const plan of CLUB_PLANS) {
    const usd = usdPrice(plan, scope, settings);
    if (usd) out[plan.id] = usd;
  }
  return out;
}

export type CryptoInvoiceResult =
  | { ok: true; url: string; usd: number }
  | { ok: false; reason: "disabled" | "no_price" | "failed" };

/**
 * An invoice on the provider's page for this guest, plan and scope. An unpaid
 * invoice from the last 12 hours at the same price is reused, so a double tap
 * or a retry never produces two bills.
 */
export async function createCryptoInvoice(input: {
  userId: number;
  username?: string | null;
  plan: ClubPlan;
  scope: AccessScope;
}): Promise<CryptoInvoiceResult> {
  const origin = publicOrigin();
  if (!cryptoPayEnabled() || !origin) return { ok: false, reason: "disabled" };
  const usd = usdPrice(input.plan, input.scope, await getSettings());
  if (!usd) return { ok: false, reason: "no_price" };
  await ensureCryptoSchema();
  const s = sql();
  const [reuse] = await s<{ invoice_url: string }[]>`
    SELECT invoice_url FROM club_crypto_invoices
    WHERE tg_user_id = ${input.userId} AND plan = ${input.plan.id} AND scope = ${input.scope}
      AND price_usd = ${usd} AND status = 'new' AND invoice_url IS NOT NULL
      AND created_at > now() - interval '12 hours'
    ORDER BY created_at DESC LIMIT 1`;
  if (reuse) return { ok: true, url: reuse.invoice_url, usd };
  const [row] = await s<{ id: string }[]>`
    INSERT INTO club_crypto_invoices ${s({
      tg_user_id: input.userId,
      tg_username: input.username ?? null,
      plan: input.plan.id,
      scope: input.scope,
      price_usd: usd,
    })}
    RETURNING id`;
  try {
    const res = await fetch(`${API}/invoice`, {
      method: "POST",
      signal: AbortSignal.timeout(15_000),
      headers: { "x-api-key": apiKey(), "content-type": "application/json" },
      body: JSON.stringify({
        price_amount: usd,
        price_currency: "usd",
        order_id: row.id,
        order_description:
          `Закрытый каталог: ${scopeLabel(input.scope)}, ${input.plan.label}. ` +
          "Только просмотр анкет, 18+.",
        ipn_callback_url: `${origin}${CRYPTO_IPN_PATH}`,
        success_url: `${origin}/premium?paid=crypto`,
        cancel_url: `${origin}/premium`,
      }),
    });
    const j = (await res.json().catch(() => ({}))) as {
      id?: string | number;
      invoice_url?: string;
    };
    if (!res.ok || !j.invoice_url || !/^https:\/\//.test(j.invoice_url)) {
      throw new Error(`HTTP ${res.status}`);
    }
    await s`
      UPDATE club_crypto_invoices
      SET invoice_id = ${String(j.id ?? "")}, invoice_url = ${j.invoice_url}, updated_at = now()
      WHERE id = ${row.id}`;
    return { ok: true, url: j.invoice_url, usd };
  } catch (e) {
    console.error("[crypto-pay] invoice not created:", (e as Error).message);
    await s`UPDATE club_crypto_invoices SET status = 'failed', updated_at = now() WHERE id = ${row.id}`;
    return { ok: false, reason: "failed" };
  }
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") {
    return Object.fromEntries(
      Object.keys(v as Record<string, unknown>)
        .sort()
        .map((k) => [k, sortKeys((v as Record<string, unknown>)[k])]),
    );
  }
  return v;
}

/** NOWPayments signs HMAC-SHA512 over the JSON body with keys sorted. */
export function verifyIpnSignature(body: unknown, signature: string, secret: string): boolean {
  if (!secret || !/^[0-9a-f]{128}$/i.test(signature)) return false;
  const expected = crypto
    .createHmac("sha512", secret)
    .update(JSON.stringify(sortKeys(body)))
    .digest("hex");
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature.toLowerCase()));
}

type Ipn = {
  payment_id?: string | number;
  payment_status?: string;
  order_id?: string;
  price_amount?: string | number;
  price_currency?: string;
  pay_currency?: string;
  actually_paid?: string | number;
  pay_amount?: string | number;
};

type InvoiceRow = {
  id: string;
  tg_user_id: string;
  tg_username: string | null;
  plan: string;
  scope: string;
  price_usd: string;
  status: string;
};

export type IpnOutcome = "bad_signature" | "unknown_order" | "ignored" | "granted" | "duplicate";

export function isReconciliationPayloadBound(
  payload: { payment_id?: string | number; order_id?: string },
  paymentId: string,
  orderId: string,
): boolean {
  return (
    String(payload.payment_id ?? "") === paymentId &&
    (!payload.order_id || payload.order_id === orderId)
  );
}

/** Validate the provider's fiat amount before an invoice can become paid. */
export function isCryptoPaymentAmountValid(
  body: Pick<Ipn, "price_amount" | "price_currency">,
  expectedUsd: number,
): boolean {
  const amount = Number(body.price_amount);
  return (
    body.price_currency?.toLowerCase() === "usd" &&
    Number.isFinite(amount) &&
    Number.isFinite(expectedUsd) &&
    expectedUsd > 0 &&
    amount >= expectedUsd - 0.005
  );
}

/** Handle one webhook call; access opens once per payment however often it is resent. */
export async function handleCryptoIpn(rawBody: string, signature: string): Promise<IpnOutcome> {
  let body: Ipn;
  try {
    body = JSON.parse(rawBody) as Ipn;
  } catch {
    return "bad_signature";
  }
  if (!verifyIpnSignature(body, signature, ipnSecret())) return "bad_signature";
  return processCryptoIpn(body);
}

async function processCryptoIpn(body: Ipn): Promise<IpnOutcome> {
  const orderId = String(body.order_id ?? "");
  if (!/^[0-9a-f-]{36}$/.test(orderId)) return "unknown_order";
  await ensureCryptoSchema();
  const s = sql();
  const [inv] = await s<InvoiceRow[]>`
    SELECT id, tg_user_id, tg_username, plan, scope, price_usd, status
    FROM club_crypto_invoices WHERE id = ${orderId}`;
  if (!inv) return "unknown_order";
  const status = String(body.payment_status ?? "");
  const paymentId = String(body.payment_id ?? "").slice(0, 64);
  const coin = String(body.pay_currency ?? "")
    .toUpperCase()
    .slice(0, 20);
  const prev = inv.status;
  const plan = getPlan(inv.plan);
  const usd = Number(inv.price_usd);
  // Never persist a terminal-looking status for an underpaid or malformed
  // webhook. Otherwise a later valid retry could be mistaken for a duplicate.
  if (PAID_STATUSES.has(status) && !isCryptoPaymentAmountValid(body, usd)) {
    console.error("[crypto-pay] amount mismatch for order", inv.id);
    return "ignored";
  }
  if (status && status !== prev && prev !== "paid") {
    await s`
      UPDATE club_crypto_invoices
      SET status = ${status.slice(0, 32)}, payment_id = ${paymentId || null},
          pay_currency = ${coin || null}, updated_at = now()
      WHERE id = ${inv.id} AND status <> 'paid'`;
  }
  const userId = Number(inv.tg_user_id);
  const who = inv.tg_username ? "@" + escapeHtml(inv.tg_username) : String(userId);
  const what = `${escapeHtml(scopeLabel(inv.scope))} · ${escapeHtml(plan?.label ?? inv.plan)}`;

  if (status === "partially_paid" && prev !== "partially_paid") {
    await notifyAdmins(
      [
        "⚠️ <b>Криптооплата пришла не полностью</b>",
        `От: ${who} (<code>${userId}</code>) · ${what}`,
        `Счёт: ${fmtUsd(usd)} $ · оплачено ${escapeHtml(String(body.actually_paid ?? "?"))} ${escapeHtml(coin)}`,
        "Доступ не выдан. Свяжитесь с клиентом: доплата или /grant вручную.",
      ].join("\n"),
    );
    await guestMessage(
      userId,
      "⚠️ Оплата пришла не полностью, поэтому доступ пока не открыт. Менеджер уже видит " +
        "платёж и свяжется с вами.",
    );
    return "ignored";
  }
  if (!PAID_STATUSES.has(status) || !plan || !paymentId) return "ignored";
  const amount = `${fmtUsd(usd)} $ · ${coin || "crypto"}`;
  const res = await recordPayment({
    userId,
    username: inv.tg_username,
    plan,
    scope: inv.scope,
    stars: 0,
    chargeId: `np:${paymentId}`,
    provider: "nowpayments",
    amount,
  });
  await s`UPDATE club_crypto_invoices SET status = 'paid', updated_at = now() WHERE id = ${inv.id}`;
  if (res.duplicate || !res.expiresAt) return "duplicate";
  const until = untilText(res.expiresAt);
  await guestMessage(
    userId,
    `✅ Оплата получена (${escapeHtml(amount)}). Закрытый каталог открыт: ${what}, ` +
      `<b>${until}</b>.`,
    true,
  );
  await notifyAdmins(
    [
      "💰 <b>Криптооплата подтверждена автоматически</b>",
      `От: ${who} (<code>${userId}</code>) · ${what}`,
      `Сумма: ${escapeHtml(amount)} · доступ ${until}`,
      `Код оплаты: <code>np:${escapeHtml(paymentId)}</code>`,
    ].join("\n"),
  );
  await logClubHistory(
    { id: userId, username: inv.tg_username ?? undefined },
    "club_paid",
    `Оплата закрытого каталога криптой: ${scopeLabel(inv.scope)} · ${plan.label}, ${amount}`,
    "NOWPayments",
  ).catch(() => {});
  return "granted";
}

type ReconciliationPayload = Ipn & { payment_id: string | number };

export type CryptoReconciliationResult = {
  checked: number;
  granted: number;
  duplicates: number;
  ignored: number;
  failed: number;
};

/**
 * Re-check payments whose signed IPN already stored a payment_id but whose
 * final callback may have been lost. The provider response is authenticated
 * by the API key and is still bound to our saved payment/order identifiers.
 */
export async function reconcileKnownCryptoPayments(
  limit = 20,
): Promise<CryptoReconciliationResult> {
  const empty: CryptoReconciliationResult = {
    checked: 0,
    granted: 0,
    duplicates: 0,
    ignored: 0,
    failed: 0,
  };
  if (!cryptoPayEnabled() || !Number.isSafeInteger(limit) || limit <= 0) return empty;
  await ensureCryptoSchema();
  const s = sql();
  const rows = await s<(InvoiceRow & { payment_id: string })[]>`
    SELECT id, tg_user_id, tg_username, plan, scope, price_usd, status, payment_id
    FROM club_crypto_invoices
    WHERE payment_id IS NOT NULL AND status <> 'paid'
      AND updated_at > now() - interval '48 hours'
    ORDER BY updated_at ASC
    LIMIT ${Math.min(limit, 100)}`;
  for (const invoice of rows) {
    empty.checked++;
    try {
      const response = await fetch(`${API}/payment/${encodeURIComponent(invoice.payment_id)}`, {
        headers: { "x-api-key": apiKey() },
        signal: AbortSignal.timeout(15_000),
      });
      const payload = (await response.json().catch(() => ({}))) as ReconciliationPayload;
      if (!response.ok || !isReconciliationPayloadBound(payload, invoice.payment_id, invoice.id)) {
        empty.failed++;
        continue;
      }
      const outcome = await processCryptoIpn({
        ...payload,
        order_id: invoice.id,
        payment_id: invoice.payment_id,
      });
      if (outcome === "granted") empty.granted++;
      else if (outcome === "duplicate") empty.duplicates++;
      else empty.ignored++;
    } catch (error) {
      empty.failed++;
      console.error("[crypto-pay] reconciliation failed:", error);
    }
  }
  return empty;
}

let reconciliationTimer: ReturnType<typeof setInterval> | undefined;

/** Poll known payment IDs as a backstop for lost IPNs. */
export function startCryptoReconciliation(): void {
  if (reconciliationTimer || !cryptoPayEnabled()) return;
  const run = () =>
    withDistributedJobLock("job:crypto-reconciliation", reconcileKnownCryptoPayments)
      .then((result) => {
        if (result.acquired) noteJob("crypto-reconciliation");
        if (result.acquired && result.value.checked > 0) {
          console.log(
            `[crypto-pay] reconciliation checked ${result.value.checked}: ` +
              `${result.value.granted} granted, ${result.value.failed} failed`,
          );
        }
      })
      .catch((error) => {
        noteJob("crypto-reconciliation", error);
        console.error("[crypto-pay] reconciliation pass failed:", error);
      });
  setTimeout(run, 2 * 60_000).unref?.();
  reconciliationTimer = setInterval(run, 5 * 60_000);
  reconciliationTimer.unref?.();
}

async function guestMessage(userId: number, html: string, openButton = false): Promise<void> {
  const token = process.env.BOT_TOKEN?.trim();
  if (!token) return;
  const origin = publicOrigin();
  const kb =
    openButton && origin
      ? new InlineKeyboard().webApp("Открыть закрытый каталог", `${origin}/premium`)
      : undefined;
  await sendToGuest(new Api(token), userId, html, { parse_mode: "HTML", reply_markup: kb }).catch(
    (e) => console.warn("[crypto-pay] guest not notified:", (e as Error).message),
  );
}

/** POST /api/pay/nowpayments */
export async function cryptoIpnResponse(request: Request): Promise<Response> {
  const body = await readBoundedResponse(request, 64_000);
  if (!body) return new Response("too large", { status: 413 });
  const raw = body.toString("utf8");
  try {
    const outcome = await handleCryptoIpn(raw, request.headers.get("x-nowpayments-sig") ?? "");
    if (outcome === "bad_signature") return new Response("bad signature", { status: 401 });
    return new Response("ok", { status: 200 });
  } catch (e) {
    console.error("[crypto-pay] IPN failed:", e);
    // 500 makes the provider retry later.
    return new Response("error", { status: 500 });
  }
}
