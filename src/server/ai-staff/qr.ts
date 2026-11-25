import jsQR from "jsqr";

// The cashier's QR code. The owner sends a picture of the bank's payment QR;
// we read what it holds so the guest can copy it. When it is a Russian bank
// payment string (ST00012, GOST R 56042: the recipient's account and bank), a
// fresh QR is drawn for every guest with the exact amount and the owner's
// payment purpose filled in, so the bank app shows them already typed.

const MAX_SIDE = 1400;

export async function decodeQr(image: Buffer): Promise<string | null> {
  const sharp = (await import("sharp")).default;
  // Full size, then smaller and contrast-normalised copies: large or noisy
  // photos often read better that way.
  const variants: [number, boolean][] = [
    [MAX_SIDE, false],
    [800, false],
    [MAX_SIDE, true],
  ];
  for (const [side, normalise] of variants) {
    try {
      let img = sharp(image)
        .rotate()
        .resize({ width: side, height: side, fit: "inside", withoutEnlargement: true });
      if (normalise) img = img.greyscale().normalise();
      const { data, info } = await img.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      const code = jsQR(new Uint8ClampedArray(data), info.width, info.height);
      const text = code?.data?.trim();
      if (text) return text.slice(0, 2000);
    } catch {
      return null;
    }
  }
  return null;
}

// ── ST00012: «ST00012|Name=…|PersonalAcc=…|BankName=…|BIC=…|CorrespAcc=…» ──

export type BankQr = { header: string; fields: [string, string][] };

export function parseBankQr(text: string): BankQr | null {
  const parts = text.trim().split("|");
  const header = parts[0] ?? "";
  if (!/^ST0001[1-3]$/.test(header)) return null;
  const fields: [string, string][] = [];
  for (const p of parts.slice(1)) {
    const i = p.indexOf("=");
    if (i > 0) fields.push([p.slice(0, i), p.slice(i + 1)]);
  }
  const has = (k: string) => fields.some(([f]) => f === k);
  return has("Name") && has("PersonalAcc") ? { header, fields } : null;
}

export const bankField = (q: BankQr, key: string) =>
  q.fields.find(([k]) => k.toLowerCase() === key.toLowerCase())?.[1] ?? "";

/** The same payment string with the amount (in roubles) and the purpose set. */
export function personalBankQr(q: BankQr, opts: { rub?: number | null; purpose?: string }): string {
  const clean = (v: string) => v.replace(/\s*[|\r\n]+\s*/g, " ").trim();
  const fields = q.fields.filter(([k]) => !/^(sum|purpose)$/i.test(k));
  if (opts.rub && opts.rub > 0) fields.push(["Sum", String(Math.round(opts.rub * 100))]);
  const purpose = clean(opts.purpose ?? "") || clean(bankField(q, "Purpose"));
  if (purpose) fields.push(["Purpose", purpose.slice(0, 210)]);
  return [q.header, ...fields.map(([k, v]) => `${k}=${v}`)].join("|");
}

/** Readable requisites for the message: what the guest may copy by hand. */
export function bankLines(q: BankQr, lang: "ru" | "en"): [string, string][] {
  const label: Record<string, [string, string]> = {
    Name: ["Получатель", "Recipient"],
    PersonalAcc: ["Счёт", "Account"],
    BankName: ["Банк", "Bank"],
    BIC: ["БИК", "BIC"],
    CorrespAcc: ["Корр. счёт", "Corr. account"],
    PayeeINN: ["ИНН", "Tax ID"],
  };
  return Object.keys(label)
    .map((k) => [label[k][lang === "en" ? 1 : 0], bankField(q, k)] as [string, string])
    .filter(([, v]) => v);
}

/** A QR picture (PNG) for a payment string. */
export async function renderQr(text: string): Promise<Buffer> {
  const QRCode = (await import("qrcode")).default;
  return QRCode.toBuffer(text, { type: "png", errorCorrectionLevel: "M", margin: 3, width: 720 });
}
