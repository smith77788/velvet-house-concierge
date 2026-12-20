import { dbAvailable, getSettings, sql } from "./db";
import { addEvent, ensureCrmSchema, upsertTelegramClient, type TgProfile } from "./crm";
import { rememberRelay, storeMessage } from "./dialogs";
import { adminIdsWith } from "./telegram-auth";
import { escapeHtml } from "./html";
import { webAppUrl } from "./webapp-url";
import { noteBotSend } from "./vanish";
import { quietBody } from "./quiet";

// The "smart" layer of the client base: what a client likes (from what they
// viewed, saved and asked about), personal selections a manager sends through
// the bot, responsible managers, answer-speed alerts, out-of-hours replies,
// "time to get in touch" and important-date reminders, and the bot inbox.

// ---------- interests ----------

export type InterestKind = "view" | "favorite" | "inquiry" | "offered";

export async function recordInterest(
  u: TgProfile,
  profileId: string,
  kind: InterestKind,
  via: string | null = null,
): Promise<void> {
  if (!dbAvailable()) return;
  try {
    const clientId = await upsertTelegramClient(u, "приложение");
    // Repeated views of the same profile within an hour count once.
    await sql()`
      INSERT INTO client_interest (client_id, profile_id, kind, via)
      SELECT ${clientId}, id, ${kind}, ${via} FROM profiles p WHERE p.id = ${profileId}
        AND NOT EXISTS (
          SELECT 1 FROM client_interest i
          WHERE i.client_id = ${clientId} AND i.profile_id = p.id AND i.kind = ${kind}
            AND i.created_at > now() - interval '1 hour')`;
    if (via?.startsWith("sel:")) await markSelectionOpened(via.slice(4), clientId, profileId);
  } catch (e) {
    console.error("[crm] interest failed:", e);
  }
}

const WEIGHT: Record<InterestKind, number> = { view: 1, favorite: 3, inquiry: 5, offered: 0 };

export type Taste = {
  signals: number;
  cities: { slug: string; weight: number }[];
  age: { min: number; max: number; avg: number } | null;
  languages: string[];
  interests: string[];
  heightAvg: number | null;
  /** Profiles the client already viewed, saved or asked about. */
  seen: string[];
};

type ProfileLite = {
  id: string;
  name: string;
  age: number;
  city_slug: string;
  languages: string[];
  interests: string[];
  height_cm: number | null;
  availability: string;
  private: boolean;
  featured: boolean;
  cover: string | null;
};

/** Weighted summary of what a client is drawn to (pure, for tests). */
export function buildTaste(rows: (ProfileLite & { kind: InterestKind })[]): Taste {
  const w = (k: InterestKind) => WEIGHT[k] ?? 0;
  const cities = new Map<string, number>();
  const langs = new Map<string, number>();
  const ints = new Map<string, number>();
  let ageSum = 0;
  let ageW = 0;
  let hSum = 0;
  let hW = 0;
  let min = Infinity;
  let max = -Infinity;
  let signals = 0;
  for (const r of rows) {
    const k = w(r.kind);
    if (!k) continue;
    signals++;
    cities.set(r.city_slug, (cities.get(r.city_slug) ?? 0) + k);
    for (const l of r.languages) langs.set(l, (langs.get(l) ?? 0) + k);
    for (const i of r.interests) ints.set(i, (ints.get(i) ?? 0) + k);
    ageSum += r.age * k;
    ageW += k;
    min = Math.min(min, r.age);
    max = Math.max(max, r.age);
    if (r.height_cm) {
      hSum += r.height_cm * k;
      hW += k;
    }
  }
  const top = (m: Map<string, number>, n: number) =>
    [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);
  return {
    signals,
    cities: top(cities, 5).map(([slug, weight]) => ({ slug, weight })),
    age: ageW ? { min, max, avg: Math.round(ageSum / ageW) } : null,
    languages: top(langs, 5).map(([l]) => l),
    interests: top(ints, 8).map(([i]) => i),
    heightAvg: hW ? Math.round(hSum / hW) : null,
    seen: [...new Set(rows.filter((r) => w(r.kind) > 0).map((r) => r.id))],
  };
}

