import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  Bot,
  BadgeCheck,
  BarChart3,
  KeyRound,
  ClipboardList,
  Contact,
  FileClock,
  Flag,
  Gift,
  Inbox,
  Kanban,
  Radio,
  Send,
  LayoutDashboard,
  MapPin,
  Megaphone,
  MessageCircle,
  Settings2,
  ShieldCheck,
  Sparkles,
  Star,
  Type,
  UserCog,
  Users,
} from "lucide-react";
import type { StaffPerm } from "@/lib/staff-perms";
import { URGENT_AFTER_MIN } from "@/lib/lead-contact";
import { adminListReviews, adminStats } from "@/lib/admin.server";
import { adminClubOverview } from "@/lib/club-admin.server";
import { adminHealthPanel } from "@/lib/health-panel.server";
import { adminImportJobs } from "@/lib/import-queue.server";
import { adminListChats } from "@/lib/model-chat.server";
import { crmOverview } from "@/lib/crm.server";
import { adminTrustQueue, adminTrustReports } from "@/lib/trust.server";
import { adminPlacementOverview } from "@/lib/listings-admin.server";

export type Tab =
  | "inbox"
  | "live"
  | "overview"
  | "clients"
  | "deals"
  | "base"
  | "broadcast"
  | "profiles"
  | "imports"
  | "leads"
  | "placement"
  | "chats"
  | "auto"
  | "trust"
  | "stats"
  | "health"
  | "reviews"
  | "settings"
  | "ai"
  | "services"
  | "texts"
  | "team"
  | "geo"
  | "flags"
  | "audit"
  | "drops"
  | "marketing";

type Group = "home" | "work" | "catalog" | "manage";

export type TabDef = {
  id: Tab;
  label: string;
  /** One line under the title: what the section is for. */
  desc: string;
  icon: typeof Users;
  group: Group;
  /** Permission a manager needs to see the tab. */
  perm?: StaffPerm;
  ownerOnly?: boolean;
};

