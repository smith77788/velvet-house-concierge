// The AI employee's settings: what the owner switches and writes in the bot
// («⚙️ Настройки → 🤖 ИИ-сотрудник»), stored in the ordinary `settings` table so
// every change is audited and needs no code. Pure parsing lives here; reading
// goes through getSettings() (cached).

export const AI_STAFF_KEYS = {
  enabled: "ai_staff_enabled",
  provider: "ai_staff_provider",
  geminiModels: "ai_staff_gemini_models",
  groqModels: "ai_staff_groq_models",
  claudeModel: "ai_staff_claude_model",
  dailyCalls: "ai_staff_daily_calls",
  name: "ai_staff_name",
  tone: "ai_staff_tone",
  rules: "ai_staff_rules",
  emoji: "ai_staff_emoji",
  modeContent: "ai_staff_mode_content",
  modeReception: "ai_staff_mode_reception",
  modeCashier: "ai_staff_mode_cashier",
  modeCrm: "ai_staff_mode_crm",
  modeDuty: "ai_staff_mode_duty",
  address: "ai_staff_address",
  signature: "ai_staff_signature",
  postTimes: "ai_staff_post_times",
  payDetails: "ai_staff_pay_details",
  payQr: "ai_staff_pay_qr",
  payQrText: "ai_staff_pay_qr_text",
  payPurpose: "ai_staff_pay_purpose",
  depositPercent: "ai_staff_deposit_percent",
  guestHours: "ai_staff_guest_hours",
  reportTime: "ai_staff_report_time",
} as const;

/** Who answers: «auto» tries the free providers in order; a named one goes first. */
export const PROVIDER_CHOICES = ["auto", "gemini", "groq", "openrouter", "claude"] as const;
export type ProviderChoice = (typeof PROVIDER_CHOICES)[number];

export const PROVIDER_LABEL: Record<ProviderChoice, string> = {
  auto: "Авто (бесплатные)",
  gemini: "Google Gemini (бесплатно)",
  groq: "Groq · Llama (бесплатно)",
  openrouter: "OpenRouter (бесплатно)",
  claude: "Claude (платно)",
};

/** Off → hints to a manager → drafts to approve → acts on its own. */
export const ROLE_MODES = ["off", "hints", "draft", "auto"] as const;
export type RoleMode = (typeof ROLE_MODES)[number];
export const ROLE_MODE_LABEL: Record<RoleMode, string> = {
  off: "Выкл",
  hints: "Подсказки",
  draft: "Черновик",
  auto: "Автопилот",
};

export const ROLES = ["content", "reception", "cashier", "crm", "duty"] as const;
export type Role = (typeof ROLES)[number];
export const ROLE_LABEL: Record<Role, string> = {
  content: "📣 Контент",
  reception: "💬 Приёмная",
  cashier: "💳 Касса",
  crm: "🗂 CRM",
  duty: "🛎 Дежурный",
};
const ROLE_KEY: Record<Role, string> = {
  content: AI_STAFF_KEYS.modeContent,
  reception: AI_STAFF_KEYS.modeReception,
  cashier: AI_STAFF_KEYS.modeCashier,
  crm: AI_STAFF_KEYS.modeCrm,
  duty: AI_STAFF_KEYS.modeDuty,
};
export const roleKey = (r: Role) => ROLE_KEY[r];

/** The modes each role supports today; the rest arrive with later stages. */
export const ROLE_AVAILABLE_MODES: Record<Role, readonly RoleMode[]> = {
  content: ["off", "draft", "auto"],
  reception: ["off", "draft", "auto"],
  cashier: ["off", "draft", "auto"],
  crm: ["off", "auto"],
  duty: ["off", "auto"],
};

export const TONES = ["reserved", "warm", "business"] as const;
export type Tone = (typeof TONES)[number];
export const TONE_LABEL: Record<Tone, string> = {
  reserved: "сдержанный",
  warm: "тёплый",
  business: "деловой",
};
export const TONE_PROMPT: Record<Tone, string> = {
  reserved: "сдержанно и элегантно, без панибратства, коротко",
  warm: "тепло и дружелюбно, но с достоинством, без фамильярности",
  business: "по-деловому, чётко и вежливо, без лишних эмоций",
};

