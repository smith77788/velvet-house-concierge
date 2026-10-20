import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  BadgeCheck,
  BarChart3,
  KeyRound,
  ClipboardList,
  Contact,
  FileClock,
  Flag,
  Gift,
  Inbox,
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
import { adminListReviews, adminStats } from "@/lib/admin.server";
import { adminListChats } from "@/lib/model-chat.server";
import { adminTrustQueue, adminTrustReports } from "@/lib/trust.server";
import { adminPlacementOverview } from "@/lib/listings-admin.server";

export type Tab =
  | "overview"
  | "clients"
  | "base"
  | "profiles"
  | "imports"
  | "leads"
  | "placement"
  | "chats"
  | "trust"
  | "stats"
  | "health"
  | "reviews"
  | "settings"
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
    id: "base",
    label: "Возврат из базы",
    desc: "Личный вход в бота каждому клиенту из базы: кому писать сегодня и кто вернулся.",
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
    desc: "Durable-очередь Telegram-анкет: предпросмотр, предупреждения и результат публикации.",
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
    desc: "Состояние базы, бота, очередей, уведомлений и текущего release.",
    icon: Activity,
    group: "manage",
    perm: "stats",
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
    label: "Rollout",
    desc: "Включение функций поэтапно, kill switch и журнал причин.",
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
    desc: "Приватные curated drops с ограниченным сроком и контролем доступа.",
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
};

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
  return {
    leads: can("leads") ? stats.data?.leadsNew : undefined,
    profilesPublished: can("profiles") ? stats.data?.profilesPublished : undefined,
    profilesDrafts: can("profiles") ? stats.data?.profilesDrafts : undefined,
    chats: chats.data?.chats.filter((c) => c.openReports > 0 || c.flagged > 0).length,
    reviews: reviews.data?.filter((r) => r.status === "pending").length,
    trust:
      trustQueue.data || trustReports.data
        ? (trustQueue.data?.items.length ?? 0) + (trustReports.data?.reports.length ?? 0)
        : undefined,
    trustReports: trustReports.data?.reports.length,
    placement: placement.data?.stats
      ? placement.data.stats.pending + placement.data.stats.openReports
      : undefined,
    placementReports: placement.data?.stats?.openReports,
  };
}