export const TABS: TabDef[] = [
  {
    id: "inbox",
    label: "Входящие",
    desc: "Кто ждёт ответа: нажмите на клиента и отвечайте, как в Telegram.",
    icon: MessageCircle,
    group: "home",
    perm: "leads",
  },
  {
    id: "live",
    label: "Сейчас в приложении",
    desc: "Кто прямо сейчас держит приложение открытым и какую анкету смотрит.",
    icon: Radio,
    group: "home",
    perm: "leads",
  },
  {
    id: "overview",
    label: "Главное",
    desc: "Что ждёт ответа прямо сейчас и быстрые действия.",
    icon: LayoutDashboard,
    group: "home",
  },
  {
    id: "leads",
    label: "Заявки",
    desc: "Запросы с сайта и из бота: связаться с клиентом и отметить итог.",
    icon: Inbox,
    group: "work",
    perm: "leads",
  },
  {
    id: "clients",
    label: "Клиенты",
    desc: "База гостей: история заявок, заметки, статусы и напоминания.",
    icon: Contact,
    group: "work",
    perm: "leads",
  },
  {
    id: "deals",
    label: "Воронка",
    desc: "Клиенты по этапам сделки: интерес, на связи, подбор, обсуждаем, сделка.",
    icon: Kanban,
    group: "work",
    perm: "leads",
  },
  {
    id: "broadcast",
    label: "Рассылки",
    desc: "Одно сообщение всем, кто открывал бота: выбор аудитории, проба себе, итоги и заявки.",
    icon: Send,
    group: "work",
    ownerOnly: true,
  },
  {
    id: "base",
    label: "Возврат из базы",
    desc: "Пропуск по списку для участников чата и личный вход каждому клиенту из базы.",
    icon: KeyRound,
    group: "work",
    perm: "leads",
  },
  {
    id: "chats",
    label: "Чаты",
    desc: "Анонимные переписки клиентов с моделями.",
    icon: MessageCircle,
    group: "work",
    perm: "leads",
  },
  {
    id: "auto",
    label: "Автоответы",
    desc: "Что бот пишет клиентам сам, и готовые фразы менеджера.",
    icon: Bot,
    group: "work",
    perm: "settings",
  },
  {
    id: "profiles",
    label: "Анкеты",
    desc: "Добавить, изменить или скрыть анкету: фото, календарь, контакты, проверки.",
    icon: Users,
    group: "catalog",
    perm: "profiles",
  },
  {
    id: "imports",
    label: "Импорт",
    desc: "Очередь анкет из Telegram: предпросмотр, предупреждения и результат публикации.",
    icon: ClipboardList,
    group: "catalog",
    perm: "profiles",
  },
  {
    id: "geo",
    label: "Города",
    desc: "Города каталога: добавить новый или изменить описание.",
    icon: MapPin,
    group: "catalog",
    perm: "profiles",
  },
  {
    id: "placement",
    label: "Размещение",
    desc: "Анкеты, которые модели размещают сами: модерация, жалобы и оплаты.",
    icon: BadgeCheck,
    group: "catalog",
    perm: "placement",
  },
  {
    id: "trust",
    label: "Доверие",
    desc: "Проверка подлинности: совпадения фото, видеопроверки, заявки и жалобы.",
    icon: ShieldCheck,
    group: "catalog",
    perm: "moderation",
  },
  {
    id: "reviews",
    label: "Отзывы",
    desc: "Отзывы гостей попадают на сайт только после вашей проверки.",
    icon: Star,
    group: "catalog",
    perm: "moderation",
  },
  {
    id: "stats",
    label: "Отчёты",
    desc: "Путь гостя от просмотра до оплаты и показатели за период.",
    icon: BarChart3,
    group: "manage",
    perm: "stats",
  },
  {
    id: "marketing",
    label: "Маркетинг",
    desc: "Источники клиентов, кампании, CAC и маржа, согласия и стоп-лист.",
    icon: Megaphone,
    group: "manage",
    perm: "marketing_view",
  },
  {
    id: "health",
    label: "Здоровье",
    desc: "Состояние базы, бота, очередей, уведомлений и текущей версии.",
    icon: Activity,
    group: "manage",
    perm: "stats",
  },
  {
    id: "ai",
    label: "ИИ-сотрудник",
    desc: "Автономный администратор: посты, приём заявок, касса, CRM и дежурный.",
    icon: Bot,
    group: "manage",
    perm: "settings",
  },
  {
    id: "settings",
    label: "Настройки",
    desc: "Контакты агентства, бренд, цены закрытого каталога, оплата и каналы.",
    icon: Settings2,
    group: "manage",
    perm: "settings",
  },
  {
    id: "services",
    label: "Услуги",
    desc: "Форматы времени по умолчанию и исключения для выбранных анкет.",
    icon: Sparkles,
    group: "manage",
    perm: "settings",
  },
  {
    id: "texts",
    label: "Тексты сайта",
    desc: "Любая надпись сайта на русском и английском. Пустое поле — исходный текст.",
    icon: Type,
    group: "manage",
    perm: "texts",
  },
  {
    id: "team",
    label: "Команда",
    desc: "Менеджеры и то, какие разделы им доступны.",
    icon: UserCog,
    group: "manage",
    ownerOnly: true,
  },
  {
    id: "flags",
    label: "Новые функции",
    desc: "Поэтапное включение новых функций, мгновенное отключение и журнал причин.",
    icon: Flag,
    group: "manage",
    ownerOnly: true,
  },
  {
    id: "audit",
    label: "Аудит",
    desc: "Единый read-only журнал изменений профилей, CRM, trust и rollout.",
    icon: FileClock,
    group: "manage",
    perm: "stats",
  },
  {
    id: "drops",
    label: "Подборки",
    desc: "Закрытые подборки анкет с ограниченным сроком и контролем доступа.",
    icon: Gift,
    group: "manage",
    ownerOnly: true,
  },
];

export const TAB_IDS = new Set<string>(TABS.map((t) => t.id));

export type Attention = Partial<Record<Tab, number>> & {
  profilesPublished?: number;
  profilesDrafts?: number;
  trustReports?: number;
  placementReports?: number;
  importReview?: number;
  pendingAccess?: number;
  healthAlerts?: number;
  leadsNoOutcome?: number;
  loading?: boolean;
  error?: boolean;
  refresh?: () => void;
};

export type TodayQueueGroup = "urgent" | "leads" | "review" | "access" | "health";