export const ADDRESSES = ["ty", "vy"] as const;
export type Address = (typeof ADDRESSES)[number];
export const ADDRESS_LABEL: Record<Address, string> = { ty: "на «ты»", vy: "на «вы»" };

// Guests are active around the clock, most of all at night: posts are spread
// over the day with a late-night one.
export const DEFAULT_POST_TIMES = ["01:00", "13:00", "19:00", "22:30"];

/** When the duty officer may write to guests, Moscow hours [from, to), wrapping midnight. */
export const DEFAULT_GUEST_HOURS: [number, number] = [0, 24];
export const DEFAULT_REPORT_TIME = "18:00";

/** «18-05», «18:00–05:00» → [18, 5]; anything else → the default. «0-24» = always. */
export function parseGuestHours(raw: string | undefined): [number, number] {
  const m = (raw ?? "").match(/^\s*(\d{1,2})(?::00)?\s*[-–—]\s*(\d{1,2})(?::00)?\s*$/);
  if (!m) return DEFAULT_GUEST_HOURS;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return a <= 24 && b <= 24 && a !== b ? [a % 24, b === 24 ? 24 : b] : DEFAULT_GUEST_HOURS;
}

/** Whether a Moscow hour falls into [from, to), across midnight too. */
export function inHours(hour: number, [from, to]: [number, number]): boolean {
  if (to === 24 && from === 0) return true;
  return from < to ? hour >= from && hour < to : hour >= from || hour < to;
}

/** «13:00, 22:30» → sorted unique HH:MM (Moscow time), at most 6 a day. */
export function parsePostTimes(raw: string | undefined): string[] {
  if (raw === undefined || !raw.trim()) return DEFAULT_POST_TIMES;
  if (raw.trim() === "0") return [];
  const out = new Set<string>();
  for (const m of raw.matchAll(/(\d{1,2})[:.](\d{2})/g)) {
    const h = Number(m[1]);
    const min = Number(m[2]);
    if (h < 24 && min < 60)
      out.add(`${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`);
  }
  return [...out].sort().slice(0, 6);
}

export type AiStaffSettings = {
  enabled: boolean;
  provider: ProviderChoice;
  geminiModels: string[];
  groqModels: string[];
  claudeModel: string;
  /** Requests a day across all providers; 0 = no limit. */
  dailyCalls: number;
  name: string;
  tone: Tone;
  rules: string;
  emoji: boolean;
  address: Address;
  /** The closing line under every post; empty = «<brand> · 18+». */
  signature: string;
  /** Autopilot publishing times, HH:MM Moscow. */
  postTimes: string[];
  /** What the cashier sends a guest to pay: the owner's details and terms, verbatim. */
  payDetails: string;
  /** Telegram file_id of the payment QR code the owner sent; empty = none. */
  payQr: string;
  /** What the QR code holds, read from the picture; the guest can copy it. */
  payQrText: string;
  /** The payment purpose («назначение платежа») the guest must type. */
  payPurpose: string;
  /** Prepayment share of the estimated price, 1–99; 0 = the whole amount. */
  depositPercent: number;
  /** Moscow hours when the duty officer may write to guests first. */
  guestHours: [number, number];
  /** The daily report, HH:MM Moscow; empty = none. */
  reportTime: string;
  modes: Record<Role, RoleMode>;
};

// Gemini 2.0 Flash was shut down on 1 June 2026 and 2.5 is closed to new
// projects; if these go too, the provider's own model list is consulted.
export const DEFAULT_GEMINI_MODELS = [
  "gemini-3.8-flash",
  "gemini-3.5-flash-lite",
  "gemini-flash-latest",
];
export const DEFAULT_GROQ_MODELS = ["llama-3.3-70b-versatile"];
export const DEFAULT_CLAUDE_MODEL = "claude-opus-5-5";
export const DEFAULT_DAILY_CALLS = 500;
export const DEFAULT_NAME = "Ева";

const list = (raw: string | undefined, fallback: string[]) => {
  const v = (raw ?? "")
    .split(/[,;\n]+/)
    .map((m) => m.trim())
    .filter((m) => /^[\w.:/-]{2,80}$/.test(m));
  return v.length ? v : fallback;
};

