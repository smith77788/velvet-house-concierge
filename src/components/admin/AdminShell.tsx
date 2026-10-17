// Navigation of the admin panel: a grouped sidebar on wide screens and, on a
// phone, a sticky bar with the current section that opens the full list of
// sections. Each section has a plain one-line description, so the owner and
// managers always see where they are and what a section is for.
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  BadgeCheck,
  BarChart3,
  Activity,
  ChevronDown,
  Contact,
  ClipboardList,
  FileClock,
  Gift,
  Flag,
  Inbox,
  LayoutDashboard,
  MapPin,
  MessageCircle,
  Settings2,
  ShieldCheck,
  Star,
  Sparkles,
  Type,
  UserCog,
  Users,
  X,
} from "lucide-react";
import type { StaffPerm } from "@/lib/staff-perms";
import { adminListReviews, adminStats } from "@/lib/admin.server";
import { adminListChats } from "@/lib/model-chat.server";
import { adminTrustQueue, adminTrustReports } from "@/lib/trust.server";
import { adminPlacementOverview } from "@/lib/listings-admin.server";
import { haptic } from "@/lib/telegram";

export type Tab =
  | "overview"
  | "clients"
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
  | "drops";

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

const GROUP_LABEL: Record<Group, string> = {
  home: "",
  work: "Работа с клиентами",
  catalog: "Каталог",
  manage: "Управление",
};

// Grouped by what the owner does: daily work, the catalogue, running the business.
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

/** Counts of what waits for the admin, per section. Only sections they can open are asked. */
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
    staleTime: 30_000,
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

function CountBadge({ n, active }: { n?: number; active?: boolean }) {
  if (!n) return null;
  return (
    <span
      className={`ms-auto min-w-5 h-5 px-1.5 grid place-items-center rounded-full text-[0.6875rem] font-semibold tabular-nums ${
        active ? "bg-brand text-paper" : "bg-brand/90 text-paper"
      }`}
      aria-label={`ждут: ${n}`}
    >
      {n > 99 ? "99+" : n}
    </span>
  );
}

function grouped(tabs: TabDef[]): { group: Group; items: TabDef[] }[] {
  const out: { group: Group; items: TabDef[] }[] = [];
  for (const t of tabs) {
    const last = out[out.length - 1];
    if (last?.group === t.group) last.items.push(t);
    else out.push({ group: t.group, items: [t] });
  }
  return out;
}