export type TodayQueueItem = {
  id: string;
  group: TodayQueueGroup;
  tab: Tab;
  label: string;
  hint: string;
  sla: string;
  count: number | undefined;
};

export type TodayQueueSection = {
  id: TodayQueueGroup;
  label: string;
  items: TodayQueueItem[];
};

const TODAY_QUEUE_GROUPS: Array<{ id: TodayQueueGroup; label: string }> = [
  { id: "urgent", label: "Срочные ответы" },
  { id: "leads", label: "Новые заявки" },
  { id: "review", label: "Импорт и доверие" },
  { id: "access", label: "Оплаты и доступ" },
  { id: "health", label: "Здоровье системы" },
];

/**
 * The landing queue is a projection of already loaded attention data. It is
 * intentionally permission-filtered here as well as in the route so it can
 * never surface a destination that a manager cannot open.
 */
export function todayQueue(counts: Attention, allowed: Set<Tab>): TodayQueueSection[] {
  const items: TodayQueueItem[] = [
    {
      id: "flagged-chats",
      group: "urgent",
      tab: "chats",
      label: "Чаты с пометкой",
      hint: "Жалоба или подозрительное сообщение",
      sla: "Проверить сейчас",
      count: counts.chats,
    },
    {
      id: "new-leads",
      group: "leads",
      tab: "leads",
      label: "Новые заявки",
      hint: "Клиент ждёт первого ответа",
      sla: `Ответить ≤ ${URGENT_AFTER_MIN} мин`,
      count: counts.leads,
    },
    {
      id: "no-outcome",
      group: "leads",
      tab: "leads",
      label: "Заявки без итога",
      hint: "Дата прошла, а заявка всё ещё «в работе»",
      sla: "Отметить сегодня",
      count: counts.leadsNoOutcome,
    },
    {
      id: "import-review",
      group: "review",
      tab: "imports",
      label: "Импорт анкет",
      hint: "Предпросмотр, черновик или ошибка",
      sla: "Разобрать сегодня",
      count: counts.importReview,
    },
    {
      id: "trust-review",
      group: "review",
      tab: "trust",
      label: "Проверки доверия",
      hint: "Заявки на проверку и жалобы",
      sla: "Проверить сегодня",
      count: counts.trust,
    },
    {
      id: "placement-review",
      group: "review",
      tab: "placement",
      label: "Размещение",
      hint: "Анкеты на модерации и жалобы",
      sla: "Проверить сегодня",
      count: counts.placement,
    },
    {
      id: "pending-reviews",
      group: "review",
      tab: "reviews",
      label: "Отзывы",
      hint: "Ждут проверки перед публикацией",
      sla: "Проверить сегодня",
      count: counts.reviews,
    },
    {
      id: "pending-access",
      group: "access",
      tab: "placement",
      label: "Оплаты на проверке",
      hint: "Подтвердить перевод и открыть доступ",
      sla: "Проверить сейчас",
      count: counts.pendingAccess,
    },
    {
      id: "health-alerts",
      group: "health",
      tab: "health",
      label: "Операционные предупреждения",
      hint: "База, бот, очереди или версия требуют внимания",
      sla: "Восстановить сейчас",
      count: counts.healthAlerts,
    },
  ];

  return TODAY_QUEUE_GROUPS.map((group) => ({
    ...group,
    items: items.filter((item) => item.group === group.id && allowed.has(item.tab)),
  })).filter((group) => group.items.length > 0);
}