/** How well a profile fits a taste, 0–100 (pure, for tests). */
export function matchScore(p: ProfileLite, t: Taste, homeCity?: string): number {
  if (!t.signals) {
    // No history yet: their own city first, then featured profiles.
    return (homeCity && p.city_slug === homeCity ? 50 : 0) + (p.featured ? 20 : 0);
  }
  const totalCity = t.cities.reduce((n, c) => n + c.weight, 0) || 1;
  const city = (t.cities.find((c) => c.slug === p.city_slug)?.weight ?? 0) / totalCity;
  const age = t.age ? Math.max(0, 1 - Math.abs(p.age - t.age.avg) / 10) : 0;
  const lang = t.languages.length
    ? p.languages.filter((l) => t.languages.includes(l)).length / t.languages.length
    : 0;
  const inter = t.interests.length
    ? Math.min(1, p.interests.filter((i) => t.interests.includes(i)).length / 3)
    : 0;
  const height =
    t.heightAvg && p.height_cm ? Math.max(0, 1 - Math.abs(p.height_cm - t.heightAvg) / 15) : 0;
  const score = city * 40 + age * 25 + inter * 15 + lang * 10 + height * 5 + (p.featured ? 5 : 0);
  return Math.round(Math.min(100, score));
}

async function profilesLite(ids?: string[]): Promise<ProfileLite[]> {
  const s = sql();
  return await s<ProfileLite[]>`
    SELECT p.id, p.name, p.age, p.city_slug, p.languages, p.interests, p.height_cm,
      p.availability, p.private, p.featured,
      (SELECT file_name FROM photos ph WHERE ph.profile_id = p.id ORDER BY sort_order LIMIT 1) AS cover
    FROM profiles p
    WHERE p.status = 'published'
      AND p.updated_at <= now()
      ${ids ? s`AND p.id IN ${s(ids)}` : s``}`;
}

export async function tasteOf(clientId: string): Promise<Taste> {
  await ensureCrmSchema();
  const s = sql();
  const rows = await s<(ProfileLite & { kind: InterestKind })[]>`
    SELECT p.id, p.name, p.age, p.city_slug, p.languages, p.interests, p.height_cm,
      p.availability, p.private, p.featured, NULL AS cover, i.kind
    FROM client_interest i JOIN profiles p ON p.id = i.profile_id
    WHERE i.client_id = ${clientId}
    UNION ALL
    SELECT p.id, p.name, p.age, p.city_slug, p.languages, p.interests, p.height_cm,
      p.availability, p.private, p.featured, NULL AS cover, 'inquiry' AS kind
    FROM leads l JOIN profiles p ON p.id = l.profile_id
    WHERE l.client_id = ${clientId}
    UNION ALL
    SELECT p.id, p.name, p.age, p.city_slug, p.languages, p.interests, p.height_cm,
      p.availability, p.private, p.featured, NULL AS cover, 'favorite' AS kind
    FROM clients c JOIN profiles p ON p.id::text = ANY(c.favorites)
    WHERE c.id = ${clientId}`;
  return buildTaste(rows);
}

export type Recommendation = {
  id: string;
  name: string;
  age: number;
  city: string;
  score: number;
  cover: string | null;
  closed: boolean;
  offeredBefore: boolean;
};

/** Best-fitting published profiles the client has not seen yet. */
export async function recommendFor(
  clientId: string,
  limit = 12,
): Promise<{ taste: Taste; items: Recommendation[] }> {
  const taste = await tasteOf(clientId);
  const s = sql();
  const [c] = await s<{ city: string; tg_user_id: number | null }[]>`
    SELECT city, tg_user_id FROM clients WHERE id = ${clientId}`;
  const offered = await s<{ profile_id: string }[]>`
    SELECT DISTINCT unnest(profile_ids)::text AS profile_id FROM client_selections WHERE client_id = ${clientId}`;
  const offeredSet = new Set(offered.map((o) => o.profile_id));
  const all = await profilesLite();
  const home = all.find(
    (p) => c?.city && p.city_slug.toLowerCase() === c.city.toLowerCase(),
  )?.city_slug;
  const items = all
    .filter((p) => p.availability !== "unavailable" && !taste.seen.includes(p.id))
    .map((p) => ({
      id: p.id,
      name: p.name,
      age: p.age,
      city: p.city_slug,
      score: matchScore(p, taste, home),
      cover: p.cover,
      closed: p.private,
      offeredBefore: offeredSet.has(p.id),
    }))
    .sort((a, b) => Number(a.offeredBefore) - Number(b.offeredBefore) || b.score - a.score)
    .slice(0, limit);
  return { taste, items };
}