export function AdminNav({
  tabs,
  current,
  counts,
  onGo,
}: {
  tabs: TabDef[];
  current: Tab | undefined;
  counts: Attention;
  onGo: (tab: Tab) => void;
}) {
  const [open, setOpen] = useState(false);
  const cur = tabs.find((t) => t.id === current);
  const groups = grouped(tabs);
  const waiting = tabs.reduce((sum, t) => sum + (t.id === current ? 0 : (counts[t.id] ?? 0)), 0);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open]);

  const pick = (t: Tab) => {
    setOpen(false);
    onGo(t);
    window.scrollTo({ top: 0 });
  };

  const item = (t: TabDef, roomy: boolean) => {
    const active = t.id === current;
    const Icon = t.icon;
    return (
      <li key={t.id}>
        <button
          type="button"
          onClick={() => pick(t.id)}
          aria-current={active ? "page" : undefined}
          className={`w-full flex items-center gap-3 rounded-xl text-start transition-colors ${
            roomy ? "px-3 py-2.5" : "px-3 h-10"
          } ${
            active
              ? "bg-brand-tint text-brand-2 border border-gold-line"
              : "border border-transparent text-ink-2 hover:bg-paper-2 hover:text-ink"
          }`}
        >
          <Icon
            className="w-[1.125rem] h-[1.125rem] shrink-0"
            strokeWidth={1.6}
            aria-hidden="true"
          />
          <span className="min-w-0 flex-1">
            <span className="block text-[0.875rem] font-medium leading-tight">{t.label}</span>
            {roomy && (
              <span className="block mt-0.5 text-[0.75rem] leading-snug text-ink-muted">
                {t.desc}
              </span>
            )}
          </span>
          <CountBadge n={counts[t.id]} active={active} />
        </button>
      </li>
    );
  };

  return (
    <>
      {/* Phone and tablet: the current section and a button to every other one. */}
      <div
        className="lg:hidden sticky z-30 -mx-5 md:-mx-8 px-5 md:px-8 py-2.5 mb-4 surface-blur border-b border-line"
        style={{ top: "calc(var(--topbar-h) + var(--safe-top))" }}
      >
        <button
          type="button"
          onClick={() => {
            haptic.tap();
            setOpen(true);
          }}
          aria-haspopup="dialog"
          aria-expanded={open}
          className="w-full flex items-center gap-3 h-12 px-3.5 rounded-xl border border-line-strong bg-card text-start"
        >
          {cur && (
            <cur.icon
              className="w-5 h-5 text-brand shrink-0"
              strokeWidth={1.6}
              aria-hidden="true"
            />
          )}
          <span className="min-w-0 flex-1">
            <span className="block text-[0.6875rem] text-ink-muted leading-none">Раздел</span>
            <span className="block mt-1 text-[0.9375rem] font-medium text-ink leading-none truncate">
              {cur?.label ?? "Разделы"}
            </span>
          </span>
          {waiting > 0 && (
            <span className="text-[0.75rem] text-brand-2 tabular-nums">ждут ответа: {waiting}</span>
          )}
          <span className="inline-flex items-center gap-1 text-[0.8125rem] text-ink-muted">
            Все
            <ChevronDown className="w-4 h-4" aria-hidden="true" />
          </span>
        </button>
      </div>

      {open && (
        <div
          className="lg:hidden fixed inset-0 z-[60]"
          role="dialog"
          aria-modal="true"
          aria-label="Разделы админки"
        >
          <button
            type="button"
            className="absolute inset-0 bg-black/60"
            aria-label="Закрыть"
            onClick={() => setOpen(false)}
          />
          <div
            className="absolute inset-x-0 bottom-0 max-h-[85vh] overflow-y-auto rounded-t-3xl border-t border-line-strong bg-paper px-4 pt-3"
            style={{ paddingBottom: "calc(1rem + var(--safe-bottom, 0px))" }}
          >
            <div className="flex items-center justify-between mb-2">
              <p className="font-serif text-xl text-ink">Разделы</p>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="w-10 h-10 grid place-items-center rounded-full text-ink-muted hover:text-ink"
                aria-label="Закрыть"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
            {groups.map((g) => (
              <div key={g.group} className="mb-3">
                {GROUP_LABEL[g.group] && (
                  <p className="px-3 mb-1 text-[0.6875rem] uppercase tracking-[0.14em] text-ink-muted">
                    {GROUP_LABEL[g.group]}
                  </p>
                )}
                <ul className="space-y-1">{g.items.map((t) => item(t, true))}</ul>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Wide screens: a sidebar that stays in view. */}
      <nav
        className="hidden lg:block sticky self-start"
        style={{ top: "calc(var(--topbar-h) + var(--safe-top) + 1rem)" }}
        aria-label="Разделы админки"
      >
        {groups.map((g) => (
          <div key={g.group} className="mb-4">
            {GROUP_LABEL[g.group] && (
              <p className="px-3 mb-1.5 text-[0.6875rem] uppercase tracking-[0.14em] text-ink-muted">
                {GROUP_LABEL[g.group]}
              </p>
            )}
            <ul className="space-y-0.5">{g.items.map((t) => item(t, false))}</ul>
          </div>
        ))}
      </nav>
    </>
  );
}

/** Title and purpose of the open section. */
export function SectionHead({ tab }: { tab: TabDef }) {
  return (
    <div className="mb-4">
      <h2 className="font-serif text-[1.625rem] leading-tight text-ink">{tab.label}</h2>
      <p className="mt-1 text-[0.8125rem] leading-relaxed text-ink-muted">{tab.desc}</p>
    </div>
  );
}
