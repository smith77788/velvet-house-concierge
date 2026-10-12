import crypto from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Automatic crypto payments (NOWPayments) against a real Postgres, with the
// provider and the Telegram API faked. Uses its own database "<name>_crypto".

const BASE = process.env.TEST_DATABASE_URL;
const SECRET = "ipn-secret";
const GUEST = 7001;
const DAY = 86_400_000;

function sign(body: Record<string, unknown>): string {
  const sorted = Object.fromEntries(
    Object.keys(body)
      .sort()
      .map((k) => [k, body[k]]),
  );
  return crypto.createHmac("sha512", SECRET).update(JSON.stringify(sorted)).digest("hex");
}

describe.skipIf(!BASE)("automatic crypto payments (real DB)", () => {
  let pay: typeof import("./crypto-pay");
  let sql: typeof import("./db").sql;
  const invoices: Record<string, unknown>[] = [];
  const telegram: string[] = [];

  beforeAll(async () => {
    const url = new URL(BASE!);
    const name = `${url.pathname.slice(1) || "postgres"}_crypto`;
    const postgres = (await import("postgres")).default;
    const admin = postgres(BASE!, { max: 1, onnotice: () => {} });
    const [exists] = await admin`SELECT 1 FROM pg_database WHERE datname = ${name}`;
    if (!exists) await admin.unsafe(`CREATE DATABASE "${name}"`);
    await admin.end();
    url.pathname = `/${name}`;

    process.env.DATABASE_URL = url.toString();
    process.env.ADMIN_IDS = "1";
    process.env.BOT_TOKEN = "123:fake";
    process.env.NOWPAYMENTS_API_KEY = "key";
    process.env.NOWPAYMENTS_IPN_SECRET = SECRET;
    process.env.WEBAPP_URL = "https://app.example.com";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (u: string, init?: { body?: string }) => {
        const body = JSON.parse(init?.body ?? "{}") as Record<string, unknown>;
        if (String(u).includes("nowpayments")) {
          invoices.push(body);
          return new Response(
            JSON.stringify({
              id: `inv${invoices.length}`,
              invoice_url: "https://nowpayments.io/payment/?iid=1",
            }),
            { status: 200 },
          );
        }
        telegram.push(String(body.text ?? ""));
        return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), {
          status: 200,
        });
      }),
    );
    ({ sql } = await import("./db"));
    await sql()`DROP TABLE IF EXISTS club_crypto_invoices, club_access_log, club_payments, club_access, settings CASCADE`;
    const db = await import("./db");
    pay = await import("./crypto-pay");
    await (await import("./club")).ensureClubSchema();
    await db.setSetting("club_price_usd_all_month", "120");
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await sql().end();
  });

  async function orderId(): Promise<string> {
    const [row] = await sql()<{ id: string }[]>`
      SELECT id FROM club_crypto_invoices ORDER BY created_at DESC LIMIT 1`;
    return row.id;
  }

  const ipn = (body: Record<string, unknown>, sig = sign(body)) =>
    pay.handleCryptoIpn(JSON.stringify(body), sig);

  async function daysLeft(): Promise<number | null> {
    const [row] = await sql()<{ expires_at: Date }[]>`
      SELECT expires_at FROM club_access WHERE tg_user_id = ${GUEST} AND scope = 'all'`;
    return row ? (new Date(row.expires_at).getTime() - Date.now()) / DAY : null;
  }

  it("creates one invoice at the dollar price and reuses it on a retry", async () => {
    const { getPlan } = await import("./club");
    const plan = getPlan("month")!;
    const a = await pay.createCryptoInvoice({ userId: GUEST, plan, scope: "all" });
    const b = await pay.createCryptoInvoice({ userId: GUEST, plan, scope: "all" });
    expect(a).toMatchObject({ ok: true, usd: 120 });
    expect(b).toMatchObject({ ok: true });
    expect(invoices).toHaveLength(1);
    expect(invoices[0]).toMatchObject({
      price_amount: 120,
      price_currency: "usd",
      ipn_callback_url: "https://app.example.com/api/pay/nowpayments",
    });
    const year = await pay.createCryptoInvoice({
      userId: GUEST,
      plan: getPlan("year")!,
      scope: "all",
    });
    expect(year).toEqual({ ok: false, reason: "no_price" });
  });

  it("rejects a forged webhook and an underpaid invoice", async () => {
    const id = await orderId();
    const body = {
      payment_id: 55,
      payment_status: "finished",
      order_id: id,
      price_amount: 120,
      price_currency: "usd",
      pay_currency: "usdttrc20",
    };
    expect(await ipn(body, "0".repeat(128))).toBe("bad_signature");
    expect(await ipn({ ...body, price_amount: 1 })).toBe("ignored");
    expect(await daysLeft()).toBeNull();
  });

  it("does not open access while the payment is still waiting or partial", async () => {
    const id = await orderId();
    const base = { payment_id: 56, order_id: id, price_amount: 120, price_currency: "usd" };
    expect(await ipn({ ...base, payment_status: "waiting" })).toBe("ignored");
    expect(await ipn({ ...base, payment_status: "partially_paid", actually_paid: 50 })).toBe(
      "ignored",
    );
    expect(await daysLeft()).toBeNull();
    expect(telegram.some((t) => t.includes("не полностью"))).toBe(true);
  });

  it("opens access once on a confirmed payment, however often the webhook repeats", async () => {
    const id = await orderId();
    const body = {
      payment_id: 57,
      payment_status: "confirmed",
      order_id: id,
      price_amount: 120,
      price_currency: "usd",
      pay_currency: "btc",
    };
    expect(await ipn(body)).toBe("granted");
    expect(await ipn({ ...body, payment_status: "finished" })).toBe("duplicate");
    const left = await daysLeft();
    expect(left).toBeGreaterThan(29.9);
    expect(left).toBeLessThan(30.1);
    const [p] = await sql()<{ provider: string; amount: string; stars: number }[]>`
      SELECT provider, amount, stars FROM club_payments WHERE charge_id = 'np:57'`;
    expect(p).toEqual({ provider: "nowpayments", amount: "120 $ · BTC", stars: 0 });
    expect(telegram.some((t) => t.includes("подтверждена автоматически"))).toBe(true);
  });

  it("answers the provider: 401 for a bad signature, 200 otherwise", async () => {
    const bad = await pay.cryptoIpnResponse(
      new Request("https://x/api/pay/nowpayments", {
        method: "POST",
        body: JSON.stringify({ order_id: "x" }),
        headers: { "x-nowpayments-sig": "f".repeat(128) },
      }),
    );
    expect(bad.status).toBe(401);
    const body = { order_id: crypto.randomUUID(), payment_status: "finished" };
    const ok = await pay.cryptoIpnResponse(
      new Request("https://x/api/pay/nowpayments", {
        method: "POST",
        body: JSON.stringify(body),
        headers: { "x-nowpayments-sig": sign(body) },
      }),
    );
    expect(ok.status).toBe(200);
  });
});