// ---------- personal selections ----------

async function botCall(
  method: string,
  body: unknown,
): Promise<{ ok: boolean; status: number; result?: unknown }> {
  const token = process.env.BOT_TOKEN?.trim();
  if (!token) return { ok: false, status: 0 };
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(quietBody(method, body as Record<string, unknown>)),
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  if (!res) return { ok: false, status: 0 };
  const json = (await res.json().catch(() => null)) as { result?: unknown } | null;
  if (res.ok) noteBotSend(method, (body as { chat_id?: unknown } | null)?.chat_id, json?.result);
  return { ok: res.ok, status: res.status, result: json?.result };
}

/**
 * Send a client a personal selection: cover photos (public profiles only) and
 * a message with one button per profile that opens it in the Mini App.
 */
export async function sendSelection(
  clientId: string,
  profileIds: string[],
  note: string,
  author: string,
): Promise<{ ok: boolean; reason?: string }> {
  await ensureCrmSchema();
  const s = sql();
  const [c] = await s<{ tg_user_id: number | null; locale: string | null }[]>`
    SELECT tg_user_id, locale FROM clients WHERE id = ${clientId}`;
  if (!c?.tg_user_id)
    return { ok: false, reason: "У клиента нет Telegram — подборку отправить нельзя" };
  const base = webAppUrl();
  if (!base) return { ok: false, reason: "WEBAPP_URL не задан на сервере" };
  const profiles = (await profilesLite(profileIds)).sort(
    (a, b) => profileIds.indexOf(a.id) - profileIds.indexOf(b.id),
  );
  if (!profiles.length) return { ok: false, reason: "Анкеты не найдены или скрыты" };
  const [sel] = await s<{ id: string }[]>`
    INSERT INTO client_selections ${s({
      client_id: clientId,
      profile_ids: profiles.map((p) => p.id),
      note,
      author,
    })} RETURNING id`;
  const chat = Number(c.tg_user_id);
  const ru = !c.locale || c.locale === "ru";

  // Covers of public profiles as an album (closed ones are never shown outside the app).
  const covers = profiles
    .filter((p) => p.cover && !p.private)
    .slice(0, 10)
    .map((p) => ({
      type: "photo",
      media: /^https?:\/\//i.test(p.cover!) ? p.cover! : `${base}/uploads/${p.cover}?w=960`,
    }));
  if (covers.length >= 2)
    await botCall("sendMediaGroup", { chat_id: chat, media: covers, protect_content: true });
  else if (covers.length === 1)
    await botCall("sendPhoto", { chat_id: chat, photo: covers[0].media, protect_content: true });

  const text =
    (note.trim() ? `${note.trim()}\n\n` : "") +
    (ru ? "✦ Персональная подборка от консьержа" : "✦ A personal selection from your concierge");
  const keyboard = profiles.map((p) => [
    {
      text: `${p.name}, ${p.age}${p.private ? " · 🔒" : ""}`,
      web_app: { url: `${base}/profiles/${p.id}?sel=${sel.id}` },
    },
  ]);
  const r = await botCall("sendMessage", {
    chat_id: chat,
    text,
    reply_markup: { inline_keyboard: keyboard },
    protect_content: true,
  });
  const summary = `Подборка: ${profiles.map((p) => p.name).join(", ")}`;
  await storeMessage({
    clientId,
    direction: "out",
    text: `${text}\n${summary}`,
    author,
    delivered: r.ok,
  });
  await addEvent(clientId, "selection", summary, author);
  if (!r.ok) {
    await s`UPDATE client_selections SET delivered = false WHERE id = ${sel.id}`;
    return {
      ok: false,
      reason: r.status === 403 ? "Клиент остановил бота" : "Telegram не принял сообщение",
    };
  }
  for (const p of profiles)
    await s`INSERT INTO client_interest (client_id, profile_id, kind, via) VALUES (${clientId}, ${p.id}, 'offered', ${`sel:${sel.id}`})`;
  return { ok: true };
}