const pick = <T extends string>(raw: string | undefined, allowed: readonly T[], def: T): T => {
  const v = (raw ?? "").trim().toLowerCase() as T;
  return allowed.includes(v) ? v : def;
};

export function parseAiStaffSettings(raw: Record<string, string | undefined>): AiStaffSettings {
  const modes = Object.fromEntries(
    ROLES.map((r) => {
      const def: RoleMode = r === "content" ? "draft" : "off";
      const m = pick(raw[ROLE_KEY[r]], ROLE_MODES, def);
      // A mode the role cannot do yet falls back to the safest one it can.
      return [r, ROLE_AVAILABLE_MODES[r].includes(m) ? m : def];
    }),
  ) as Record<Role, RoleMode>;
  const calls = Number((raw[AI_STAFF_KEYS.dailyCalls] ?? "").trim());
  return {
    enabled: (raw[AI_STAFF_KEYS.enabled] ?? "1").trim() !== "0",
    provider: pick(raw[AI_STAFF_KEYS.provider], PROVIDER_CHOICES, "auto"),
    geminiModels: list(raw[AI_STAFF_KEYS.geminiModels], DEFAULT_GEMINI_MODELS),
    groqModels: list(raw[AI_STAFF_KEYS.groqModels], DEFAULT_GROQ_MODELS),
    claudeModel: list(raw[AI_STAFF_KEYS.claudeModel], [DEFAULT_CLAUDE_MODEL])[0],
    dailyCalls:
      Number.isFinite(calls) && calls >= 0 && (raw[AI_STAFF_KEYS.dailyCalls] ?? "").trim() !== ""
        ? Math.floor(calls)
        : DEFAULT_DAILY_CALLS,
    name: (raw[AI_STAFF_KEYS.name] ?? "").trim().slice(0, 40) || DEFAULT_NAME,
    tone: pick(raw[AI_STAFF_KEYS.tone], TONES, "reserved"),
    rules: (raw[AI_STAFF_KEYS.rules] ?? "").trim().slice(0, 2000),
    emoji: (raw[AI_STAFF_KEYS.emoji] ?? "1").trim() !== "0",
    address: pick(raw[AI_STAFF_KEYS.address], ADDRESSES, "ty"),
    signature: (raw[AI_STAFF_KEYS.signature] ?? "").trim().slice(0, 80),
    postTimes: parsePostTimes(raw[AI_STAFF_KEYS.postTimes]),
    payDetails: (raw[AI_STAFF_KEYS.payDetails] ?? "").trim().slice(0, 1500),
    payQr: (raw[AI_STAFF_KEYS.payQr] ?? "").trim().slice(0, 300),
    payQrText: (raw[AI_STAFF_KEYS.payQrText] ?? "").trim().slice(0, 2000),
    payPurpose: (raw[AI_STAFF_KEYS.payPurpose] ?? "").trim().slice(0, 210),
    depositPercent: (() => {
      const n = Number((raw[AI_STAFF_KEYS.depositPercent] ?? "").replace("%", "").trim());
      return Number.isFinite(n) && n > 0 && n < 100 ? Math.round(n) : 0;
    })(),
    guestHours: parseGuestHours(raw[AI_STAFF_KEYS.guestHours]),
    reportTime:
      (raw[AI_STAFF_KEYS.reportTime] ?? "").trim() === "0"
        ? ""
        : (parsePostTimes(raw[AI_STAFF_KEYS.reportTime] || DEFAULT_REPORT_TIME)[0] ??
          DEFAULT_REPORT_TIME),
    modes,
  };
}

/** The next value in a cycle (for one-tap buttons). */
export function nextIn<T>(values: readonly T[], current: T): T {
  const i = values.indexOf(current);
  return values[(i + 1) % values.length];
}

export async function readAiStaffSettings(): Promise<AiStaffSettings> {
  const { getSettings } = await import("../db");
  const raw = await getSettings().catch(() => ({}) as Record<string, string>);
  return parseAiStaffSettings(raw);
}

/** The cashier has something to send: details text, a QR code, or both. */
export const hasPayment = (s: Pick<AiStaffSettings, "payDetails" | "payQr">) =>
  !!(s.payDetails || s.payQr);