export function useAttention(initData: () => string, allowed: Set<Tab>): Attention {
  const can = (t: Tab) => allowed.has(t);
  const stats = useQuery({
    queryKey: ["admin-stats"],
    queryFn: () => adminStats({ data: { initData: initData() } }),
    staleTime: 20_000,
    // New requests surface on their own while the panel is open.
    refetchInterval: 30_000,
  });
  const chats = useQuery({
    queryKey: ["admin-chats"],
    queryFn: () => adminListChats({ data: { initData: initData() } }),
    enabled: can("chats"),
    staleTime: 30_000,
  });
  const crm = useQuery({
    queryKey: ["crm-overview"],
    queryFn: () => crmOverview({ data: { initData: initData() } }),
    enabled: can("inbox"),
    staleTime: 20_000,
    refetchInterval: 30_000,
  });
  const reviews = useQuery({
    queryKey: ["admin-reviews"],
    queryFn: () => adminListReviews({ data: { initData: initData() } }),
    enabled: can("reviews"),
    staleTime: 30_000,
  });
  const trustQueue = useQuery({
    queryKey: ["admin-trust-queue"],
    queryFn: () => adminTrustQueue({ data: { initData: initData() } }),
    enabled: can("trust"),
    staleTime: 15_000,
  });
  const trustReports = useQuery({
    queryKey: ["admin-trust-reports"],
    queryFn: () => adminTrustReports({ data: { initData: initData() } }),
    enabled: can("trust"),
    staleTime: 15_000,
  });
  const placement = useQuery({
    queryKey: ["admin-placement"],
    queryFn: () => adminPlacementOverview({ data: { initData: initData() } }),
    enabled: can("placement"),
    staleTime: 30_000,
  });
  const imports = useQuery({
    queryKey: ["admin-import-jobs", "all"],
    queryFn: () => adminImportJobs({ data: { initData: initData(), limit: 200 } }),
    enabled: can("imports"),
    staleTime: 15_000,
  });
  const club = useQuery({
    queryKey: ["admin-club"],
    queryFn: () => adminClubOverview({ data: { initData: initData() } }),
    enabled: can("placement"),
    staleTime: 30_000,
  });
  const health = useQuery({
    queryKey: ["admin-health-panel"],
    queryFn: () => adminHealthPanel({ data: { initData: initData() } }),
    enabled: can("health"),
    staleTime: 15_000,
    refetchInterval: 30_000,
  });

  // `enabled: false` prevents the initial request, but React Query still
  // allows `refetch()` on a disabled query. Keep the Today panel's aggregate
  // state and manual refresh scoped to the manager's actual permissions so a
  // cached query cannot leak data or turn a permission boundary into an error.
  const queries = [
    stats,
    ...(can("inbox") ? [crm] : []),
    ...(can("chats") ? [chats] : []),
    ...(can("reviews") ? [reviews] : []),
    ...(can("trust") ? [trustQueue, trustReports] : []),
    ...(can("placement") ? [placement, club] : []),
    ...(can("imports") ? [imports] : []),
    ...(can("health") ? [health] : []),
  ];
  const refresh = () => {
    void Promise.all(queries.map((query) => query.refetch()));
  };
  const importReview = imports.data?.filter(
    (job) => job.status === "preview" || job.status === "draft" || job.status === "failed",
  ).length;
  const healthAlerts = health.data?.checks.filter(
    (check) => check.severity !== "ok" || check.stale || check.timedOut,
  ).length;

  return {
    inbox: can("inbox") ? crm.data?.unreadClients : undefined,
    leads: can("leads") ? stats.data?.leadsNew : undefined,
    leadsNoOutcome: can("leads") ? stats.data?.leadsNoOutcome : undefined,
    profilesPublished: can("profiles") ? stats.data?.profilesPublished : undefined,
    profilesDrafts: can("profiles") ? stats.data?.profilesDrafts : undefined,
    chats: can("chats")
      ? chats.data?.chats.filter((c) => c.openReports > 0 || c.flagged > 0).length
      : undefined,
    reviews: can("reviews")
      ? reviews.data?.filter((r) => r.status === "pending").length
      : undefined,
    trust:
      can("trust") && (trustQueue.data || trustReports.data)
        ? (trustQueue.data?.items.length ?? 0) + (trustReports.data?.reports.length ?? 0)
        : undefined,
    trustReports: can("trust") ? trustReports.data?.reports.length : undefined,
    placement:
      can("placement") && placement.data?.stats
        ? placement.data.stats.pending + placement.data.stats.openReports
        : undefined,
    placementReports: can("placement") ? placement.data?.stats?.openReports : undefined,
    imports: can("imports") ? importReview : undefined,
    importReview: can("imports") ? importReview : undefined,
    pendingAccess: can("placement") ? club.data?.orders.length : undefined,
    health: can("health") ? healthAlerts : undefined,
    healthAlerts: can("health") ? healthAlerts : undefined,
    loading: queries.some((query) => query.isLoading),
    error: queries.some((query) => query.isError),
    refresh,
  };
}