async function markSelectionOpened(
  selId: string,
  clientId: string,
  profileId: string,
): Promise<void> {
  if (!/^[0-9a-f-]{36}$/i.test(selId)) return;
  const s = sql();
  const rows = await s<{ opened: number; author: string }[]>`
    UPDATE client_selections SET opened_ids = array_append(opened_ids, ${profileId}::uuid)
    WHERE id = ${selId} AND client_id = ${clientId}
      AND ${profileId}::uuid = ANY(profile_ids) AND NOT (${profileId}::uuid = ANY(opened_ids))
    RETURNING cardinality(opened_ids) AS opened, author`;
  if (!rows.length) return;
  const [p] = await s<{ name: string }[]>`SELECT name FROM profiles WHERE id = ${profileId}`;
  await addEvent(clientId, "selection_open", `Открыл анкету из подборки: ${p?.name ?? "—"}`);
  // The first open is the warmest moment to write: tell the manager right away.
  if (rows[0].opened === 1)
    await alertSelectionOpened(clientId, p?.name ?? "анкету").catch(() => {});
}

async function alertSelectionOpened(clientId: string, profileName: string): Promise<void> {
  const [c] = await sql()<
    { display_name: string; tg_username: string | null; manager_id: string | null }[]
  >`SELECT display_name, tg_username, manager_id FROM clients WHERE id = ${clientId}`;
  if (!c) return;
  const name = c.display_name || (c.tg_username ? `@${c.tg_username}` : "Клиент");
  const esc = escapeHtml;
  const base = webAppUrl();
  const to = c.manager_id ? [Number(c.manager_id)] : adminIdsWith("leads");
  for (const id of to)
    await botCall("sendMessage", {
      chat_id: id,
      parse_mode: "HTML",
      text:
        `🔥 <b>${esc(name)}</b> открыл(а) из вашей подборки: ${esc(profileName)}.\n` +
        "Сейчас лучший момент написать: предложить время или ответить на вопросы.",
      reply_markup: base
        ? {
            inline_keyboard: [
              [{ text: "Карточка клиента", web_app: { url: `${base}/admin?client=${clientId}` } }],
            ],
          }
        : undefined,
    });
}

export type SelectionRow = {
  id: string;
  note: string;
  author: string;
  delivered: boolean;
  created_at: string;
  items: { id: string; name: string; opened: boolean }[];
};

export async function selectionsOf(clientId: string): Promise<SelectionRow[]> {
  await ensureCrmSchema();
  const s = sql();
  const rows = await s<
    {
      id: string;
      note: string;
      author: string;
      delivered: boolean;
      created_at: string;
      profile_ids: string[];
      opened_ids: string[];
    }[]
  >`SELECT * FROM client_selections WHERE client_id = ${clientId} ORDER BY created_at DESC LIMIT 30`;
  const ids = [...new Set(rows.flatMap((r) => r.profile_ids))];
  const names = ids.length
    ? await s<{ id: string; name: string }[]>`SELECT id, name FROM profiles WHERE id IN ${s(ids)}`
    : [];
  const nameOf = new Map(names.map((n) => [n.id, n.name]));
  return rows.map((r) => ({
    id: r.id,
    note: r.note,
    author: r.author,
    delivered: r.delivered,
    created_at: r.created_at,
    items: r.profile_ids.map((id) => ({
      id,
      name: nameOf.get(id) ?? "удалена",
      opened: r.opened_ids.includes(id),
    })),
  }));
}

// ---------- admins & responsible manager ----------

