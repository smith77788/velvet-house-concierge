// Manager permissions. Owners (ADMIN_IDS) have every one of them plus the
// actions that stay theirs alone: managing the team, deleting profiles,
// exports, imports, erasures and backups. A manager gets only the permissions
// the owner ticked. Shared by the server, the bot and the admin UI, so no
// Node imports here.

export const STAFF_PERMS = [
  "leads",
  "profiles",
  "moderation",
  "placement",
  "texts",
  "settings",
  "stats",
  "marketing_view",
  "marketing_manage",
  "marketing_consent",
] as const;

export type StaffPerm = (typeof STAFF_PERMS)[number];

/** What an invited manager gets until the owner changes it (the old fixed set). */
export const DEFAULT_STAFF_PERMS: StaffPerm[] = ["leads", "profiles", "moderation", "placement"];

export const STAFF_PERM_LABEL: Record<StaffPerm, string> = {
  leads: "Заявки, клиенты и чаты",
  profiles: "Анкеты: добавление и редактирование",
  moderation: "Модерация: отзывы и доверие",
  placement: "Размещение и премиум-доступ",
  texts: "Тексты сайта и бренд",
  settings: "Настройки и цены",
  stats: "Отчёты и аналитика",
  marketing_view: "Маркетинг: отчёты",
  marketing_manage: "Маркетинг: кампании и расходы",
  marketing_consent: "Маркетинг: согласия и дубли",
};

export const STAFF_PERM_HINT: Record<StaffPerm, string> = {
  leads: "Получает новые заявки, ведёт базу клиентов, отвечает в чатах.",
  profiles: "Добавляет анкеты (в том числе пересылкой поста боту), фото, города, календарь.",
  moderation: "Одобряет и скрывает отзывы, разбирает проверки и жалобы.",
  placement: "Решает по платным размещениям анкет и оплатам закрытого каталога.",
  texts: "Правит тексты сайта и бренд.",
  settings: "Контакты, цены, реквизиты оплаты, канал и прочие настройки.",
  stats: "Видит отчёты и аналитику.",
  marketing_view: "Видит CAC, маржу и источники без контактов клиентов.",
  marketing_manage: "Заводит кампании и ссылки, вносит расходы.",
  marketing_consent: "Записывает согласие и отзыв, разбирает возможные дубли клиентов.",
};

export const isStaffPerm = (v: unknown): v is StaffPerm =>
  typeof v === "string" && (STAFF_PERMS as readonly string[]).includes(v);

/** Known permissions only, without duplicates, in the canonical order. */
export function normalizePerms(list: readonly unknown[] | null | undefined): StaffPerm[] {
  const set = new Set((list ?? []).filter(isStaffPerm));
  return STAFF_PERMS.filter((p) => set.has(p));
}