export async function touchAdmin(u: TgProfile): Promise<void> {
  if (!dbAvailable()) return;
  try {
    await ensureCrmSchema();
    const name = u.username
      ? `@${u.username}`
      : [u.first_name, u.last_name].filter(Boolean).join(" ");
    await sql()`
      INSERT INTO crm_admins (tg_id, name) VALUES (${u.id}, ${name})
      ON CONFLICT (tg_id) DO UPDATE SET name = EXCLUDED.name, updated_at = now()`;
  } catch {
    /* names are cosmetic */
  }
}

export async function listAdmins(): Promise<{ id: number; name: string }[]> {
  await ensureCrmSchema();
  const known = await sql()<{ tg_id: number; name: string }[]>`SELECT tg_id, name FROM crm_admins`;
  const names = new Map(known.map((k) => [Number(k.tg_id), k.name]));
  return adminIdsWith("leads").map((id) => ({ id, name: names.get(id) || `ID ${id}` }));
}

export async function assignManager(
  clientId: string,
  managerId: number | null,
  actor: string,
): Promise<void> {
  await ensureCrmSchema();
  const s = sql();
  await s`UPDATE clients SET manager_id = ${managerId}, updated_at = now() WHERE id = ${clientId}`;
  const name = managerId ? (await listAdmins()).find((a) => a.id === managerId)?.name : "никто";
  await addEvent(clientId, "edit", `Ответственный: ${name ?? managerId}`, actor);
}

/** Claim from a new-client card without overwriting another manager. */
export async function claimUnassignedManager(
  clientId: string,
  managerId: number,
  actor: string,
): Promise<"claimed" | "mine" | "other" | "missing" | "unconfirmed"> {
  await ensureCrmSchema();
  const [receipt] = await sql()`
    WITH picked AS (
      UPDATE clients SET manager_id = ${managerId}, updated_at = now()
      WHERE id = ${clientId} AND manager_id IS NULL
      RETURNING id
    )
    INSERT INTO client_events (client_id, kind, summary, actor)
    SELECT id, 'edit', ${`Ответственный: ${actor}`.slice(0, 500)}, ${actor}
    FROM picked RETURNING client_id`;
  if (receipt) return "claimed";
  // A fresh statement sees a concurrent winner after the row lock is released.
  const [current] = await sql()<{ manager_id: number | string | null }[]>`
    SELECT manager_id FROM clients WHERE id = ${clientId}`;
  if (!current) return "missing";
  if (current.manager_id === null) return "unconfirmed";
  return Number(current.manager_id) === managerId ? "mine" : "other";
}

export async function managerName(managerId: number | null): Promise<string | null> {
  if (!managerId) return null;
  const [r] = await sql()<
    { name: string }[]
  >`SELECT name FROM crm_admins WHERE tg_id = ${managerId}`;
  return r?.name || null;
}

// ---------- settings: speed, hours ----------

export const CRM_SETTING_KEYS = {
  sla: "crm_sla_minutes",
  hours: "crm_hours",
  tz: "crm_tz_offset",
  offText: "crm_offhours_text",
  revisit: "crm_revisit_days",
} as const;

export type CrmSettings = {
  slaMinutes: number;
  hours: string;
  tzOffset: number;
  offText: string;
  revisitDays: number;
};

export const DEFAULT_OFF_TEXT =
  "✦ Сообщение получено. Консьерж сейчас вне рабочего времени и ответит вам в начале рабочего дня.";
const DEFAULT_OFF_TEXT_EN =
  "✦ Message received. The concierge is off duty right now and will reply at the start of the working day.";
const DEFAULT_OFF_TEXT_AR =
  "✦ تم استلام رسالتك. الكونسيرج خارج ساعات العمل الآن وسيرد عليك في بداية يوم العمل.";

/** The out-of-hours reply in the guest's language (a custom text is used as is). */
export function offHoursText(settings: CrmSettings, languageCode?: string): string {
  if (settings.offText !== DEFAULT_OFF_TEXT) return settings.offText;
  const l = (languageCode || "ru").toLowerCase();
  if (l.startsWith("ru")) return DEFAULT_OFF_TEXT;
  return l.startsWith("ar") ? DEFAULT_OFF_TEXT_AR : DEFAULT_OFF_TEXT_EN;
}

export function crmSettings(raw: Record<string, string>): CrmSettings {
  const num = (v: string | undefined, d: number) => {
    const n = Number(v);
    return v !== undefined && v.trim() !== "" && Number.isFinite(n) ? n : d;
  };
  return {
    slaMinutes: Math.max(0, Math.floor(num(raw[CRM_SETTING_KEYS.sla], 15))),
    hours: raw[CRM_SETTING_KEYS.hours]?.trim() ?? "",
    tzOffset: num(raw[CRM_SETTING_KEYS.tz], 3),
    offText: raw[CRM_SETTING_KEYS.offText]?.trim() || DEFAULT_OFF_TEXT,
    revisitDays: Math.max(0, Math.floor(num(raw[CRM_SETTING_KEYS.revisit], 30))),
  };
}

/** "10-23" (local time at tzOffset) → is `now` outside? Empty = always open. */
export function isOffHours(hours: string, tzOffset: number, now = new Date()): boolean {
  const m = /^(\d{1,2})(?::(\d{2}))?\s*[-–]\s*(\d{1,2})(?::(\d{2}))?$/.exec(hours.trim());
  if (!m) return false;
  const from = Number(m[1]) * 60 + Number(m[2] ?? 0);
  const to = Number(m[3]) * 60 + Number(m[4] ?? 0);
  const local = new Date(now.getTime() + tzOffset * 3600_000);
  const cur = local.getUTCHours() * 60 + local.getUTCMinutes();
  if (from === to) return false;
  return from < to ? cur < from || cur >= to : cur < from && cur >= to;
}

export async function loadCrmSettings(): Promise<CrmSettings> {
  if (!dbAvailable()) return crmSettings({});
  try {
    return crmSettings(await getSettings());
  } catch {
    return crmSettings({});
  }
}

// ---------- answer-speed alerts ----------

export type OverdueConversation = {
  client_id: string;
  display_name: string;
  tg_username: string | null;
  manager_id: number | null;
  waiting_since: string;
  text: string;
};

/**
 * Conversations whose latest message is the client's, unanswered for longer
 * than `minutes` and not alerted yet. Marks them alerted.
 */
export async function takeOverdueConversations(minutes: number): Promise<OverdueConversation[]> {
  if (!minutes) return [];
  await ensureCrmSchema();
  return await sql()<OverdueConversation[]>`
    WITH last AS (
      SELECT DISTINCT ON (client_id) id, client_id, direction, text, created_at, alerted_at
      FROM client_messages ORDER BY client_id, created_at DESC
    ), due AS (
      SELECT l.* FROM last l
      WHERE l.direction = 'in' AND l.alerted_at IS NULL
        AND l.created_at < now() - make_interval(mins => ${minutes}::int)
        AND l.created_at > now() - interval '2 days'
    ), marked AS (
      UPDATE client_messages m SET alerted_at = now() FROM due WHERE m.id = due.id RETURNING m.client_id
    )
    SELECT c.id AS client_id, c.display_name, c.tg_username, c.manager_id,
      (SELECT MIN(created_at) FROM client_messages
        WHERE client_id = c.id AND direction = 'in' AND read_at IS NULL) AS waiting_since,
      due.text
    FROM due JOIN clients c ON c.id = due.client_id`;
}

// ---------- "time to get in touch" & important dates ----------

/**
 * For clients whose requests are all closed and whose usual gap between
 * requests (or `defaultDays`) has passed since the last one, create one task
 * for their manager. One task per last request.
 */
export async function createRevisitTasks(defaultDays: number): Promise<number> {
  if (!defaultDays) return 0;
  await ensureCrmSchema();
  const s = sql();
  const due = await s<
    { id: string; manager_id: number | null; last_at: string; gap: number | null; n: number }[]
  >`
    WITH st AS (
      SELECT client_id, COUNT(*)::int AS n, MAX(created_at) AS last_at,
        EXTRACT(EPOCH FROM (MAX(created_at) - MIN(created_at))) / 86400 / NULLIF(COUNT(*) - 1, 0) AS gap,
        COUNT(*) FILTER (WHERE status <> 'closed') AS open
      FROM leads WHERE client_id IS NOT NULL GROUP BY client_id
    )
    SELECT c.id, c.manager_id, st.last_at, st.gap, st.n FROM clients c JOIN st ON st.client_id = c.id
    WHERE st.open = 0 AND c.status <> 'blocked'
      AND (c.revisit_for IS NULL OR c.revisit_for < st.last_at)
      AND st.last_at < now() - make_interval(days => GREATEST(7, LEAST(180, COALESCE(ROUND(st.gap)::int, ${defaultDays}::int))))
      AND st.last_at > now() - interval '365 days'
    ORDER BY st.last_at DESC
    LIMIT 10`;
  for (const c of due) {
    const days = c.gap ? Math.round(c.gap) : defaultDays;
    const text =
      c.n > 1
        ? `Пора напомнить о себе: клиент обычно обращается раз в ~${days} дн., последняя заявка ${new Date(c.last_at).toLocaleDateString("ru-RU")}`
        : `Пора напомнить о себе: с последней заявки прошло больше ${days} дн.`;
    await s`INSERT INTO client_tasks ${s({
      client_id: c.id,
      text,
      due_at: new Date(),
      author: "CRM",
      assignee_id: c.manager_id,
      auto: "revisit",
    })}`;
    // Set in SQL: a JS Date would drop the microseconds and the task would repeat.
    await s`UPDATE clients SET revisit_for = (SELECT MAX(created_at) FROM leads WHERE client_id = ${c.id})
      WHERE id = ${c.id}`;
    await addEvent(c.id, "task", text, "CRM");
  }
  return due.length;
}

/** Tomorrow's month/day at the given UTC offset. */
export function tomorrowAt(
  tzOffset: number,
  now = new Date(),
): { month: number; day: number; year: number } {
  const t = new Date(now.getTime() + tzOffset * 3600_000 + 86400_000);
  return { month: t.getUTCMonth() + 1, day: t.getUTCDate(), year: t.getUTCFullYear() };
}

/** Day-before reminders for birthdays and other important dates. */
export async function createDateTasks(tzOffset: number, now = new Date()): Promise<number> {
  await ensureCrmSchema();
  const s = sql();
  const { month, day, year } = tomorrowAt(tzOffset, now);
  const rows = await s<
    { id: string | null; client_id: string; label: string; manager_id: number | null }[]
  >`
    SELECT d.id, d.client_id, d.label, c.manager_id FROM client_dates d JOIN clients c ON c.id = d.client_id
    WHERE d.month = ${month} AND d.day = ${day} AND (d.reminded_year IS NULL OR d.reminded_year < ${year})
    UNION ALL
    SELECT NULL, c.id, 'День рождения', c.manager_id FROM clients c
    WHERE c.birthday IS NOT NULL AND EXTRACT(MONTH FROM c.birthday) = ${month}
      AND EXTRACT(DAY FROM c.birthday) = ${day}
      AND NOT EXISTS (
        SELECT 1 FROM client_tasks t WHERE t.client_id = c.id AND t.auto = ${`birthday:${year}`})`;
  for (const r of rows) {
    const text = `Завтра: ${r.label}. Поздравьте или предложите что-то особенное.`;
    await s`INSERT INTO client_tasks ${s({
      client_id: r.client_id,
      text,
      due_at: now,
      author: "CRM",
      assignee_id: r.manager_id,
      auto: r.id ? `date:${r.id}` : `birthday:${year}`,
    })}`;
    if (r.id) await s`UPDATE client_dates SET reminded_year = ${year} WHERE id = ${r.id}`;
  }
  return rows.length;
}

export type ClientDate = { id: string; label: string; month: number; day: number };

export async function datesOf(clientId: string): Promise<ClientDate[]> {
  await ensureCrmSchema();
  return await sql()<ClientDate[]>`
    SELECT id, label, month, day FROM client_dates WHERE client_id = ${clientId} ORDER BY month, day`;
}

export async function addDate(
  clientId: string,
  label: string,
  month: number,
  day: number,
  actor: string,
) {
  await ensureCrmSchema();
  await sql()`INSERT INTO client_dates ${sql()({ client_id: clientId, label, month, day })}`;
  await addEvent(
    clientId,
    "edit",
    `Важная дата: ${label}, ${day}.${String(month).padStart(2, "0")}`,
    actor,
  );
}

export async function deleteDate(id: string) {
  await ensureCrmSchema();
  await sql()`DELETE FROM client_dates WHERE id = ${id}`;
}

// ---------- bot inbox ----------

export type InboxRow = {
  client_id: string;
  display_name: string;
  tg_username: string | null;
  unread: number;
  last_text: string;
  last_at: string;
};

export async function unreadInbox(limit = 10, managerId?: number): Promise<InboxRow[]> {
  await ensureCrmSchema();
  const s = sql();
  return await s<InboxRow[]>`
    SELECT c.id AS client_id, c.display_name, c.tg_username,
      COUNT(*)::int AS unread,
      (ARRAY_AGG(m.text ORDER BY m.created_at DESC))[1] AS last_text,
      MAX(m.created_at) AS last_at
    FROM client_messages m JOIN clients c ON c.id = m.client_id
    WHERE m.direction = 'in' AND m.read_at IS NULL
      ${managerId ? s`AND (c.manager_id = ${managerId} OR c.manager_id IS NULL)` : s``}
    GROUP BY c.id ORDER BY MAX(m.created_at) DESC LIMIT ${limit}`;
}

export async function recentMessages(clientId: string, limit = 6) {
  await ensureCrmSchema();
  const rows = await sql()<
    {
      direction: string;
      text: string;
      media: string | null;
      author: string | null;
      created_at: string;
    }[]
  >`
    SELECT direction, text, media, author, created_at FROM client_messages
    WHERE client_id = ${clientId} ORDER BY created_at DESC LIMIT ${limit}`;
  return rows.reverse();
}

/**
 * Pass a client's message (written in the app) to the managers the same way
 * bot messages arrive: with the card button, and so that a plain Reply in the
 * bot goes back to the client. Returns how many managers got it.
 */
export async function relayToAdmins(
  clientId: string,
  header: string,
  text: string,
): Promise<number> {
  const base = webAppUrl();
  const [c] = await sql()<{ manager_id: string | null; direct_allowed_at: string | null }[]>`
    SELECT manager_id, direct_allowed_at FROM clients WHERE id = ${clientId}`;
  const keyboard = [
    [
      { text: "✍️ Ответить", callback_data: `dlg:reply:${clientId}` },
      { text: "⚡ Быстрый ответ", callback_data: `qr:l:${clientId}` },
    ],
    [{ text: "🙋 Взять себе", callback_data: `dlg:take:${clientId}` }],
    ...(base
      ? [[{ text: "Карточка клиента", web_app: { url: `${base}/admin?client=${clientId}` } }]]
      : []),
    ...(c && !c.direct_allowed_at
      ? [[{ text: "Разрешить личный диалог", callback_data: `dlg:allow:${clientId}` }]]
      : []),
  ];
  const manager = await managerName(c?.manager_id ? Number(c.manager_id) : null).catch(() => null);
  const body =
    `${header}` +
    (manager ? `\n👤 Ответственный: ${escapeHtml(manager)}` : "") +
    "\n<i>Нажмите «✍️ Ответить» или ответьте на это сообщение свайпом.</i>\n\n" +
    escapeHtml(text);
  let sent = 0;
  for (const id of adminIdsWith("leads")) {
    const r = await botCall("sendMessage", {
      chat_id: id,
      text: body,
      parse_mode: "HTML",
      reply_markup: { inline_keyboard: keyboard },
    });
    const messageId = (r.result as { message_id?: number } | undefined)?.message_id;
    if (r.ok && messageId) {
      await rememberRelay(id, messageId, clientId);
      sent++;
    }
  }
  return sent;
}
