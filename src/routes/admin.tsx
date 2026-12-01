import { BatchFailure, inBatches } from "@/lib/batches";
import { TRUSTED_MANAGERS_KEY, TRUSTED_MANAGERS_MAX } from "@/lib/trusted-managers";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { AdminLinksProvider, ProfileName } from "@/components/admin/admin-links";
import { crmReplyContext, crmSendMessage, crmTemplates } from "@/lib/crm.server";
import { fillTemplate } from "@/lib/reply-templates";
import { useI18n } from "@/lib/i18n";
import { plainBrandName } from "@/lib/brand-name";
import { OverviewPanel } from "@/components/admin/OverviewPanel";
import { AdminNav, SectionHead } from "@/components/admin/AdminShell";
import { TABS, TAB_IDS, useAttention, type Tab } from "@/components/admin/admin-shell-model";
import { rememberAdmin } from "@/lib/admin-hint";
import {
  PRICE_CURRENCIES,
  PRICE_MAX,
  PRICE_UNITS,
  PRICE_UNIT_ADMIN,
  priceGuideLabel,
  priceGuideOf,
} from "@/lib/price-guide";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { toast } from "@/lib/toast";
import {
  Star,
  Eye,
  EyeOff,
  Trash2,
  Pencil,
  Save,
  X,
  Users,
  Plus,
  ImagePlus,
  Upload,
  Download,
  Phone,
  Clock3,
  Crown,
  Megaphone,
  MoreHorizontal,
  Lock,
  LockOpen,
  ExternalLink,
  ArrowLeft,
  ArrowRight,
  MessageCircle,
  Check,
  CheckSquare,
  Square,
  ListChecks,
} from "lucide-react";
import type { StaffPerm } from "@/lib/staff-perms";
import {
  checkAdmin,
  adminListProfiles,
  adminCreateProfile,
  adminUpdateProfile,
  adminBulkUpdateProfiles,
  adminListServiceCatalog,
  adminApplyProfileServiceOverrides,
  adminDeleteProfile,
  adminSetTop,
  adminAnnounceProfile,
  adminGetSettings,
  adminPreviewSettings,
  adminSetSettings,
  adminListSettingAudit,
  adminRollbackSetting,
  adminListPhotos,
  adminAddPhotoUrl,
  adminUploadPhoto,
  adminDeletePhoto,
  adminReorderPhotos,
  adminListLeads,
  adminExportLeads,
  adminListReviews,
  adminSetReviewStatus,
  adminDeleteReview,
  type AdminReview,
  adminSetLeadStatus,
  adminDeleteLead,
  adminSetLeadLossReason,
  type AdminProfile,
  type AdminAccess,
  type AdminLead,
  type LeadStatus,
  type AdminSettingsPreview,
  type AdminSettingAudit,
} from "@/lib/admin.server";
import { CITIES, LANGUAGES, getCity } from "@/lib/cities";
import { DEFAULT_PROFILE_SERVICES } from "@/lib/profile-services";
import { isTopNow } from "@/lib/profile-top";
import { BRAND } from "@/lib/site";
import {
  TEXT_SECTIONS,
  keysInSection,
  textSettingKey,
  type EditableLocale,
} from "@/lib/site-content";
import { defaultText } from "@/lib/site-content-defaults";
import {
  useBackButton,
  haptic,
  getInitData,
  waitForInitData,
  launchContext,
  confirmAction,
  openExternal,
} from "@/lib/telegram";
import { photoSrc } from "@/lib/image";
import { errorText } from "@/lib/error-text";
import { ClientsAdmin, InboxPanel } from "@/components/admin/ClientsAdmin";
import { AvailabilityCalendar } from "@/components/site/AvailabilityCalendar";
import { adminBusyDays, adminCalendarCheckedAt, adminSetBusyDays } from "@/lib/calendar.server";
import { TrustPassportAdminPanel } from "@/components/admin/TrustPassportAdminPanel";
import type { OwnerKind } from "@/lib/owner-kind";
import { DEFAULT_PERKS, LEVELS, perksKey } from "@/lib/loyalty-levels";
import { ClubPricesEditor } from "@/components/admin/ClubPricesEditor";
import { ProfileServicesEditor } from "@/components/admin/ProfileServicesEditor";
import { CLUB_PRICE_EDITOR_KEYS } from "@/lib/club-price-sync";
import { CityForm, GeographyPanel } from "@/components/admin/GeographyPanel";
import { useAdminGeography } from "@/components/admin/use-admin-geography";
import { Badge, CARD, Empty, Field, INPUT } from "@/components/admin/ui";
import {
  firstReply,
  isUrgent,
  leadContactLinks,
  lossBreakdown,
  LOSS_REASONS,
  type LossReason,
  waitingFor,
  withWhatsAppText,
} from "@/lib/lead-contact";
import {
  adminChatInvite,
  adminGetContacts,
  adminSaveContacts,
  type AdminContacts,
} from "@/lib/model-chat.server";
import {
  CONTACT_VISIBILITY,
  VISIBILITY_HINT,
  VISIBILITY_LABEL,
  checkContacts,
  type ContactVisibility,
} from "@/lib/contacts";

// Panels the owner opens now and then load on demand: the admin opens on the
// overview, so these stay out of its first download.
const PassPanel = lazy(() =>
  import("@/components/admin/PassPanel").then((m) => ({ default: m.PassPanel })),
);
const PassReturnPanel = lazy(() =>
  import("@/components/admin/PassReturnPanel").then((m) => ({ default: m.PassReturnPanel })),
);
const BaseReturnPanel = lazy(() =>
  import("@/components/admin/BaseReturnPanel").then((m) => ({ default: m.BaseReturnPanel })),
);
const BroadcastPanel = lazy(() =>
  import("@/components/admin/BroadcastPanel").then((m) => ({ default: m.BroadcastPanel })),
);
const ImportQueuePanel = lazy(() =>
  import("@/components/admin/ImportQueuePanel").then((m) => ({ default: m.ImportQueuePanel })),
);
const ClubPaymentsPanel = lazy(() =>
  import("@/components/admin/ClubPaymentsPanel").then((m) => ({ default: m.ClubPaymentsPanel })),
);
const PlacementPanel = lazy(() =>
  import("@/components/admin/PlacementPanel").then((m) => ({ default: m.PlacementPanel })),
);
const DealsPanel = lazy(() =>
  import("@/components/admin/DealsPanel").then((m) => ({ default: m.DealsPanel })),
);
const LivePanel = lazy(() =>
  import("@/components/admin/LivePanel").then((m) => ({ default: m.LivePanel })),
);
const ChatsPanel = lazy(() =>
  import("@/components/admin/ChatsPanel").then((m) => ({ default: m.ChatsPanel })),
);
const TrustToolsPanel = lazy(() =>
  import("@/components/admin/TrustToolsPanel").then((m) => ({ default: m.TrustToolsPanel })),
);
const TrustReviewPanel = lazy(() =>
  import("@/components/admin/TrustReviewPanel").then((m) => ({ default: m.TrustReviewPanel })),
);
const AnalyticsPanel = lazy(() =>
  import("@/components/admin/AnalyticsPanel").then((m) => ({ default: m.AnalyticsPanel })),
);
const MarketingPanel = lazy(() =>
  import("@/components/admin/MarketingPanel").then((m) => ({ default: m.MarketingPanel })),
);
const HealthPanel = lazy(() =>
  import("@/components/admin/HealthPanel").then((m) => ({ default: m.HealthPanel })),
);
const TeamPanel = lazy(() =>
  import("@/components/admin/TeamPanel").then((m) => ({ default: m.TeamPanel })),
);
const AiStaffPanel = lazy(() =>
  import("@/components/admin/AiStaffPanel").then((m) => ({ default: m.AiStaffPanel })),
);
const FeatureFlagsPanel = lazy(() =>
  import("@/components/admin/FeatureFlagsPanel").then((m) => ({ default: m.FeatureFlagsPanel })),
);
const AuditPanel = lazy(() =>
  import("@/components/admin/AuditPanel").then((m) => ({ default: m.AuditPanel })),
);
const CuratedDropsPanel = lazy(() =>
  import("@/components/admin/CuratedDropsPanel").then((m) => ({ default: m.CuratedDropsPanel })),
);
const ServicesAdmin = lazy(() =>
  import("@/components/admin/ServicesAdmin").then((m) => ({ default: m.ServicesAdmin })),
);
const AutoMessagesPanel = lazy(() =>
  import("@/components/admin/AutoMessagesPanel").then((m) => ({ default: m.AutoMessagesPanel })),
);

export const Route = createFileRoute("/admin")({
  head: () => ({
    meta: [{ title: `Admin — ${BRAND.name}` }, { name: "robots", content: "noindex, nofollow" }],
  }),
  component: AdminPage,
});

const initData = () => getInitData();

type LaunchCtx = ReturnType<typeof launchContext>;
type AccessView = AdminAccess & { launch?: LaunchCtx };

/**
 * Wait for the Telegram SDK + initData before asking the server, so a slow
 * telegram-web-app.js never produces a false "access denied".
 */
async function resolveAccess(): Promise<AccessView> {
  // Without initData (the website) the server checks the Telegram sign-in
  // cookie set on "My profile".
  const data = await waitForInitData(3000);
  const res = await checkAdmin({ data: { initData: data } });
  // Only a definite answer changes the footer shortcut.
  if (res.admin || res.reason === "not_admin") rememberAdmin(res.admin);
  return { ...res, launch: launchContext() };
}

function AdminPage() {
  const nav = useNavigate();
  const [launchParams] = useState(() =>
    typeof window === "undefined"
      ? new URLSearchParams()
      : new URLSearchParams(window.location.search),
  );
  // Opened from the bot's "client card" button: /admin?client=<id>.
  const [openClient] = useState(() => launchParams.get("client"));
  const [openProfile] = useState(() => launchParams.get("profile"));
  useBackButton(() => nav({ to: "/" }));

  const {
    data: access,
    isLoading,
    isFetching,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["admin-access"],
    queryFn: resolveAccess,
    // Only a positive answer is worth keeping; a denial is re-checked on every
    // mount and never served from cache.
    staleTime: (q) => (q.state.data?.admin ? 5 * 60_000 : 0),
    gcTime: 5 * 60_000,
    retry: false,
    refetchOnWindowFocus: (q) => !q.state.data?.admin,
  });

  const retry = () => {
    haptic.tap();
    void refetch();
  };

  if (isLoading) {
    return (
      <div className="pt-16 container-luxe text-center text-ivory/60" role="status">
        <h1 className="sr-only">Администрирование</h1>
        Проверка доступа…
      </div>
    );
  }

  if (isError) {
    return (
      <AccessDenied
        title="Не удалось проверить доступ"
        lines={["Сервер не ответил. Проверьте соединение и попробуйте ещё раз."]}
        onRetry={retry}
        busy={isFetching}
      />
    );
  }

  if (!access?.admin) {
    const info = describeDenial(access);
    return (
      <AccessDenied
        title="Доступ ограничен"
        lines={info.lines}
        code={info.code}
        onRetry={retry}
        busy={isFetching}
      />
    );
  }

  return (
    <AdminWorkspace
      access={access}
      launchParams={launchParams}
      openClient={openClient}
      openProfile={openProfile}
    />
  );
}

function AdminWorkspace({
  access,
  launchParams,
  openClient,
  openProfile,
}: {
  access: Extract<AccessView, { admin: true }>;
  launchParams: URLSearchParams;
  openClient: string | null;
  openProfile: string | null;
}) {
  // Bot links can open a specific workspace directly.
  const [tab, setTab] = useState<Tab>(() => initialTab(launchParams));
  const [newProfile, setNewProfile] = useState(0);
  const { brand } = useI18n();

  // Managers see only the sections the owner gave them permissions for.
  const owner = access.owner !== false;
  const perms = new Set<StaffPerm>(access.perms ?? []);

  const tabs = TABS.filter((t) => (t.ownerOnly ? owner : t.perm ? perms.has(t.perm) : true));
  const allowed = new Set(tabs.map((t) => t.id));
  // A manager without the "leads" right has no inbox: fall back to the first tab.
  const current = tabs.some((t) => t.id === tab) ? tab : tabs[0]?.id;
  const currentDef = tabs.find((t) => t.id === current);
  const counts = useAttention(initData, access.dbReady ? allowed : new Set());
  // From a request straight to the client's conversation or to the profile.
  const [chatClient, setChatClient] = useState<string | null>(null);
  const [profileJump, setProfileJump] = useState<string | null>(null);
  const [clientJump, setClientJump] = useState<string | null>(null);
  const go = (next: Tab) => {
    haptic.tap();
    setChatClient(null);
    setProfileJump(null);
    setClientJump(null);
    setTab(next);
    rememberTab(next);
  };
  const openChat = (clientId: string) => {
    go("inbox");
    setChatClient(clientId);
  };
  const openClientCard = (clientId: string) => {
    go("clients");
    setClientJump(clientId);
  };
  const openProfileEditor = (profileId: string) => {
    go("profiles");
    setProfileJump(profileId);
  };
  const onlyOverview = tabs.length <= 1;
  useNewLeadsAlert(counts.leads, () => go("leads"));

  return (
    <section className="admin-root pt-4 pb-12">
      <div className="container-luxe">
        <header className="flex items-center justify-between gap-3 mb-4">
          <div className="min-w-0">
            <p className="meta text-brand">{plainBrandName(brand.name)}</p>
            <h1 className="font-serif text-[1.5rem] sm:text-[1.875rem] leading-tight text-ink mt-0.5">
              {owner ? "Кабинет владельца" : "Кабинет менеджера"}
            </h1>
          </div>
          <Badge tone={access.dbReady ? "ok" : "warn"}>
            <span
              className={`w-1.5 h-1.5 rounded-full ${access.dbReady ? "bg-emerald-400" : "bg-amber-400"}`}
              aria-hidden="true"
            />
            {access.dbReady ? "Онлайн" : "Без базы"}
          </Badge>
        </header>
        {!access.dbReady && (
          <p className="text-[0.8125rem] rounded-xl border border-amber-400/30 bg-amber-400/10 text-amber-200 px-3.5 py-2.5 mb-4">
            База данных не подключена: задайте <code>DATABASE_URL</code> в Railway, иначе изменения
            не сохранятся.
          </p>
        )}

        <AdminLinksProvider
          value={{
            openProfile: allowed.has("profiles") ? openProfileEditor : undefined,
            openChat: allowed.has("inbox") ? openChat : undefined,
          }}
        >
          <div className="lg:grid lg:grid-cols-[13.5rem_minmax(0,1fr)] lg:gap-8">
            {!onlyOverview && <AdminNav tabs={tabs} current={current} counts={counts} onGo={go} />}
            <div className="min-w-0 lg:col-start-2">
              {currentDef && <SectionHead tab={currentDef} />}
              {onlyOverview && (
                <p className={`${CARD} px-4 py-6 mb-4 text-center text-ink-muted`}>
                  Владелец пока не выдал вам ни одного права. Попросите его включить нужные разделы
                  в «Команде».
                </p>
              )}
              <Suspense
                fallback={
                  <p className={`${CARD} px-4 py-6 text-center text-ink-muted`}>Загрузка…</p>
                }
              >
                {current === "inbox" ? (
                  <InboxPanel key={chatClient ?? "inbox"} openId={chatClient ?? openClient} />
                ) : current === "live" ? (
                  <LivePanel onOpenClient={allowed.has("clients") ? openClientCard : undefined} />
                ) : current === "deals" ? (
                  <DealsPanel onOpenClient={allowed.has("clients") ? openClientCard : undefined} />
                ) : current === "overview" ? (
                  onlyOverview ? null : (
                    <OverviewPanel
                      counts={counts}
                      allowed={allowed}
                      owner={owner}
                      initData={initData}
                      onGo={go}
                      onNewProfile={() => {
                        setNewProfile((n) => n + 1);
                        go("profiles");
                      }}
                    />
                  )
                ) : current === "clients" ? (
                  <ClientsAdmin key={clientJump ?? "clients"} openId={clientJump ?? openClient} />
                ) : current === "profiles" ? (
                  <ProfilesAdmin
                    key={`${newProfile}:${profileJump ?? ""}`}
                    initialProfileId={profileJump ?? openProfile}
                    startCreating={newProfile > 0}
                  />
                ) : current === "base" ? (
                  <div className="space-y-10">
                    <PassPanel />
                    <PassReturnPanel />
                    <BaseReturnPanel />
                  </div>
                ) : current === "broadcast" ? (
                  <BroadcastPanel />
                ) : current === "imports" ? (
                  <ImportQueuePanel />
                ) : current === "leads" ? (
                  <LeadsAdmin
                    owner={owner}
                    onOpenChat={allowed.has("inbox") ? openChat : undefined}
                    onOpenProfile={allowed.has("profiles") ? openProfileEditor : undefined}
                  />
                ) : current === "geo" ? (
                  <GeographyPanel owner={owner} />
                ) : current === "placement" ? (
                  <div className="space-y-10">
                    <ClubPaymentsPanel initData={initData} />
                    <PlacementPanel initData={initData} />
                  </div>
                ) : current === "chats" ? (
                  <ChatsPanel initData={initData} />
                ) : current === "trust" ? (
                  <div className="space-y-4">
                    <TrustToolsPanel initData={initData} />
                    <TrustReviewPanel initData={initData} />
                  </div>
                ) : current === "stats" ? (
                  <AnalyticsPanel initData={initData} />
                ) : current === "marketing" ? (
                  <MarketingPanel owner={owner} perms={perms} />
                ) : current === "health" ? (
                  <HealthPanel initData={initData} />
                ) : current === "reviews" ? (
                  <ReviewsAdmin />
                ) : current === "texts" ? (
                  <TextsAdmin />
                ) : current === "team" ? (
                  <TeamPanel initData={initData} />
                ) : current === "flags" ? (
                  <FeatureFlagsPanel />
                ) : current === "audit" ? (
                  <AuditPanel />
                ) : current === "drops" ? (
                  <CuratedDropsPanel />
                ) : current === "ai" ? (
                  <AiStaffPanel />
                ) : current === "settings" ? (
                  <SettingsAdmin />
                ) : current === "services" ? (
                  <ServicesAdmin />
                ) : current === "auto" ? (
                  <AutoMessagesPanel />
                ) : null}
              </Suspense>
            </div>
          </div>
        </AdminLinksProvider>
      </div>
    </section>
  );
}

const TAB_KEY = "tc:admin-tab";

/** Tab to open: a bot link (?tab=, ?profile=) first, then the last one used. */
function initialTab(params: URLSearchParams): Tab {
  const fromUrl = params.get("tab");
  if (fromUrl && TAB_IDS.has(fromUrl)) return fromUrl as Tab;
  if (params.has("profile")) return "profiles";
  if (params.has("client")) return "inbox";
  try {
    const saved = localStorage.getItem(TAB_KEY);
    if (saved && TAB_IDS.has(saved)) return saved as Tab;
  } catch {
    /* storage blocked */
  }
  return "inbox";
}

function rememberTab(tab: Tab) {
  try {
    localStorage.setItem(TAB_KEY, tab);
  } catch {
    /* storage blocked */
  }
}

function describeDenial(a: AccessView | undefined): { lines: React.ReactNode[]; code?: string } {
  if (!a || a.admin) return { lines: ["Неизвестная ошибка. Попробуйте ещё раз."] };
  const openViaBot = (
    <>
      Отправьте боту команду <code className="text-gold">/admin</code> и нажмите кнопку «Открыть
      админку» — она передаёт подписанные данные Telegram.
    </>
  );
  switch (a.reason) {
    case "no_init_data": {
      const where =
        a.launch === "no_sdk"
          ? "Telegram SDK не загрузился — страница открыта не как Mini App."
          : a.launch === "browser"
            ? "Страница открыта в обычном браузере, а не внутри Telegram."
            : "Telegram не передал данные авторизации. Так бывает, если приложение открыто по ссылке или кнопкой клавиатуры под полем ввода.";
      if (a.launch !== "telegram")
        return {
          code: "no_init_data",
          lines: [
            "Вы не вошли на сайте.",
            <>
              Откройте{" "}
              <a href="/me" className="text-gold underline">
                «Мой профиль»
              </a>
              , войдите через Telegram под аккаунтом администратора и нажмите «Админка». Или
              откройте админку в боте: {openViaBot}
            </>,
          ],
        };
      return {
        code: "no_init_data",
        lines: [where, <>Откройте админку через кнопку бота, а не по ссылке. {openViaBot}</>],
      };
    }
    case "bad_signature":
      return {
        code: "bad_signature",
        lines: [
          "Подпись не совпала — Mini App открыт из другого бота, чем тот, чей BOT_TOKEN задан на сервере.",
          <>
            Проверьте, что <code className="text-gold">BOT_TOKEN</code> на Railway принадлежит тому
            же боту, в котором настроен Mini App, и откройте админку командой{" "}
            <code className="text-gold">/admin</code> в этом боте.
          </>,
        ],
      };
    case "expired":
      return {
        code: "expired",
        lines: [
          `Данные авторизации устарели${a.ageHours !== undefined ? ` (${a.ageHours} ч)` : ""} — они действительны 24 часа.`,
          "Закройте Mini App полностью и откройте его заново из бота.",
          openViaBot,
        ],
      };
    case "not_admin": {
      const who = a.user
        ? `${a.user.first_name ?? "Пользователь"}${a.user.username ? ` (@${a.user.username})` : ""}`
        : "Пользователь";
      return {
        code: "not_admin",
        lines: [
          <>
            {who}, ваш Telegram ID:{" "}
            <code className="text-gold select-all">{a.user?.id ?? "—"}</code>
          </>,
          a.adminsConfigured ? (
            // Anyone can open /admin: once owners are set, a stranger learns
            // nothing about how the server is configured.
            <>
              Это служебный раздел команды агентства. Если вы менеджер, назовите владельцу этот ID:
              он добавит вас в разделе «Команда».
            </>
          ) : (
            <>
              Переменная <code className="text-gold">ADMIN_IDS</code> на сервере пуста или задана
              неверно. Укажите в ней этот ID на Railway и перезапустите сервис.
            </>
          ),
        ],
      };
    }
    case "no_bot_token":
      return {
        code: "no_bot_token",
        lines: [
          <>
            На сервере не задан <code className="text-gold">BOT_TOKEN</code> — проверить подпись
            Telegram невозможно. Добавьте его в переменные Railway и перезапустите сервис.
          </>,
        ],
      };
  }
}

function AccessDenied({
  title,
  lines,
  code,
  onRetry,
  busy,
}: {
  title: string;
  lines: React.ReactNode[];
  code?: string;
  onRetry: () => void;
  busy: boolean;
}) {
  return (
    <div className="pt-16 pb-10 container-luxe text-center">
      <h1 className="serif text-3xl text-ivory mb-4">{title}</h1>
      <div className="max-w-sm mx-auto space-y-3 text-sm text-ivory/60 leading-relaxed">
        {lines.map((l, i) => (
          <p key={i}>{l}</p>
        ))}
      </div>
      <button
        onClick={onRetry}
        disabled={busy}
        className="mt-6 px-6 py-2.5 rounded-xl border border-line-strong text-gold text-[0.8125rem] font-medium disabled:opacity-60"
      >
        {busy ? "Проверка…" : "Повторить"}
      </button>
      {code && <div className="mt-4 text-[0.75rem] font-medium text-ivory/60">Код: {code}</div>}
    </div>
  );
}

/** Below this a profile looks thin to a guest choosing whom to request. */
const FEW_PHOTOS = 3;

type ProfileFilter = "all" | "published" | "draft" | "closed" | "top" | "nophoto" | "fewphoto";
const PROFILE_FILTERS: Record<
  ProfileFilter,
  { label: string; test: (p: AdminProfile) => boolean }
> = {
  all: { label: "Все", test: () => true },
  published: { label: "На сайте", test: (p) => p.status === "published" },
  draft: { label: "Скрытые", test: (p) => p.status !== "published" },
  closed: { label: "Закрытый каталог", test: (p) => p.private },
  top: { label: "В топе", test: (p) => isTopNow(p) },
  nophoto: { label: "Без фото", test: (p) => p.photoCount === 0 },
  fewphoto: {
    label: `Меньше ${FEW_PHOTOS} фото`,
    test: (p) => p.photoCount > 0 && p.photoCount < FEW_PHOTOS,
  },
};

/**
 * One more new request while the panel is open: a toast with a shortcut, and
 * "(N)" in the browser tab title. The count itself refreshes every 30 s.
 */
function useNewLeadsAlert(count: number | undefined, onOpen: () => void) {
  const qc = useQueryClient();
  const seen = useRef<number | null>(null);
  const open = useRef(onOpen);
  open.current = onOpen;
  useEffect(() => {
    if (count === undefined) return;
    if (seen.current !== null && count > seen.current) {
      haptic.success();
      void qc.invalidateQueries({ queryKey: ["admin-leads"] });
      toast.success(count - seen.current > 1 ? "Новые заявки" : "Новая заявка", {
        action: { label: "Открыть", onClick: () => open.current() },
      });
    }
    seen.current = count;
  }, [count, qc]);
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\)\s*/, "");
    document.title = count ? `(${count}) ${base}` : base;
  }, [count]);
}

function ProfilesAdmin({
  initialProfileId = null,
  startCreating = false,
}: {
  initialProfileId?: string | null;
  startCreating?: boolean;
}) {
  const [filter, setFilter] = useState<ProfileFilter>("all");
  const [city, setCity] = useState("");
  const [q, setQ] = useState("");
  // Bulk mode: pick several profiles, then change a field for all of them.
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkOpen, setBulkOpen] = useState(false);
  const qc = useQueryClient();
  const { data: profiles, isLoading } = useQuery({
    queryKey: ["admin-profiles"],
    queryFn: () => adminListProfiles({ data: { initData: initData() } }),
  });
  const [editing, setEditing] = useState<string | null>(initialProfileId);
  const [creating, setCreating] = useState(startCreating);
  const [justCreated, setJustCreated] = useState<string | null>(null);
  // Back from the editor: the list scrolls to where the owner left it.
  const listScroll = useRef(0);
  const openEditor = (id: string) => {
    listScroll.current = window.scrollY;
    setJustCreated(null);
    setEditing(id);
  };
  const closeEditor = () => {
    setEditing(null);
    setCreating(false);
    const y = listScroll.current;
    window.requestAnimationFrame(() => window.scrollTo({ top: y }));
  };

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["admin-profiles"] });
    qc.invalidateQueries({ queryKey: ["admin-stats"] });
    qc.invalidateQueries({ queryKey: ["catalog"] });
  };

  const patch = useMutation({
    mutationFn: (v: { id: string; patch: Record<string, unknown> }) =>
      adminUpdateProfile({ data: { initData: initData(), id: v.id, patch: v.patch as never } }),
    onSuccess: () => {
      invalidate();
    },
    onError: (e: unknown) => toast.error(errorText(e)),
  });

  const bulk = useMutation({
    mutationFn: (v: { ids: string[]; patch: Record<string, unknown> }) =>
      adminBulkUpdateProfiles({
        data: { initData: initData(), ids: v.ids, patch: v.patch as never },
      }),
    onSuccess: (r) => {
      invalidate();
      if (r.failed.length) toast.error(`Изменено: ${r.updated}, с ошибкой: ${r.failed.length}`);
      else toast.success(`Изменено анкет: ${r.updated}`);
    },
    onError: (e: unknown) => toast.error(errorText(e)),
  });

  const bulkServices = useMutation({
    mutationFn: (v: {
      ids: string[];
      changes: { slug: string; mode: "include" | "exclude" | "default" }[];
    }) =>
      // The server takes at most 100 profiles per call; send larger selections in turns.
      inBatches(v.ids, (profileIds) =>
        adminApplyProfileServiceOverrides({
          data: { initData: initData(), profileIds, changes: v.changes },
        }),
      ),
    onSuccess: (_r, v) => {
      void qc.invalidateQueries({ queryKey: ["admin-effective-services"] });
      toast.success(`Услуги обновлены у ${v.ids.length} анкет`);
    },
    onError: (e: unknown) => {
      void qc.invalidateQueries({ queryKey: ["admin-effective-services"] });
      const done =
        e instanceof BatchFailure && e.done > 0
          ? `. Уже изменено анкет: ${e.done} из ${e.total}, остальные не тронуты`
          : "";
      toast.error(errorText(e) + done);
    },
  });

  const clearSelection = () => {
    setSelected(new Set());
    setSelecting(false);
    setBulkOpen(false);
  };
  const toggleSelected = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const top = useMutation({
    mutationFn: (v: { id: string; days: number }) =>
      adminSetTop({ data: { initData: initData(), ...v } }),
    onSuccess: (_r, v) => {
      toast.success(v.days ? `В топе на ${v.days} дней` : "Убрана из топа");
      invalidate();
    },
    onError: (e: unknown) => toast.error(errorText(e)),
  });

  const announce = useMutation({
    mutationFn: (id: string) => adminAnnounceProfile({ data: { initData: initData(), id } }),
    onSuccess: (r) => {
      if (r.ok) toast.success("Опубликована в канале");
      else
        toast.error(
          "Не получилось: укажите инфо-канал в настройках и сделайте бота его администратором",
        );
      invalidate();
    },
    onError: (e: unknown) => toast.error(errorText(e)),
  });

  const create = useMutation({
    mutationFn: (v: Record<string, unknown>) =>
      adminCreateProfile({ data: { initData: initData(), profile: v as never } }),
    onSuccess: (r, v) => {
      toast.success(
        v.status === "published"
          ? "Анкета создана и опубликована. Добавьте фото"
          : "Анкета создана (скрыта). Добавьте фото",
      );
      setCreating(false);
      // Straight on to the new profile's photos, not back to the list.
      setJustCreated(r.id);
      setEditing(r.id);
      invalidate();
    },
    onError: (e: unknown) => toast.error(errorText(e)),
  });

  const del = useMutation({
    mutationFn: (id: string) => adminDeleteProfile({ data: { initData: initData(), id } }),
    onSuccess: () => {
      toast.success("Удалено");
      invalidate();
    },
    onError: (e: unknown) => toast.error(errorText(e)),
  });

  if (isLoading) return <div className={`${CARD} h-40 animate-pulse`} />;

  // Editing or creating is its own screen: the list waits behind «←».
  if (creating) {
    return (
      <ProfileForm
        submitLabel="Создать анкету"
        busy={create.isPending}
        onCancel={closeEditor}
        onSave={(v) => create.mutateAsync(v)}
      />
    );
  }
  if (editing) {
    const edited = profiles?.find((x) => x.id === editing);
    if (!edited) return <div className={`${CARD} h-40 animate-pulse`} />;
    return (
      <ProfileForm
        key={edited.id}
        profile={edited}
        submitLabel="Сохранить"
        busy={patch.isPending}
        focusPhotos={justCreated === edited.id}
        onCancel={closeEditor}
        onSave={(pt) =>
          patch.mutateAsync({ id: edited.id, patch: pt }).then(() => toast.success("Сохранено"))
        }
      />
    );
  }

  const needle = q.trim().toLowerCase();
  // The profile being edited stays on screen even if an edit takes it out of the filter.
  const visible = (profiles ?? []).filter(
    (p) =>
      p.id === editing ||
      (PROFILE_FILTERS[filter].test(p) &&
        (!city || profileCities(p).includes(city)) &&
        (!needle || p.name.toLowerCase().includes(needle))),
  );

  const selectAllVisible = () => setSelected(new Set(visible.map((p) => p.id)));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => {
            haptic.tap();
            listScroll.current = window.scrollY;
            setCreating(true);
          }}
          className="btn-primary btn-compact"
        >
          <Plus className="w-4 h-4" aria-hidden="true" /> Новая анкета
        </button>
        {!!profiles?.length && (
          <button
            type="button"
            onClick={() => {
              haptic.tap();
              if (selecting) clearSelection();
              else setSelecting(true);
            }}
            className={`inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full border text-[0.8125rem] font-medium transition-colors ${
              selecting
                ? "border-gold-line bg-brand-tint text-brand-2"
                : "border-line text-ink-2 hover:text-ink"
            }`}
          >
            <ListChecks className="w-4 h-4" aria-hidden="true" />
            {selecting ? "Выйти из выбора" : "Выбрать несколько"}
          </button>
        )}
        {selecting && (
          <button
            type="button"
            onClick={() => {
              haptic.select();
              if (selected.size === visible.length) setSelected(new Set());
              else selectAllVisible();
            }}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full border border-line text-[0.8125rem] text-ink-2"
          >
            {selected.size === visible.length ? "Снять все" : "Выбрать все"}
          </button>
        )}
      </div>

      {!profiles?.length && (
        <div className="py-10 text-center text-sm text-ivory/60">
          Анкет пока нет. Создайте вручную кнопкой выше или перешлите пост-анкету из канала боту.
        </div>
      )}

      {!!profiles?.length && (
        <div className="space-y-2.5">
          <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
            {(Object.keys(PROFILE_FILTERS) as ProfileFilter[]).map((f) => {
              const n = profiles.filter(PROFILE_FILTERS[f].test).length;
              if (f !== "all" && f !== filter && n === 0) return null;
              return (
                <button
                  key={f}
                  type="button"
                  onClick={() => {
                    haptic.select();
                    setFilter(f);
                  }}
                  className={`shrink-0 inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full border text-[0.8125rem] transition-colors ${
                    filter === f
                      ? "border-gold-line bg-brand-tint text-brand-2"
                      : "border-line text-ink-muted hover:text-ink"
                  }`}
                >
                  {PROFILE_FILTERS[f].label}
                  <span className="tabular-nums opacity-70">{n}</span>
                </button>
              );
            })}
          </div>
          {profiles.length > 5 && (
            <div className="grid gap-2 sm:grid-cols-[1fr_14rem]">
              <input
                className={INPUT}
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Поиск по имени"
                aria-label="Поиск анкет по имени"
              />
              <select
                className={INPUT}
                value={city}
                onChange={(e) => setCity(e.target.value)}
                aria-label="Город"
              >
                <option value="">Все города</option>
                {CITIES.filter((c) => profiles.some((p) => profileCities(p).includes(c.slug))).map(
                  (c) => (
                    <option key={c.slug} value={c.slug}>
                      {c.ru}
                    </option>
                  ),
                )}
              </select>
            </div>
          )}
        </div>
      )}

      {!!profiles?.length && visible.length === 0 && (
        <Empty>
          Под этот фильтр анкет нет.{" "}
          <button
            type="button"
            className="link-line text-ink"
            onClick={() => {
              setFilter("all");
              setCity("");
              setQ("");
            }}
          >
            Показать все
          </button>
        </Empty>
      )}

      {visible.map((p) => (
        <div
          key={p.id}
          className={`${CARD} flex flex-wrap gap-3.5 p-3.5 ${
            selecting && selected.has(p.id) ? "ring-2 ring-brand" : ""
          }`}
        >
          {selecting && (
            <button
              type="button"
              aria-pressed={selected.has(p.id)}
              aria-label={selected.has(p.id) ? `Снять выбор ${p.name}` : `Выбрать ${p.name}`}
              onClick={() => {
                haptic.select();
                toggleSelected(p.id);
              }}
              className="self-center shrink-0 text-brand-2"
            >
              {selected.has(p.id) ? (
                <CheckSquare className="w-6 h-6" aria-hidden="true" />
              ) : (
                <Square className="w-6 h-6 text-ink-muted" aria-hidden="true" />
              )}
            </button>
          )}
          {/* The photo and the name open the editor, as a tap on a profile would. */}
          <button
            type="button"
            onClick={() => {
              haptic.tap();
              if (selecting) toggleSelected(p.id);
              else openEditor(p.id);
            }}
            aria-label={`Изменить анкету ${p.name}`}
            className="w-[4.5rem] h-24 shrink-0 rounded-xl bg-paper-2 overflow-hidden"
          >
            {p.cover ? (
              <img src={photoSrc(p.cover, 480)} alt="" className="w-full h-full object-cover" />
            ) : (
              <span className="w-full h-full grid place-items-center serif text-2xl text-gold/30">
                {p.name[0]}
              </span>
            )}
          </button>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  haptic.tap();
                  if (selecting) toggleSelected(p.id);
                  else openEditor(p.id);
                }}
                className="font-serif text-lg text-ink truncate text-start"
              >
                {p.name}
              </button>
              <span className="text-ivory/50 text-sm">{p.age}</span>
              {p.featured && <Star className="w-3.5 h-3.5 text-gold" fill="currentColor" />}
              {p.private && (
                <Lock className="w-3.5 h-3.5 text-gold" aria-label="Закрытый каталог" />
              )}
              {inTop(p) && (
                <span className="text-[0.75rem] font-medium text-gold">
                  топ до {topDay(p.top_until!)}
                </span>
              )}
            </div>
            <div className="text-[11px] text-ivory/50 mt-0.5">
              {(p.locations?.length
                ? p.locations.map((location) => location.city_slug)
                : [p.city_slug]
              )
                .map((slug) => getCity(slug)?.ru ?? slug)
                .join(" · ")}{" "}
              ·{" "}
              <span className={p.photoCount < FEW_PHOTOS ? "text-amber-300" : undefined}>
                фото: {p.photoCount}
              </span>{" "}
              ·{" "}
              <span className={p.status === "published" ? "text-emerald-300" : "text-amber-300"}>
                {p.status === "published" ? "на сайте" : "скрыта"}
              </span>
            </div>
          </div>
          <div
            className="basis-full grid grid-cols-3 p-0.5 rounded-full border border-line"
            role="radiogroup"
            aria-label="Статус для гостей"
          >
            {AVAILABILITY_OPTIONS.map((o) => {
              const on = p.availability === o.value;
              return (
                <button
                  key={o.value}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => {
                    if (on) return;
                    haptic.select();
                    patch.mutate({ id: p.id, patch: { availability: o.value } });
                  }}
                  className={`min-w-0 rounded-full px-1 py-1.5 text-[0.75rem] font-medium whitespace-nowrap inline-flex items-center justify-center gap-1.5 transition-colors ${
                    on ? "bg-gold/10 text-ivory" : "text-ivory/60"
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 shrink-0 rounded-full ${o.dot}`}
                    aria-hidden="true"
                  />
                  {o.label}
                </button>
              );
            })}
          </div>
          <div className="basis-full flex flex-wrap gap-1.5">
            <ActBtn primary icon={Pencil} label="Изменить" onClick={() => openEditor(p.id)} />
            <ActBtn
              icon={p.status === "published" ? EyeOff : Eye}
              label={p.status === "published" ? "Скрыть" : "Показать на сайте"}
              onClick={() =>
                patch.mutate({
                  id: p.id,
                  patch: { status: p.status === "published" ? "draft" : "published" },
                })
              }
            />
            <ActBtn
              icon={Star}
              on={p.featured}
              label={p.featured ? "В избранном" : "В избранное"}
              onClick={() => patch.mutate({ id: p.id, patch: { featured: !p.featured } })}
            />
            <ActBtn
              icon={Crown}
              on={inTop(p)}
              label={inTop(p) ? "Убрать из топа" : "В топ на 7 дней"}
              onClick={() => top.mutate({ id: p.id, days: inTop(p) ? 0 : 7 })}
            />
            {/* Rarer actions (and delete) fold away: eight pills made five
                  rows per profile on a phone. */}
            <MoreActions>
              {p.status === "published" && !p.private && (
                <ActBtn
                  icon={ExternalLink}
                  label="Как видит гость"
                  onClick={() => openExternal(`/profiles/${encodeURIComponent(p.id)}`)}
                />
              )}
              {p.status === "published" && !p.private && !(Number(p.channel_message_id) > 0) && (
                <ActBtn
                  icon={Megaphone}
                  label="Опубликовать в канале"
                  onClick={() => announce.mutate(p.id)}
                />
              )}
              <ActBtn
                icon={p.private ? LockOpen : Lock}
                label={p.private ? "В открытый каталог" : "В закрытый каталог"}
                onClick={() => {
                  // Opening a paid profile to everyone (and announcing it in
                  // the channel) is not undoable for those who saw it.
                  const toggle = () => patch.mutate({ id: p.id, patch: { private: !p.private } });
                  if (!p.private) return toggle();
                  void confirmAction(
                    `Перенести «${p.name}» в открытый каталог? Анкету увидят все гости сайта, а опубликованная — уйдёт и в инфо-канал.`,
                  ).then((ok) => ok && toggle());
                }}
              />
              <ActBtn
                icon={Trash2}
                danger
                label="Удалить"
                onClick={() => {
                  void confirmAction(`Удалить анкету «${p.name}»?`).then(
                    (ok) => ok && del.mutate(p.id),
                  );
                }}
              />
            </MoreActions>
          </div>
        </div>
      ))}

      {selecting && selected.size > 0 && (
        <div
          className="sticky z-30 -mx-1 flex flex-wrap items-center gap-2 px-1 py-2.5 surface-blur border-t border-line"
          style={{ bottom: "calc(var(--safe-bottom) + 0.5rem)" }}
        >
          <span className="text-[0.8125rem] font-medium text-ink">Выбрано: {selected.size}</span>
          <button
            type="button"
            className="ml-auto btn-primary btn-compact"
            onClick={() => {
              haptic.tap();
              setBulkOpen(true);
            }}
          >
            <Pencil className="w-4 h-4" aria-hidden="true" /> Изменить выбранные
          </button>
          <button
            type="button"
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full border border-line text-[0.8125rem] text-ink-2"
            onClick={clearSelection}
          >
            Отмена
          </button>
        </div>
      )}

      {bulkOpen && (
        <BulkEditPanel
          count={selected.size}
          busy={bulk.isPending || bulkServices.isPending}
          onClose={() => setBulkOpen(false)}
          onApply={(patch) => bulk.mutate({ ids: [...selected], patch })}
          onApplyServices={(changes) => bulkServices.mutate({ ids: [...selected], changes })}
        />
      )}
    </div>
  );
}

/** Bulk editor: one change applied to every selected profile. "—" leaves a
 *  field untouched, so only the fields the admin sets are sent. */
function BulkEditPanel({
  count,
  busy,
  onClose,
  onApply,
  onApplyServices,
}: {
  count: number;
  busy: boolean;
  onClose: () => void;
  onApply: (patch: Record<string, unknown>) => void;
  onApplyServices: (changes: { slug: string; mode: "include" | "exclude" | "default" }[]) => void;
}) {
  const [city, setCity] = useState("");
  const [availability, setAvailability] = useState("");
  const [travel, setTravel] = useState("");
  const [featured, setFeatured] = useState("");
  const [priv, setPriv] = useState("");
  const [status, setStatus] = useState("");
  const [owner, setOwner] = useState("");
  const [priceFrom, setPriceFrom] = useState("");
  const [priceCurrency, setPriceCurrency] = useState<string>(PRICE_CURRENCIES[0]);
  const [priceUnit, setPriceUnit] = useState<string>(PRICE_UNITS[0]);
  const [svc, setSvc] = useState<Record<string, "include" | "exclude" | "default">>({});

  const catalog = useQuery({
    queryKey: ["admin-service-catalog"],
    queryFn: () => adminListServiceCatalog({ data: { initData: initData() } }),
    staleTime: 60_000,
  });

  const buildPatch = (): Record<string, unknown> => {
    const patch: Record<string, unknown> = {};
    if (city) patch.city_slug = city;
    if (availability) patch.availability = availability;
    if (travel) patch.travel_available = travel === "yes";
    if (featured) patch.featured = featured === "yes";
    if (priv) patch.private = priv === "yes";
    if (status) patch.status = status;
    if (owner) patch.owner_kind = owner === "none" ? null : owner;
    if (priceFrom.trim()) {
      const n = Number(priceFrom);
      if (Number.isFinite(n) && n > 0) {
        patch.price_from = Math.round(n);
        patch.price_currency = priceCurrency;
        patch.price_unit = priceUnit;
      }
    }
    return patch;
  };

  const svcChanges = Object.entries(svc).map(([slug, mode]) => ({ slug, mode }));

  const applyFields = () => {
    const patch = buildPatch();
    if (!Object.keys(patch).length) {
      toast.error("Выберите хотя бы одно поле для изменения");
      return;
    }
    onApply(patch);
  };

  const sel = "h-9 rounded-xl border border-line bg-paper px-2 text-[0.8125rem] text-ink";

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4">
      <div
        className={`${CARD} w-full sm:max-w-lg max-h-[88vh] overflow-y-auto p-4 space-y-4 rounded-b-none sm:rounded-2xl`}
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-serif text-xl text-ink">Изменить {count} анкет</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="grid h-9 w-9 place-items-center rounded-full border border-line text-ink-2"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
        <p className="text-[0.75rem] leading-relaxed text-ink-muted">
          «—» оставляет поле без изменений. Имя, описание и фото правятся только в отдельной анкете.
        </p>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-[0.75rem] text-ink-2">
            Город
            <select className={sel} value={city} onChange={(e) => setCity(e.target.value)}>
              <option value="">— не менять</option>
              {CITIES.map((c) => (
                <option key={c.slug} value={c.slug}>
                  {c.ru}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-[0.75rem] text-ink-2">
            Статус для гостей
            <select
              className={sel}
              value={availability}
              onChange={(e) => setAvailability(e.target.value)}
            >
              <option value="">— не менять</option>
              <option value="available">Свободна</option>
              <option value="limited">По записи</option>
              <option value="unavailable">Занята</option>
            </select>
          </label>
          <label className="grid gap-1 text-[0.75rem] text-ink-2">
            Поездки
            <select className={sel} value={travel} onChange={(e) => setTravel(e.target.value)}>
              <option value="">— не менять</option>
              <option value="yes">Да</option>
              <option value="no">Нет</option>
            </select>
          </label>
          <label className="grid gap-1 text-[0.75rem] text-ink-2">
            В избранном
            <select className={sel} value={featured} onChange={(e) => setFeatured(e.target.value)}>
              <option value="">— не менять</option>
              <option value="yes">Да</option>
              <option value="no">Нет</option>
            </select>
          </label>
          <label className="grid gap-1 text-[0.75rem] text-ink-2">
            Публикация
            <select className={sel} value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">— не менять</option>
              <option value="published">На сайте</option>
              <option value="draft">Скрыта</option>
            </select>
          </label>
          <label className="grid gap-1 text-[0.75rem] text-ink-2">
            Каталог
            <select className={sel} value={priv} onChange={(e) => setPriv(e.target.value)}>
              <option value="">— не менять</option>
              <option value="no">Открытый</option>
              <option value="yes">Закрытый</option>
            </select>
          </label>
        </div>

        <div className="grid gap-1 text-[0.75rem] text-ink-2">
          Бюджет (от)
          <div className="flex gap-2">
            <input
              className={`${INPUT} flex-1`}
              inputMode="numeric"
              value={priceFrom}
              placeholder="— не менять"
              aria-label="Бюджет от"
              onChange={(e) => setPriceFrom(e.target.value.replace(/[^\d]/g, ""))}
            />
            <select
              className={sel}
              value={priceCurrency}
              onChange={(e) => setPriceCurrency(e.target.value)}
              aria-label="Валюта"
            >
              {PRICE_CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <select
              className={sel}
              value={priceUnit}
              onChange={(e) => setPriceUnit(e.target.value)}
              aria-label="Единица"
            >
              {PRICE_UNITS.map((u) => (
                <option key={u} value={u}>
                  {PRICE_UNIT_ADMIN[u]}
                </option>
              ))}
            </select>
          </div>
        </div>

        <button type="button" className="btn-primary w-full" disabled={busy} onClick={applyFields}>
          <Save className="w-4 h-4" aria-hidden="true" /> Применить к {count} анкетам
        </button>

        <div className="space-y-2 border-t border-line pt-3">
          <p className="text-[0.8125rem] font-medium text-ink">Услуги</p>
          <p className="text-[0.75rem] leading-relaxed text-ink-muted">
            «Как у всех» убирает своё правило анкеты и возвращает общий список.
          </p>
          {catalog.isLoading ? (
            <p className="text-sm text-ink-muted">Загрузка…</p>
          ) : (
            <div className="space-y-1.5">
              {(catalog.data ?? []).map((s) => (
                <div key={s.slug} className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate text-[0.8125rem] text-ink-2">{s.title.ru}</span>
                  <select
                    className={sel}
                    value={svc[s.slug] ?? ""}
                    aria-label={`Услуга ${s.title.ru}`}
                    onChange={(e) =>
                      setSvc((prev) => {
                        const next = { ...prev };
                        if (!e.target.value) delete next[s.slug];
                        else next[s.slug] = e.target.value as "include" | "exclude" | "default";
                        return next;
                      })
                    }
                  >
                    <option value="">— не менять</option>
                    <option value="include">Включить</option>
                    <option value="exclude">Выключить</option>
                    <option value="default">Как у всех</option>
                  </select>
                </div>
              ))}
            </div>
          )}
          <button
            type="button"
            className="btn-secondary w-full"
            disabled={busy || svcChanges.length === 0}
            onClick={() => onApplyServices(svcChanges)}
          >
            Применить услуги к {count} анкетам
          </button>
        </div>
      </div>
    </div>
  );
}

const inTop = (p: AdminProfile) => isTopNow(p);

const profileCities = (p: AdminProfile): string[] =>
  p.locations?.length ? p.locations.map((l) => l.city_slug) : [p.city_slug];

const AVAILABILITY_OPTIONS: { value: AdminProfile["availability"]; label: string; dot: string }[] =
  [
    { value: "available", label: "Свободна", dot: "bg-emerald-400" },
    { value: "limited", label: "По записи", dot: "bg-amber-400" },
    { value: "unavailable", label: "Занята", dot: "bg-red-400" },
  ];

const topDay = (iso: string) =>
  new Date(iso).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" });

/** «Ещё»: rarer profile actions (and delete) stay one tap away instead of
 *  making five rows of pills per profile on a phone. */
function MoreActions({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          haptic.tap();
          setOpen((v) => !v);
        }}
        className="inline-flex items-center gap-1 h-9 px-3 rounded-full border border-line text-[0.75rem] font-medium text-ink-2"
      >
        <MoreHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
        {open ? "Меньше" : "Ещё"}
      </button>
      {open && children}
    </>
  );
}

/** A small labelled action: on a phone there is no hover, so icons alone are guesswork. */
function ActBtn({
  icon: Icon,
  label,
  onClick,
  on,
  primary,
  danger,
}: {
  icon: typeof Users;
  label: string;
  onClick: () => void;
  on?: boolean;
  primary?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={() => {
        haptic.tap();
        onClick();
      }}
      className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-full border text-[0.75rem] font-medium transition-colors ${
        primary
          ? "border-gold-line bg-brand-tint text-brand-2 hover:bg-brand/20"
          : on
            ? "border-gold-line text-brand-2"
            : danger
              ? "border-line text-ink-muted hover:text-rose-300 hover:border-rose-300/40"
              : "border-line text-ink-2 hover:text-ink hover:border-gold-line"
      }`}
    >
      <Icon
        className="w-3.5 h-3.5"
        fill={on && Icon === Star ? "currentColor" : "none"}
        aria-hidden="true"
      />
      {label}
    </button>
  );
}

function IconBtn({
  children,
  onClick,
  title,
  danger,
  disabled,
}: {
  children: React.ReactNode;
  onClick: () => void;
  title: string;
  danger?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={() => {
        haptic.tap();
        onClick();
      }}
      className={`w-9 h-9 grid place-items-center rounded-full border border-line transition-colors disabled:opacity-40 ${
        danger
          ? "text-ink-muted hover:text-rose-300 hover:border-rose-300/40"
          : "text-ink-muted hover:text-brand hover:border-gold-line"
      }`}
    >
      {children}
    </button>
  );
}

const FIELD = INPUT;

/** The editable fields of a profile, as the form holds them. */
function profileToForm(profile?: AdminProfile) {
  const locations = profile?.locations?.length
    ? [...profile.locations]
        .sort((a, b) => Number(b.is_primary) - Number(a.is_primary) || a.sort_order - b.sort_order)
        .map((location) => location.city_slug)
    : profile?.city_slug
      ? [profile.city_slug]
      : [];
  return {
    name: profile?.name ?? "",
    age: profile?.age ?? ("" as number | ""),
    city_slug: profile?.city_slug ?? "",
    locations,
    availability: profile?.availability ?? ("available" as AdminProfile["availability"]),
    short_intro: profile?.short_intro ?? "",
    bio: profile?.bio ?? "",
    languages: profile?.languages ?? [],
    interests: (profile?.interests ?? []).join(", "),
    height_cm: profile?.height_cm ?? ("" as number | ""),
    weight_kg: profile?.weight_kg ?? ("" as number | ""),
    bust: profile?.bust ?? "",
    measurements: profile?.measurements ?? "",
    details: (profile?.details ?? []).map((d) => ({ ...d })),
    price_from: profile?.price_from ?? ("" as number | ""),
    price_currency: profile?.price_currency || "RUB",
    price_unit: profile?.price_unit || "2h",
    travel_available: profile?.travel_available ?? true,
    featured: profile?.featured ?? false,
    owner_kind: (profile?.owner_kind ?? "") as "" | OwnerKind,
    status: profile?.status ?? ("draft" as AdminProfile["status"]),
  };
}
type ProfileFormState = ReturnType<typeof profileToForm>;

const EDITOR_SECTIONS = [
  ["photos", "Фото"],
  ["main", "Основное"],
  ["looks", "Внешность"],
  ["about", "О себе"],
  ["price", "Цена"],
  ["services", "Услуги"],
  ["dates", "Даты"],
  ["contacts", "Контакты"],
  ["checks", "Проверки"],
] as const;

/** A titled block of the profile editor. */
function EditorSection({
  id,
  title,
  hint,
  children,
}: {
  id: string;
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <section id={`pe-${id}`} className={`${CARD} p-4 sm:p-5 scroll-mt-28`}>
      <h3 className="font-serif text-lg text-ink">{title}</h3>
      {hint && <p className="mt-1 text-[0.75rem] leading-relaxed text-ink-muted">{hint}</p>}
      <div className="mt-4 space-y-4">{children}</div>
    </section>
  );
}

/** Two to four mutually exclusive choices as one row of buttons. */
function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: string; dot?: string }[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="grid gap-0.5 p-0.5 rounded-full border border-line"
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => {
              haptic.select();
              onChange(o.value);
            }}
            className={`min-w-0 rounded-full px-1 py-2 text-[0.8125rem] font-medium whitespace-nowrap inline-flex items-center justify-center gap-1.5 transition-colors ${
              on ? "bg-gold/10 text-ivory" : "text-ivory/60"
            }`}
          >
            {o.dot && (
              <span className={`w-1.5 h-1.5 shrink-0 rounded-full ${o.dot}`} aria-hidden="true" />
            )}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** A labelled on/off pill. */
function TogglePill({
  on,
  label,
  onChange,
}: {
  on: boolean;
  label: string;
  onChange: (v: boolean) => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => {
        haptic.select();
        onChange(!on);
      }}
      className={`inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full border text-[0.8125rem] transition-colors ${
        on
          ? "border-gold-line bg-brand-tint text-brand-2"
          : "border-line text-ink-muted hover:text-ink"
      }`}
    >
      {on && <Check className="w-3.5 h-3.5" aria-hidden="true" />}
      {label}
    </button>
  );
}

/**
 * The profile editor: its own screen instead of a long form in the middle of
 * the list. Photos come first (they sell the profile), every part has a jump
 * chip, and «Сохранить» sits in a bar at the bottom that appears as soon as
 * something changed, so it is never a long scroll away. Saving keeps the
 * editor open; a new profile goes straight on to its photos.
 */
function ProfileForm({
  profile,
  submitLabel,
  busy,
  onSave,
  onCancel,
  focusPhotos = false,
}: {
  profile?: AdminProfile;
  submitLabel: string;
  busy?: boolean;
  /** Resolves once saved; a rejection (already shown as a toast) keeps the edits. */
  onSave: (data: Record<string, unknown>) => Promise<unknown>;
  /** Back to the list. */
  onCancel: () => void;
  /** Just created: scroll to the photos. */
  focusPhotos?: boolean;
}) {
  const [f, setF] = useState<ProfileFormState>(() => profileToForm(profile));
  const [saved, setSaved] = useState(() => JSON.stringify(profileToForm(profile)));
  const dirty = !profile || JSON.stringify(f) !== saved;
  const [err, setErr] = useState<string | null>(null);

  // Cities may be added right here; the query keeps CITIES current.
  useAdminGeography();
  const [addingCity, setAddingCity] = useState(false);

  const leave = () => {
    if (profile && dirty) {
      void confirmAction("Выйти без сохранения? Изменения пропадут.").then(
        (ok) => ok && onCancel(),
      );
      return;
    }
    onCancel();
  };
  useBackButton(leave);

  useEffect(() => {
    const target = focusPhotos ? document.getElementById("pe-photos") : null;
    if (target) target.scrollIntoView({ block: "start" });
    else window.scrollTo({ top: 0 });
    // Only when the editor opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = () => {
    if (f.name.trim().length < 1) return setErr("Укажите имя");
    const ageNum = Number(f.age);
    if (f.age === "" || !Number.isFinite(ageNum) || ageNum < 18 || ageNum > 99)
      return setErr("Возраст: число 18–99");
    if (f.locations.length === 0) return setErr("Выберите хотя бы один город");
    const price = f.price_from === "" ? null : Number(f.price_from);
    if (price !== null && (!Number.isInteger(price) || price <= 0 || price > PRICE_MAX))
      return setErr("Цена «от»: целое число больше нуля или пусто");
    const details = f.details
      .map((d) => ({ label: d.label.trim(), value: d.value.trim() }))
      .filter((d) => d.label || d.value);
    if (details.some((d) => !d.label || !d.value))
      return setErr("Доп. строка: заполните и название, и значение (или удалите строку)");
    setErr(null);
    const primary = f.locations.includes(f.city_slug) ? f.city_slug : f.locations[0];
    const snapshot = JSON.stringify(f);
    void onSave({
      name: f.name.trim(),
      age: ageNum,
      city_slug: primary,
      locations: f.locations.map((citySlug, order) => ({
        city_slug: citySlug,
        is_primary: citySlug === primary,
        sort_order: order,
      })),
      availability: f.availability,
      short_intro: f.short_intro.trim(),
      bio: f.bio.trim(),
      languages: f.languages,
      interests: f.interests
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean),
      height_cm: f.height_cm === "" ? null : Number(f.height_cm),
      weight_kg: f.weight_kg === "" ? null : Number(f.weight_kg),
      bust: f.bust.trim(),
      measurements: f.measurements.trim(),
      details,
      price_from: price,
      price_currency: f.price_currency,
      price_unit: f.price_unit,
      travel_available: f.travel_available,
      featured: f.featured,
      owner_kind: f.owner_kind === "" ? null : f.owner_kind,
      status: f.status,
    })
      .then(() => setSaved(snapshot))
      .catch(() => {});
  };

  const num = (v: string) => (v === "" ? "" : Number(v));
  // Languages: the usual list plus any the profile already has (imports may
  // bring others), as tap-to-toggle chips instead of a comma list.
  const languageChoices = [...new Set([...LANGUAGES, ...f.languages])];
  const sections = EDITOR_SECTIONS.filter(([id]) =>
    profile ? true : !["photos", "services", "dates", "contacts", "checks"].includes(id),
  );

  return (
    <div className="space-y-3 pb-2">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={leave}
          aria-label="Все анкеты"
          className="w-10 h-10 shrink-0 grid place-items-center rounded-full border border-line text-ink-2 hover:text-ink"
        >
          <ArrowLeft className="w-4 h-4 rtl:rotate-180" aria-hidden="true" />
        </button>
        <div className="min-w-0 flex-1">
          <p className="text-[0.75rem] text-ink-muted">{profile ? "Анкета" : "Новая анкета"}</p>
          <h3 className="font-serif text-xl leading-tight text-ink truncate">
            {f.name.trim() || "Без имени"}
            {f.age !== "" && <span className="ms-2 font-sans text-sm text-ink-muted">{f.age}</span>}
          </h3>
        </div>
        {profile && (
          <span
            className={`shrink-0 px-2.5 py-1 rounded-full border text-[0.75rem] ${
              profile.status === "published"
                ? "border-emerald-400/40 text-emerald-300"
                : "border-amber-300/40 text-amber-200"
            }`}
          >
            {profile.status === "published" ? "на сайте" : "скрыта"}
          </span>
        )}
      </div>

      {/* Jump to a part instead of scrolling through all of them. */}
      <nav
        aria-label="Разделы анкеты"
        className="flex gap-1.5 overflow-x-auto no-scrollbar -mx-1 px-1"
      >
        {sections.map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => {
              haptic.tap();
              document
                .getElementById(`pe-${id}`)
                ?.scrollIntoView({ behavior: "smooth", block: "start" });
            }}
            className="shrink-0 h-8 px-3 rounded-full border border-line text-[0.75rem] text-ink-2 hover:text-ink"
          >
            {label}
          </button>
        ))}
      </nav>

      {profile && (
        <EditorSection id="photos" title="Фото" hint="Первое фото — обложка в каталоге.">
          <PhotoManager profileId={profile.id} />
        </EditorSection>
      )}

      <EditorSection id="main" title="Основное">
        <div className="grid grid-cols-[minmax(0,1fr)_6.5rem] gap-3">
          <Field label="Имя">
            <input
              className={FIELD}
              value={f.name}
              onChange={(e) => setF({ ...f, name: e.target.value })}
              placeholder="Имя модели"
            />
          </Field>
          <Field label="Возраст">
            <input
              className={FIELD}
              type="number"
              inputMode="numeric"
              value={f.age}
              onChange={(e) => setF({ ...f, age: num(e.target.value) })}
              placeholder="18+"
            />
          </Field>
        </div>

        <fieldset>
          <legend className="mb-2 text-[0.8125rem] font-medium text-ink-2">Где работает</legend>
          <div className="flex flex-wrap gap-1.5">
            {CITIES.map((city) => {
              const on = f.locations.includes(city.slug);
              return (
                <button
                  key={city.slug}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    haptic.select();
                    const locations = on
                      ? f.locations.filter((value) => value !== city.slug)
                      : [...f.locations, city.slug];
                    const primary = locations.includes(f.city_slug)
                      ? f.city_slug
                      : (locations[0] ?? "");
                    setF({ ...f, locations, city_slug: primary });
                  }}
                  className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-full border text-[0.8125rem] transition-colors ${
                    on
                      ? "border-gold-line bg-brand-tint text-brand-2"
                      : "border-line text-ink-muted hover:text-ink"
                  }`}
                >
                  {on && <Check className="w-3.5 h-3.5" aria-hidden="true" />}
                  {city.ru}
                </button>
              );
            })}
            {/* Imported profiles may name a city that is not in the list yet. */}
            {f.locations
              .filter((slug) => !CITIES.some((c) => c.slug === slug))
              .map((slug) => (
                <span
                  key={slug}
                  className="inline-flex items-center h-9 px-3 rounded-full border border-amber-300/40 text-[0.8125rem] text-amber-200"
                >
                  {slug}
                </span>
              ))}
            {!addingCity && (
              <button
                type="button"
                onClick={() => setAddingCity(true)}
                className="inline-flex items-center gap-1 h-9 px-3 rounded-full border border-dashed border-line-strong text-[0.8125rem] text-ink-2"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" /> Новый город
              </button>
            )}
          </div>
          {addingCity && (
            <div className="mt-3 rounded-xl border border-gold-line bg-brand-tint p-3">
              <CityForm
                compact
                onCancel={() => setAddingCity(false)}
                onDone={(slug) => {
                  setAddingCity(false);
                  setF((x) => ({
                    ...x,
                    city_slug: x.locations.length ? x.city_slug : slug,
                    locations: [...x.locations.filter((value) => value !== slug), slug],
                  }));
                }}
              />
            </div>
          )}
          {f.locations.length > 1 && (
            <Field label="Основной город" className="mt-3">
              <select
                className={FIELD}
                value={f.city_slug}
                onChange={(e) => setF({ ...f, city_slug: e.target.value })}
              >
                {f.locations.map((slug) => (
                  <option key={slug} value={slug}>
                    {getCity(slug)?.ru ?? slug}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </fieldset>

        <Field label="Статус для гостей">
          <Segmented
            label="Статус для гостей"
            value={f.availability}
            onChange={(availability) => setF({ ...f, availability })}
            options={AVAILABILITY_OPTIONS}
          />
        </Field>
        <Field label="Видимость">
          <Segmented
            label="Видимость"
            value={f.status}
            onChange={(status) => setF({ ...f, status })}
            options={[
              { value: "draft", label: "Скрыта" },
              { value: "published", label: "На сайте" },
            ]}
          />
        </Field>
        <Field label="С кем работает модель" hint="Видно гостю в анкете.">
          <select
            className={FIELD}
            value={f.owner_kind}
            onChange={(e) => setF({ ...f, owner_kind: e.target.value as "" | OwnerKind })}
          >
            <option value="">Не указывать</option>
            <option value="house">С нами</option>
            <option value="agency">С агентством</option>
            <option value="manager">С менеджером</option>
            <option value="model">Одна, сама по себе</option>
          </select>
        </Field>
        <div className="flex flex-wrap gap-2">
          <TogglePill
            on={f.featured}
            label="В избранном"
            onChange={(featured) => setF({ ...f, featured })}
          />
          <TogglePill
            on={f.travel_available}
            label="Готова к поездкам"
            onChange={(travel_available) => setF({ ...f, travel_available })}
          />
        </div>
      </EditorSection>

      <EditorSection
        id="looks"
        title="Внешность"
        hint="Гость видит это таблицей под именем. Пустое не показывается."
      >
        <div className="grid grid-cols-2 gap-3">
          <Field label="Рост, см">
            <input
              className={FIELD}
              type="number"
              inputMode="numeric"
              value={f.height_cm}
              onChange={(e) => setF({ ...f, height_cm: num(e.target.value) })}
              placeholder="170"
            />
          </Field>
          <Field label="Вес, кг">
            <input
              className={FIELD}
              type="number"
              inputMode="numeric"
              value={f.weight_kg}
              onChange={(e) => setF({ ...f, weight_kg: num(e.target.value) })}
              placeholder="52"
            />
          </Field>
          <Field label="Грудь">
            <input
              className={FIELD}
              value={f.bust}
              maxLength={40}
              onChange={(e) => setF({ ...f, bust: e.target.value })}
              placeholder="2"
            />
          </Field>
          <Field label="Параметры">
            <input
              className={FIELD}
              value={f.measurements}
              maxLength={40}
              onChange={(e) => setF({ ...f, measurements: e.target.value })}
              placeholder="86-60-90"
            />
          </Field>
        </div>
        <fieldset className="space-y-2">
          <legend className="mb-2 text-[0.8125rem] font-medium text-ink-2">Свои строки</legend>
          {f.details.map((d, i) => (
            <div key={i} className="grid grid-cols-[minmax(0,0.8fr)_minmax(0,1fr)_auto] gap-2">
              <input
                className={FIELD}
                value={d.label}
                maxLength={40}
                aria-label="Название"
                placeholder="Тату"
                onChange={(e) =>
                  setF({
                    ...f,
                    details: f.details.map((x, j) =>
                      j === i ? { ...x, label: e.target.value } : x,
                    ),
                  })
                }
              />
              <input
                className={FIELD}
                value={d.value}
                maxLength={120}
                aria-label="Значение"
                placeholder="нет"
                onChange={(e) =>
                  setF({
                    ...f,
                    details: f.details.map((x, j) =>
                      j === i ? { ...x, value: e.target.value } : x,
                    ),
                  })
                }
              />
              <IconBtn
                title="Удалить строку"
                danger
                onClick={() => setF({ ...f, details: f.details.filter((_, j) => j !== i) })}
              >
                <X className="w-3.5 h-3.5" />
              </IconBtn>
            </div>
          ))}
          {f.details.length < 12 && (
            <button
              type="button"
              onClick={() => setF({ ...f, details: [...f.details, { label: "", value: "" }] })}
              className="inline-flex items-center gap-1 h-9 px-3 rounded-full border border-dashed border-line-strong text-[0.8125rem] text-ink-2"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" /> Добавить строку
            </button>
          )}
        </fieldset>
      </EditorSection>

      <EditorSection id="about" title="О себе">
        <Field label="Слоган" hint="Одна фраза под именем.">
          <input
            className={FIELD}
            value={f.short_intro}
            onChange={(e) => setF({ ...f, short_intro: e.target.value })}
            placeholder="Светская, спокойная, люблю театр"
          />
        </Field>
        <Field label="Описание">
          <textarea
            className={FIELD}
            rows={5}
            value={f.bio}
            onChange={(e) => setF({ ...f, bio: e.target.value })}
            placeholder="Пара абзацев о модели"
          />
        </Field>
        <fieldset>
          <legend className="mb-2 text-[0.8125rem] font-medium text-ink-2">Языки</legend>
          <div className="flex flex-wrap gap-1.5">
            {languageChoices.map((lang) => (
              <TogglePill
                key={lang}
                on={f.languages.includes(lang)}
                label={lang}
                onChange={(on) =>
                  setF({
                    ...f,
                    languages: on ? [...f.languages, lang] : f.languages.filter((l) => l !== lang),
                  })
                }
              />
            ))}
          </div>
        </fieldset>
        <Field label="Интересы" hint="Через запятую: театр, йога, путешествия.">
          <input
            className={FIELD}
            value={f.interests}
            onChange={(e) => setF({ ...f, interests: e.target.value })}
            placeholder="Театр, путешествия"
          />
        </Field>
      </EditorSection>

      <EditorSection
        id="price"
        title="Цена"
        hint="Гость увидит «от … за …» в анкете и каталоге. Пусто — «стоимость по запросу». Только время сопровождения, без цен на услуги."
      >
        <div className="grid grid-cols-2 gap-2">
          <input
            className={`${FIELD} col-span-2`}
            type="number"
            inputMode="numeric"
            min={1}
            value={f.price_from}
            aria-label="Цена от"
            onChange={(e) => setF({ ...f, price_from: num(e.target.value) })}
            placeholder="От, сумма"
          />
          <select
            className={FIELD}
            value={f.price_currency}
            onChange={(e) => setF({ ...f, price_currency: e.target.value })}
            aria-label="Валюта"
          >
            {PRICE_CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <select
            className={FIELD}
            value={f.price_unit}
            onChange={(e) => setF({ ...f, price_unit: e.target.value })}
            aria-label="За что"
          >
            {PRICE_UNITS.map((u) => (
              <option key={u} value={u}>
                {PRICE_UNIT_ADMIN[u]}
              </option>
            ))}
          </select>
        </div>
      </EditorSection>

      {profile && (
        <>
          <EditorSection
            id="services"
            title="Услуги"
            hint="Что входит во встречу с этой моделью. Нажмите, чтобы включить или выключить. Сохраняется сразу."
          >
            <ProfileServicesEditor profileId={profile.id} />
          </EditorSection>
          <EditorSection
            id="dates"
            title="Свободные даты"
            hint="Нажмите на день, чтобы отметить его занятым; второе нажатие освобождает. Сохраняется сразу."
          >
            <CalendarManager profileId={profile.id} />
          </EditorSection>
          <EditorSection id="contacts" title="Контакты" hint="Не публикуются. Сохраняются сразу.">
            <ContactsManager profileId={profile.id} />
          </EditorSection>
          <EditorSection id="checks" title="Проверки">
            <TrustPassportAdminPanel profileId={profile.id} initData={initData} />
          </EditorSection>
        </>
      )}

      {/* Save bar: at hand from any part of the form, only when there is
          something to save (always for a new profile). */}
      {(dirty || err) && (
        <div
          className="sticky z-20 -mx-1 px-1 pt-2.5 pb-2.5 surface-blur border-t border-line space-y-2"
          style={{ bottom: "calc(var(--safe-bottom) + 0.5rem)" }}
        >
          {err && (
            <p className="text-[0.8125rem] text-rose-300" role="alert">
              {err}
            </p>
          )}
          <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-2">
            <button
              type="button"
              onClick={() => {
                haptic.tap();
                if (!profile) return onCancel();
                setF(JSON.parse(saved) as ProfileFormState);
                setErr(null);
              }}
              className="px-4 py-3 rounded-full border border-line text-[0.8125rem] text-ink-2"
            >
              {profile ? "Вернуть" : "Отмена"}
            </button>
            <button
              type="button"
              onClick={() => {
                haptic.tap();
                submit();
              }}
              disabled={busy}
              className="py-3 rounded-full bg-brand text-paper text-[0.8125rem] font-medium inline-flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <Save className="w-4 h-4" aria-hidden="true" />
              {busy ? "Сохраняю…" : submitLabel}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Busy days of a profile: a tap marks a day busy, a second tap frees it. */
function CalendarManager({ profileId }: { profileId: string }) {
  const qc = useQueryClient();
  const key = ["admin-busy-days", profileId];
  const { data: days, isLoading } = useQuery({
    queryKey: key,
    queryFn: () => adminBusyDays({ data: { initData: initData(), profileId } }),
  });
  const toggle = useMutation({
    mutationFn: (v: { day: string; busy: boolean }) =>
      adminSetBusyDays({
        data: {
          initData: initData(),
          profileId,
          busy: v.busy ? [v.day] : [],
          free: v.busy ? [] : [v.day],
        },
      }),
    onMutate: (v) => {
      // Optimistic: the day flips at once; rolled back if the save fails.
      const prev = qc.getQueryData<string[]>(key) ?? [];
      qc.setQueryData<string[]>(
        key,
        v.busy ? [...prev, v.day].sort() : prev.filter((d) => d !== v.day),
      );
      return { prev };
    },
    onError: (e: unknown, _v, ctx) => {
      if (ctx) qc.setQueryData(key, ctx.prev);
      toast.error(errorText(e));
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: key });
      qc.invalidateQueries({ queryKey: ["busy-days", profileId] });
    },
  });
  const busy = new Set(days ?? []);
  // "Checked" = any save; a manager with nothing to change confirms with one tap,
  // so stale calendars (guests see "free", then get a refusal) stand out.
  const checkedKey = ["admin-calendar-checked", profileId];
  const { data: checkedAt } = useQuery({
    queryKey: checkedKey,
    queryFn: () => adminCalendarCheckedAt({ data: { initData: initData(), profileId } }),
  });
  const confirm = useMutation({
    mutationFn: () =>
      adminSetBusyDays({ data: { initData: initData(), profileId, busy: [], free: [] } }),
    onSuccess: () => {
      toast.success("Отмечено: календарь актуален");
      qc.invalidateQueries({ queryKey: checkedKey });
    },
    onError: (e: unknown) => toast.error(errorText(e)),
  });
  const checkedDays = checkedAt
    ? Math.floor((Date.now() - new Date(checkedAt).getTime()) / 86_400_000)
    : null;
  const stale = checkedDays === null || checkedDays >= 7;

  return (
    <div className="pt-3 mt-1 border-t border-gold/10 space-y-2.5">
      <div className="flex items-baseline justify-between">
        <div className="text-[0.75rem] font-medium text-gold">Календарь занятости</div>
        <div className="text-[10px] text-ivory/50 tabular-nums">
          {isLoading ? "…" : `занято дней: ${busy.size}`}
        </div>
      </div>
      <AvailabilityCalendar
        busy={busy}
        mode="edit"
        locale="ru"
        variant="admin"
        onDay={(day) => {
          haptic.select();
          toggle.mutate({ day, busy: !busy.has(day) });
        }}
        labels={{
          prev: "Предыдущий месяц",
          next: "Следующий месяц",
          free: "свободна",
          busy: "занята",
        }}
      />
      <p className="text-[10px] text-ivory/60 leading-relaxed">
        Нажмите на день, чтобы отметить его занятым (золотой), повторное нажатие освобождает. Гости
        видят только «свободна» или «занята», без подробностей. Прошедшие дни удаляются
        автоматически.
      </p>
      <div className="flex items-center justify-between gap-3">
        <span className={`text-[10.5px] ${stale ? "text-gold" : "text-ivory/60"}`}>
          {checkedDays === null
            ? "Календарь ещё не проверяли"
            : checkedDays === 0
              ? "Проверен сегодня"
              : `Проверен ${checkedDays} дн. назад`}
        </span>
        <button
          type="button"
          disabled={confirm.isPending}
          onClick={() => {
            haptic.select();
            confirm.mutate();
          }}
          className="min-h-9 px-3 rounded-full border border-gold/40 text-[11px] text-gold hover:bg-gold/10 disabled:opacity-50"
        >
          Календарь актуален
        </button>
      </div>
    </div>
  );
}

/** Private contacts of a profile, who sees them, and the client chat switch. */
function ContactsManager({ profileId }: { profileId: string }) {
  const qc = useQueryClient();
  const key = ["admin-contacts", profileId];
  const { data, isLoading } = useQuery({
    queryKey: key,
    queryFn: () => adminGetContacts({ data: { initData: initData(), profileId } }),
  });
  const [f, setF] = useState<{
    telegram: string;
    phone: string;
    whatsapp: string;
    other: string;
    visibility: ContactVisibility;
    chatEnabled: boolean;
  } | null>(null);
  const form = f ?? {
    telegram: data?.contacts?.telegram ? `@${data.contacts.telegram}` : "",
    phone: data?.contacts?.phone ?? "",
    whatsapp: data?.contacts?.whatsapp ?? "",
    other: data?.contacts?.other ?? "",
    visibility: data?.visibility ?? "chat",
    chatEnabled: data?.chatEnabled ?? true,
  };
  const set = (patch: Partial<typeof form>) => setF({ ...form, ...patch });
  const errors = checkContacts(form).errors;
  const save = useMutation({
    mutationFn: () =>
      adminSaveContacts({
        data: {
          initData: initData(),
          profileId,
          ...form,
        },
      }),
    onSuccess: () => {
      toast.success("Контакты сохранены");
      setF(null);
      qc.invalidateQueries({ queryKey: key });
      qc.invalidateQueries({ queryKey: ["catalog"] });
    },
    onError: (e: unknown) => toast.error(errorText(e)),
  });

  return (
    <div className="pt-3 mt-1 border-t border-gold/10 space-y-2.5">
      <div className="flex items-baseline justify-between">
        <div className="text-[0.75rem] font-medium text-gold">Контакты (не публикуются)</div>
        {isLoading && <div className="text-[10px] text-ivory/50">…</div>}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <input
          className={FIELD}
          value={form.telegram}
          onChange={(e) => set({ telegram: e.target.value })}
          placeholder="Telegram: @username"
          autoComplete="off"
        />
        <input
          className={FIELD}
          value={form.phone}
          onChange={(e) => set({ phone: e.target.value })}
          placeholder="Телефон: +7…"
          inputMode="tel"
          autoComplete="off"
        />
        <input
          className={FIELD}
          value={form.whatsapp}
          onChange={(e) => set({ whatsapp: e.target.value })}
          placeholder="WhatsApp: +971…"
          inputMode="tel"
          autoComplete="off"
        />
        <input
          className={FIELD}
          value={form.other}
          onChange={(e) => set({ other: e.target.value })}
          placeholder="Другое (Signal, e-mail…)"
          autoComplete="off"
        />
      </div>
      <fieldset className="space-y-1.5">
        <legend className="text-[11px] text-ivory/60 mb-1">Кто видит, кроме агентства</legend>
        {CONTACT_VISIBILITY.map((v) => (
          <label key={v} className="flex items-start gap-2 text-[12px] text-ivory/80">
            <input
              type="radio"
              name={`vis-${profileId}`}
              checked={form.visibility === v}
              onChange={() => set({ visibility: v })}
              className="mt-0.5"
            />
            <span>
              {VISIBILITY_LABEL[v]}
              <span className="block text-[11px] text-ivory/50">{VISIBILITY_HINT[v]}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <label className="flex items-center gap-2 text-[12px] text-ivory/80">
        <input
          type="checkbox"
          checked={form.chatEnabled}
          onChange={(e) => set({ chatEnabled: e.target.checked })}
        />
        Кнопка «Написать модели» на анкете (анонимный чат)
      </label>
      {data && <ChatResponder profileId={profileId} data={data} />}
      {f && errors.length > 0 && (
        <ul className="text-[11px] text-red-400 list-disc ps-4">
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}
      <button
        type="button"
        disabled={!f || errors.length > 0 || save.isPending}
        onClick={() => {
          haptic.tap();
          save.mutate();
        }}
        className="w-full py-2 rounded-full border border-gold-line text-gold text-[0.75rem] font-medium disabled:opacity-40"
      >
        {save.isPending ? "Сохранение…" : "Сохранить контакты"}
      </button>
    </div>
  );
}

/** Who answers the profile's chat, and the invite link that lets the model answer herself. */
function ChatResponder({ profileId, data }: { profileId: string; data: AdminContacts }) {
  const qc = useQueryClient();
  const invite = useMutation({
    mutationFn: (unlink: boolean) =>
      adminChatInvite({ data: { initData: initData(), profileId, unlink } }),
    onSuccess: (r) => {
      if (r.inviteUrl) {
        void navigator.clipboard?.writeText(r.inviteUrl).catch(() => {});
        toast.success("Ссылка скопирована: отправьте её модели");
      } else toast.success("Аккаунт отвязан");
      qc.invalidateQueries({ queryKey: ["admin-contacts", profileId] });
    },
    onError: (e: unknown) => toast.error(errorText(e)),
  });
  const who = data.chatLinked
    ? `аккаунт модели ${data.chatLinked}`
    : data.chatOwner
      ? `аккаунт, разместивший анкету (${data.chatOwner})`
      : "агентство: сообщения приходят всем админам в бот, ответить может любой";
  return (
    <div className="text-[11px] text-ivory/60 leading-relaxed space-y-1.5">
      <p>Сообщения клиентов получает {who}.</p>
      {data.inviteUrl && (
        <p className="break-all">
          Ссылка для модели (одноразовая): <code>{data.inviteUrl}</code>
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={invite.isPending}
          onClick={() => invite.mutate(false)}
          className="px-3 py-1.5 rounded-full border border-line text-ivory text-[11px]"
        >
          {data.chatLinked ? "Новая ссылка для модели" : "Ссылка, чтобы модель отвечала сама"}
        </button>
        {data.chatLinked && (
          <button
            type="button"
            disabled={invite.isPending}
            onClick={() =>
              void confirmAction("Отвязать аккаунт модели? Чат снова будет у агентства.").then(
                (ok) => ok && invite.mutate(true),
              )
            }
            className="px-3 py-1.5 rounded-full border border-red-400/50 text-red-300 text-[11px]"
          >
            Отвязать
          </button>
        )}
      </div>
    </div>
  );
}

function PhotoManager({ profileId }: { profileId: string }) {
  const qc = useQueryClient();
  const [url, setUrl] = useState("");
  const { data: photos, isLoading } = useQuery({
    queryKey: ["admin-photos", profileId],
    queryFn: () => adminListPhotos({ data: { initData: initData(), profileId } }),
  });

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["admin-photos", profileId] });
    qc.invalidateQueries({ queryKey: ["admin-profiles"] });
    qc.invalidateQueries({ queryKey: ["catalog"] });
  };
  const onErr = (e: unknown) => toast.error(errorText(e));

  const add = useMutation({
    mutationFn: (u: string) =>
      adminAddPhotoUrl({ data: { initData: initData(), profileId, url: u } }),
    onSuccess: () => {
      setUrl("");
      invalidate();
    },
    onError: onErr,
  });
  const upload = useMutation({
    mutationFn: (dataUrl: string) =>
      adminUploadPhoto({ data: { initData: initData(), profileId, dataUrl } }),
    onSuccess: invalidate,
    onError: onErr,
  });

  // Read picked files one by one as data URLs (base64) and upload in order, so
  // the gallery keeps the selection order. Files over ~20 MB are refused here
  // before the round-trip; the server re-checks and re-encodes anyway.
  const onFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    for (const file of Array.from(files)) {
      if (!file.type.startsWith("image/")) {
        toast.error(`«${file.name}» — не изображение`);
        continue;
      }
      if (file.size > 20 * 1024 * 1024) {
        toast.error(`«${file.name}» больше 20 МБ`);
        continue;
      }
      try {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(reader.error ?? new Error("read failed"));
          reader.readAsDataURL(file);
        });
        await upload.mutateAsync(dataUrl);
      } catch (e) {
        toast.error(errorText(e));
      }
    }
  };

  const del = useMutation({
    mutationFn: (photoId: string) => adminDeletePhoto({ data: { initData: initData(), photoId } }),
    onSuccess: invalidate,
    onError: onErr,
  });
  const reorder = useMutation({
    mutationFn: (orderedIds: string[]) =>
      adminReorderPhotos({ data: { initData: initData(), profileId, orderedIds } }),
    onSuccess: invalidate,
    onError: onErr,
  });

  const move = (index: number, dir: -1 | 1) => {
    if (!photos) return;
    const next = [...photos];
    const j = index + dir;
    if (j < 0 || j >= next.length) return;
    [next[index], next[j]] = [next[j], next[index]];
    reorder.mutate(next.map((p) => p.id));
  };

  // Make a photo the cover: it moves to the front, the rest keep their order.
  const makeCover = (index: number) => {
    if (!photos || index === 0) return;
    const next = [photos[index], ...photos.filter((_, i) => i !== index)];
    reorder.mutate(next.map((p) => p.id));
  };

  return (
    <div className="space-y-3">
      {isLoading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {[0, 1].map((i) => (
            <div key={i} className="aspect-[3/4] rounded-xl bg-paper-2 animate-pulse" />
          ))}
        </div>
      ) : (
        // A grid of real thumbnails: the owner sees the gallery as the guest
        // will, the cover first. Each tile carries its own few actions.
        <ul className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {(photos ?? []).map((ph, i) => (
            <li
              key={ph.id}
              className="relative aspect-[3/4] overflow-hidden rounded-xl border border-line-strong bg-onyx"
            >
              <img src={photoSrc(ph.url, 480)} alt="" className="w-full h-full object-cover" />
              {i === 0 ? (
                <span className="absolute top-1.5 start-1.5 px-2 py-0.5 rounded-full bg-brand text-paper text-[10px] font-medium">
                  Обложка
                </span>
              ) : (
                <button
                  type="button"
                  disabled={reorder.isPending}
                  onClick={() => {
                    haptic.tap();
                    makeCover(i);
                  }}
                  className="absolute top-1.5 start-1.5 px-2 py-0.5 rounded-full bg-black/60 text-ivory text-[10px] backdrop-blur disabled:opacity-50"
                >
                  На обложку
                </button>
              )}
              <button
                type="button"
                aria-label="Удалить фото"
                disabled={del.isPending}
                onClick={() => {
                  void confirmAction(
                    i === 0 ? "Удалить обложку анкеты?" : "Удалить это фото?",
                  ).then((ok) => ok && del.mutate(ph.id));
                }}
                className="absolute top-1.5 end-1.5 w-7 h-7 grid place-items-center rounded-full bg-black/60 text-rose-300 backdrop-blur disabled:opacity-30"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
              <div className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1 p-1.5 bg-gradient-to-t from-black/75 to-transparent">
                <div className="flex gap-1">
                  {i > 0 && (
                    <button
                      type="button"
                      aria-label="Раньше"
                      disabled={reorder.isPending}
                      onClick={() => move(i, -1)}
                      className="w-7 h-7 grid place-items-center rounded-full bg-black/55 text-ivory disabled:opacity-30"
                    >
                      <ArrowLeft className="w-3.5 h-3.5 rtl:rotate-180" />
                    </button>
                  )}
                  {i < (photos?.length ?? 0) - 1 && (
                    <button
                      type="button"
                      aria-label="Позже"
                      disabled={reorder.isPending}
                      onClick={() => move(i, 1)}
                      className="w-7 h-7 grid place-items-center rounded-full bg-black/55 text-ivory disabled:opacity-30"
                    >
                      <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
                    </button>
                  )}
                </div>
              </div>
            </li>
          ))}
          <li className="aspect-[3/4]">
            <label
              className={`w-full h-full rounded-xl border border-dashed border-gold-line flex flex-col items-center justify-center gap-1.5 text-center text-[0.75rem] font-medium cursor-pointer ${
                upload.isPending
                  ? "text-ink-muted pointer-events-none"
                  : "text-gold hover:bg-brand-tint"
              }`}
            >
              <Upload className="w-5 h-5" />
              {upload.isPending
                ? "Загрузка…"
                : photos?.length
                  ? "Добавить фото"
                  : "Добавить первое фото"}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                multiple
                className="hidden"
                disabled={upload.isPending}
                onChange={(e) => {
                  void onFiles(e.target.files);
                  e.target.value = ""; // allow re-picking the same file
                }}
              />
            </label>
          </li>
        </ul>
      )}

      <details className="group">
        <summary className="inline-flex items-center gap-1.5 cursor-pointer list-none text-[0.75rem] text-ink-muted [&::-webkit-details-marker]:hidden">
          <ImagePlus className="w-3.5 h-3.5" /> Добавить по ссылке
        </summary>
        <div className="mt-2 flex gap-2">
          <input
            className={`${FIELD} min-w-0 flex-1`}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://…"
          />
          <button
            type="button"
            onClick={() => {
              const u = url.trim();
              if (!u) return;
              if (!/^https:\/\/\S+$/i.test(u))
                return void toast.error("Нужна ссылка, начинающаяся с https://");
              add.mutate(u);
            }}
            disabled={add.isPending || !url.trim()}
            className="shrink-0 px-4 rounded-xl border border-line-strong text-gold text-[0.8125rem] font-medium disabled:opacity-50"
          >
            Добавить
          </button>
        </div>
      </details>
      <p className="text-[0.6875rem] leading-relaxed text-ink-muted">
        JPEG, PNG, WebP или GIF до 20 МБ, можно несколько сразу. Геометка и данные камеры удаляются,
        фото пережимается для сайта.
      </p>
    </div>
  );
}

/** "lost" is a closed request that fell through: no review or "book again" for it. */
type LeadChoice = LeadStatus | "lost";
const LEAD_STATUS: { value: LeadChoice; label: string; cls: string }[] = [
  { value: "new", label: "Новая", cls: "text-gold" },
  { value: "in_progress", label: "В работе", cls: "text-sky-400" },
  { value: "closed", label: "Состоялась", cls: "text-ivory/60" },
  { value: "lost", label: "Не вышло", cls: "text-ivory/60" },
];
const leadChoice = (l: { status: LeadStatus; outcome?: string | null }): LeadChoice =>
  l.status === "closed" && l.outcome === "lost" ? "lost" : l.status;

const REVIEW_STATUS: Record<string, { label: string; cls: string }> = {
  pending: { label: "ждёт проверки", cls: "text-amber-400" },
  approved: { label: "на сайте", cls: "text-emerald-400" },
  rejected: { label: "отклонён", cls: "text-ivory/60" },
};

function ReviewsAdmin() {
  const qc = useQueryClient();
  const { data: reviews, isLoading } = useQuery({
    queryKey: ["admin-reviews"],
    queryFn: () => adminListReviews({ data: { initData: initData() } }),
  });
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["admin-reviews"] });
    qc.invalidateQueries({ queryKey: ["reviews"] });
  };
  const onErr = (e: unknown) => toast.error(errorText(e));
  const setStatus = useMutation({
    mutationFn: (v: { id: string; status: "approved" | "rejected" }) =>
      adminSetReviewStatus({ data: { initData: initData(), ...v } }),
    onSuccess: (_r, v) => {
      toast.success(v.status === "approved" ? "Опубликован на сайте" : "Скрыт");
      invalidate();
    },
    onError: onErr,
  });
  const del = useMutation({
    mutationFn: (id: string) => adminDeleteReview({ data: { initData: initData(), id } }),
    onSuccess: () => {
      toast.success("Удалено");
      invalidate();
    },
    onError: onErr,
  });

  const [filter, setFilter] = useState<"pending" | "approved" | "rejected" | "all">("pending");

  if (isLoading) return <div className={`${CARD} h-40 animate-pulse`} />;
  if (!reviews?.length)
    return (
      <Empty>
        Отзывов пока нет. Когда вы закрываете заявку из Telegram, бот сам предлагает гостю оценить
        встречу. Отзыв попадёт сюда и на сайт только после вашей проверки.
      </Empty>
    );

  const count = (f: typeof filter) =>
    f === "all" ? reviews.length : reviews.filter((r) => r.status === f).length;
  const live = reviews.filter((r) => r.status === "approved");
  const avg = live.length ? live.reduce((n, r) => n + r.rating, 0) / live.length : 0;
  const shown = reviews.filter((r) => filter === "all" || r.status === filter);
  const FILTERS = [
    ["pending", "Ждут проверки"],
    ["approved", "На сайте"],
    ["rejected", "Скрытые"],
    ["all", "Все"],
  ] as const;

  return (
    <div className="space-y-3">
      {live.length > 0 && (
        <p className="text-[0.8125rem] text-ink-muted">
          На сайте {live.length} отз., средняя оценка{" "}
          <span className="text-brand-2">{avg.toFixed(1)} ★</span>. Каждый опубликованный отзыв
          добавляет доверия сомневающимся клиентам.
        </p>
      )}
      <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
        {FILTERS.map(([f, label]) => (
          <button
            key={f}
            type="button"
            onClick={() => {
              haptic.select();
              setFilter(f);
            }}
            className={`shrink-0 inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full border text-[0.8125rem] transition-colors ${
              filter === f
                ? "border-gold-line bg-brand-tint text-brand-2"
                : "border-line text-ink-muted hover:text-ink"
            }`}
          >
            {label}
            <span className="tabular-nums opacity-70">{count(f)}</span>
          </button>
        ))}
      </div>
      {shown.length === 0 && (
        <Empty>
          {filter === "pending" ? "Все отзывы проверены. Новые появятся здесь." : "Здесь пусто."}
        </Empty>
      )}
      {shown.map((r: AdminReview) => {
        const st = REVIEW_STATUS[r.status] ?? REVIEW_STATUS.pending;
        return (
          <article key={r.id} className={`${CARD} p-4 space-y-2.5`}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-brand tracking-[0.15em]" aria-label={`Оценка ${r.rating} из 5`}>
                {"★".repeat(r.rating)}
                <span className="text-ink/20">{"★".repeat(5 - r.rating)}</span>
              </span>
              <Badge
                tone={r.status === "approved" ? "ok" : r.status === "pending" ? "warn" : "muted"}
              >
                {st.label}
              </Badge>
            </div>
            {r.text ? (
              <p className="text-[0.9375rem] text-ink whitespace-pre-line">{r.text}</p>
            ) : (
              <p className="text-sm text-ink-muted italic">без текста</p>
            )}
            <div className="text-[0.75rem] text-ink-muted">
              {r.author || "Анонимно"}
              {r.profile_name && (
                <>
                  {" · "}
                  <ProfileName id={r.profile_id} name={r.profile_name} />
                </>
              )}{" "}
              · {new Date(r.created_at).toLocaleDateString("ru-RU")}
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {r.status !== "approved" && (
                <button
                  type="button"
                  className="btn-primary btn-compact"
                  disabled={setStatus.isPending}
                  onClick={() => {
                    haptic.tap();
                    setStatus.mutate({ id: r.id, status: "approved" });
                  }}
                >
                  <Eye className="w-4 h-4" aria-hidden="true" /> Опубликовать
                </button>
              )}
              {r.status !== "rejected" && (
                <button
                  type="button"
                  className="btn-secondary btn-compact"
                  disabled={setStatus.isPending}
                  onClick={() => {
                    haptic.tap();
                    setStatus.mutate({ id: r.id, status: "rejected" });
                  }}
                >
                  <EyeOff className="w-4 h-4" aria-hidden="true" />
                  {r.status === "approved" ? "Снять с сайта" : "Скрыть"}
                </button>
              )}
              <span className="ms-auto">
                <IconBtn
                  title="Удалить"
                  danger
                  onClick={() => {
                    void confirmAction("Удалить отзыв?").then((ok) => ok && del.mutate(r.id));
                  }}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </IconBtn>
              </span>
            </div>
          </article>
        );
      })}
    </div>
  );
}

function LeadsAdmin({
  owner,
  onOpenChat,
  onOpenProfile,
}: {
  owner: boolean;
  /** Opens the client's conversation (the inbox chat). */
  onOpenChat?: (clientId: string) => void;
  /** Opens the profile in the editor. */
  onOpenProfile?: (profileId: string) => void;
}) {
  const qc = useQueryClient();
  const { data: leads, isLoading } = useQuery({
    queryKey: ["admin-leads"],
    queryFn: () => adminListLeads({ data: { initData: initData() } }),
    // A new request shows up without a reload while the list is open.
    refetchInterval: 30_000,
  });
  // Shared with the profiles tab; a manager without profile rights just gets no hint.
  const { data: profiles } = useQuery({
    queryKey: ["admin-profiles"],
    queryFn: () => adminListProfiles({ data: { initData: initData() } }),
    retry: false,
  });
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["admin-leads"] });
    qc.invalidateQueries({ queryKey: ["admin-stats"] });
  };
  const onErr = (e: unknown) => toast.error(errorText(e));

  const setStatus = useMutation({
    mutationFn: (v: { id: string; status: LeadChoice }) =>
      adminSetLeadStatus({ data: { initData: initData(), id: v.id, status: v.status } }),
    onSuccess: invalidate,
    onError: onErr,
  });
  const del = useMutation({
    mutationFn: (id: string) => adminDeleteLead({ data: { initData: initData(), id } }),
    onSuccess: () => {
      toast.success("Удалено");
      invalidate();
    },
    onError: onErr,
  });
  const setReason = useMutation({
    mutationFn: (v: { id: string; reason: LossReason | null }) =>
      adminSetLeadLossReason({ data: { initData: initData(), ...v } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-leads"] }),
    onError: onErr,
  });

  const [filter, setFilter] = useState<LeadFilter>("open");
  const [q, setQ] = useState("");
  const [view, setView] = useState<"list" | "board">("list");

  const exportLeads = useMutation({
    mutationFn: (format: "csv" | "xlsx") =>
      adminExportLeads({ data: { initData: initData(), format } }),
    onSuccess: (r) => {
      if (!r.base64 || r.count === 0) return void toast.error("Нет заявок для выгрузки");
      downloadBase64(r.base64, r.fileName, r.mime);
      toast.success(`Выгружено заявок: ${r.count}`);
    },
    onError: onErr,
  });

  if (isLoading) return <div className={`${CARD} h-40 animate-pulse`} />;
  if (!leads?.length)
    return <Empty>Заявок пока нет. Они появятся здесь, как только клиент отправит форму.</Empty>;

  const count = (f: LeadFilter) => leads.filter((l) => LEAD_FILTERS[f].test(l.status)).length;
  const needle = q.trim().toLowerCase();
  const shown = leads
    .filter((l) => LEAD_FILTERS[filter].test(l.status))
    .filter(
      (l) =>
        !needle ||
        [l.name, l.contact, l.city, l.profile_name, l.tg_username, l.notes]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(needle)),
    )
    // Unanswered first, oldest first: whoever waits longest is answered next.
    .sort((x, y) => {
      const tx = new Date(x.created_at).getTime();
      const ty = new Date(y.created_at).getTime();
      const nx = x.status === "new";
      const ny = y.status === "new";
      if (nx && ny) return tx - ty;
      return Number(ny) - Number(nx) || ty - tx;
    });

  return (
    <div className="space-y-3">
      <div className="flex gap-1.5">
        {(["list", "board"] as const).map((v) => (
          <button
            key={v}
            type="button"
            aria-pressed={view === v}
            onClick={() => {
              haptic.select();
              setView(v);
            }}
            className={`flex-1 h-9 rounded-full border text-[0.8125rem] transition-colors ${
              view === v
                ? "border-gold-line bg-brand-tint text-brand-2"
                : "border-line text-ink-muted hover:text-ink"
            }`}
          >
            {v === "list" ? "Список" : "Доска"}
          </button>
        ))}
      </div>
      {view === "board" ? (
        <LeadsBoard
          leads={leads}
          onOpenChat={onOpenChat}
          onStatus={(id, status) => setStatus.mutate({ id, status })}
        />
      ) : (
        <>
          <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
            {(Object.keys(LEAD_FILTERS) as LeadFilter[]).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => {
                  haptic.select();
                  setFilter(f);
                }}
                className={`shrink-0 inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full border text-[0.8125rem] transition-colors ${
                  filter === f
                    ? "border-gold-line bg-brand-tint text-brand-2"
                    : "border-line text-ink-muted hover:text-ink"
                }`}
              >
                {LEAD_FILTERS[f].label}
                <span className="tabular-nums opacity-70">{count(f)}</span>
              </button>
            ))}
          </div>
          {(filter === "closed" || filter === "all") && <LossSummary leads={leads} />}
          {leads.length > 5 && (
            <input
              className={INPUT}
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Поиск: имя, контакт, город, анкета"
              aria-label="Поиск по заявкам"
            />
          )}
          {/* Bulk export of contacts is the owner's call, like the client base. */}
          {owner && (
            <div className="flex items-center justify-end gap-2">
              <span className="text-[11px] text-ink-muted me-auto">Выгрузка в таблицу:</span>
              <button
                type="button"
                onClick={() => {
                  haptic.tap();
                  exportLeads.mutate("csv");
                }}
                disabled={exportLeads.isPending}
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-full border border-line text-[0.8125rem] text-ink-2 hover:text-ink hover:border-gold-line disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" /> CSV
              </button>
              <button
                type="button"
                onClick={() => {
                  haptic.tap();
                  exportLeads.mutate("xlsx");
                }}
                disabled={exportLeads.isPending}
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-full border border-line text-[0.8125rem] text-ink-2 hover:text-ink hover:border-gold-line disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" /> Excel
              </button>
            </div>
          )}
          {shown.length === 0 ? (
            <Empty>
              {filter === "open" && !needle
                ? "Все заявки отработаны. Новые появятся здесь первыми."
                : "Ничего не найдено."}
            </Empty>
          ) : (
            shown.map((l) => (
              <LeadCard
                key={l.id}
                lead={l}
                profile={l.profile_id ? profiles?.find((p) => p.id === l.profile_id) : undefined}
                onOpenChat={onOpenChat}
                onOpenProfile={onOpenProfile}
                profileNote={leadProfileNote(l, profiles)}
                onReason={(reason) => setReason.mutate({ id: l.id, reason })}
                onStatus={(status) => setStatus.mutate({ id: l.id, status })}
                onDelete={() => {
                  void confirmAction("Удалить заявку?").then((ok) => ok && del.mutate(l.id));
                }}
              />
            ))
          )}
        </>
      )}
    </div>
  );
}

/** A three-column board of requests; one tap advances a request to the next stage. */
function LeadsBoard({
  leads,
  onOpenChat,
  onStatus,
}: {
  leads: AdminLead[];
  onOpenChat?: (clientId: string) => void;
  onStatus: (id: string, status: LeadChoice) => void;
}) {
  const columns: { key: LeadStatus; label: string; items: AdminLead[] }[] = [
    { key: "new", label: "Новые", items: [] },
    { key: "in_progress", label: "В работе", items: [] },
    { key: "closed", label: "Закрытые", items: [] },
  ];
  for (const l of leads) columns.find((c) => c.key === l.status)?.items.push(l);
  const label = (l: AdminLead) =>
    [l.name || l.tg_username || "Без имени", l.city].filter(Boolean).join(" · ");
  return (
    <div className="flex gap-3 overflow-x-auto -mx-1 px-1 pb-2 snap-x">
      {columns.map((col) => (
        <div key={col.key} className="shrink-0 w-[15rem] snap-start">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[0.8125rem] font-medium text-ink">{col.label}</span>
            <span className="text-[0.75rem] tabular-nums text-ink-muted">{col.items.length}</span>
          </div>
          <div className="space-y-2">
            {col.items.length === 0 && (
              <p className="text-[0.75rem] text-ink-muted py-4 text-center">—</p>
            )}
            {col.items.map((l) => (
              <div key={l.id} className={`${CARD} p-2.5`}>
                <button
                  type="button"
                  onClick={() => l.client_id && onOpenChat?.(l.client_id)}
                  className="block w-full text-left"
                >
                  <div className="text-[0.8125rem] text-ink truncate">{label(l)}</div>
                  <div className="text-[0.6875rem] text-ink-muted mt-0.5 truncate">
                    {[l.date && `дата ${l.date}`, l.profile_name].filter(Boolean).join(" · ") ||
                      l.contact}
                  </div>
                  {l.status === "closed" && (
                    <div
                      className={`text-[0.6875rem] mt-0.5 ${l.outcome === "lost" ? "text-rose-400" : "text-emerald-400"}`}
                    >
                      {l.outcome === "lost" ? "не договорились" : "состоялась"}
                    </div>
                  )}
                </button>
                <div className="flex gap-1 mt-2">
                  {l.status === "new" && (
                    <button
                      type="button"
                      onClick={() => {
                        haptic.tap();
                        onStatus(l.id, "in_progress");
                      }}
                      className="flex-1 h-7 rounded-lg border border-line text-[0.6875rem] text-ink-2 hover:border-gold-line"
                    >
                      → В работу
                    </button>
                  )}
                  {l.status === "in_progress" && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          haptic.tap();
                          onStatus(l.id, "closed");
                        }}
                        className="flex-1 h-7 rounded-lg border border-line text-[0.6875rem] text-emerald-400 hover:border-gold-line"
                      >
                        ✓ Состоялась
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          haptic.tap();
                          onStatus(l.id, "lost");
                        }}
                        className="flex-1 h-7 rounded-lg border border-line text-[0.6875rem] text-rose-400 hover:border-gold-line"
                      >
                        ✖ Нет
                      </button>
                    </>
                  )}
                  {l.status === "closed" && (
                    <button
                      type="button"
                      onClick={() => {
                        haptic.tap();
                        onStatus(l.id, "in_progress");
                      }}
                      className="flex-1 h-7 rounded-lg border border-line text-[0.6875rem] text-ink-muted hover:border-gold-line"
                    >
                      ↩︎ Вернуть в работу
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Turn a base64 payload from a server function into a browser download. */
function downloadBase64(base64: string, fileName: string, mime: string) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

type LeadFilter = "open" | "new" | "in_progress" | "closed" | "all";
const LEAD_FILTERS: Record<LeadFilter, { label: string; test: (s: LeadStatus) => boolean }> = {
  open: { label: "Ждут ответа", test: (s) => s !== "closed" },
  new: { label: "Новые", test: (s) => s === "new" },
  in_progress: { label: "В работе", test: (s) => s === "in_progress" },
  closed: { label: "Закрытые", test: (s) => s === "closed" },
  all: { label: "Все", test: () => true },
};

/**
 * The requested profile can no longer be booked as asked (busy, hidden or
 * deleted): the manager should offer a similar one rather than promise it.
 */
function leadProfileNote(lead: AdminLead, profiles: AdminProfile[] | undefined): string | null {
  if (!lead.profile_id || !profiles || lead.status === "closed") return null;
  const p = profiles.find((x) => x.id === lead.profile_id);
  if (!p) return "Анкета удалена — предложите похожую";
  if (p.status !== "published") return "Анкета скрыта с сайта — уточните, актуальна ли она";
  if (p.availability === "unavailable") return "Анкета сейчас «Занята» — предложите похожую";
  return null;
}

function LeadCard({
  lead,
  profile,
  profileNote,
  onOpenChat,
  onOpenProfile,
  onReason,
  onStatus,
  onDelete,
}: {
  lead: AdminLead;
  /** The requested profile, when this manager may see the profiles. */
  profile?: AdminProfile;
  profileNote?: string | null;
  onOpenChat?: (clientId: string) => void;
  onOpenProfile?: (profileId: string) => void;
  onReason: (reason: LossReason | null) => void;
  onStatus: (status: LeadChoice) => void;
  onDelete: () => void;
}) {
  const when = new Date(lead.created_at).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
  const urgent = lead.status === "new" && isUrgent(lead.created_at);
  const links = leadContactLinks(lead);
  const details = [
    lead.city && (getCity(lead.city)?.ru ?? lead.city),
    lead.date && `дата: ${lead.date}`,
    lead.duration && `формат: ${lead.duration}`,
    lead.language && `язык: ${lead.language}`,
  ].filter(Boolean);
  const briefServices = (lead.intent_brief?.services ?? [])
    .map(
      (slug) => DEFAULT_PROFILE_SERVICES.find((service) => service.slug === slug)?.title.ru ?? slug,
    )
    .join(" · ");
  const briefRoute = (lead.intent_brief?.legs ?? [])
    .map((leg) => `${getCity(leg.city)?.ru ?? leg.city} · ${leg.date}`)
    .join(" → ");
  const copy = () => {
    void navigator.clipboard?.writeText(lead.contact).then(
      () => toast.success("Контакт скопирован"),
      () => toast.error("Не удалось скопировать"),
    );
  };
  const { brand } = useI18n();
  const priceGuide = profile
    ? priceGuideOf(profile.price_from, profile.price_currency, profile.price_unit)
    : null;
  const reply = firstReply(
    lead,
    plainBrandName(brand.name),
    lead.city ? getCity(lead.city)?.ru : null,
    {
      price: priceGuide ? priceGuideLabel(priceGuide, "ru") : null,
      profileUnavailable: !!profileNote,
    },
  );
  // A Telegram guest is answered from the bot right here: the message lands
  // in the conversation the guest already has with the bot (and in the
  // client card), so nobody has to write from a personal account.
  const canAnswerHere = !!lead.client_id && !!lead.tg_user_id;
  const [draft, setDraft] = useState<string | null>(null);
  const send = useMutation({
    mutationFn: (text: string) =>
      crmSendMessage({ data: { initData: initData(), id: lead.client_id!, text } }),
    onSuccess: (r) => {
      if (!r.ok) return void toast.error(r.reason ?? "Не удалось отправить");
      toast.success("Отправлено клиенту от бота");
      setDraft(null);
      // Answering the client takes the request into work.
      if (lead.status === "new") onStatus("in_progress");
    },
    onError: (e: unknown) => toast.error(errorText(e)),
  });
  const openProfile = () => {
    if (!lead.profile_id) return;
    haptic.tap();
    if (onOpenProfile && profile) return onOpenProfile(lead.profile_id);
    openExternal(`/profiles/${encodeURIComponent(lead.profile_id)}`);
  };
  const profileCity = profile
    ? (profile.locations?.length ? profile.locations.map((l) => l.city_slug) : [profile.city_slug])
        .map((slug) => getCity(slug)?.ru ?? slug)
        .join(" · ")
    : null;
  const copyReply = () => {
    haptic.tap();
    void navigator.clipboard?.writeText(reply).then(
      () => toast.success("Ответ скопирован — вставьте его в чат с клиентом"),
      () => toast.error("Не удалось скопировать"),
    );
  };
  return (
    <article
      className={`${CARD} p-4 space-y-3 ${lead.status === "closed" ? "opacity-60" : ""} ${
        urgent ? "border-amber-400/40" : lead.status === "new" ? "border-gold-line" : ""
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-serif text-lg text-ink truncate">{lead.name || "Без имени"}</span>
            {lead.status === "new" ? (
              <Badge tone={urgent ? "warn" : "brand"}>
                {urgent ? "Ждёт " : "Новая · "}
                {waitingFor(lead.created_at)}
              </Badge>
            ) : (
              <Badge tone={lead.status === "in_progress" ? "ok" : "muted"}>
                {lead.status === "in_progress" ? "В работе" : "Закрыта"}
              </Badge>
            )}
          </div>
          <div className="mt-1 text-[0.75rem] text-ink-muted inline-flex items-center gap-1.5">
            <Clock3 className="w-3 h-3" aria-hidden="true" /> {when}
          </div>
        </div>
        <IconBtn title="Удалить" danger onClick={onDelete}>
          <Trash2 className="w-3.5 h-3.5" />
        </IconBtn>
      </div>

      {/* Which profile exactly: photo, age, city, one tap to open it. */}
      {lead.profile_name &&
        (lead.profile_id ? (
          <button
            type="button"
            onClick={openProfile}
            className="w-full flex items-center gap-3 rounded-xl border border-line bg-paper-2/60 p-2 text-start hover:border-gold-line"
          >
            <span className="w-11 h-14 shrink-0 overflow-hidden rounded-lg bg-paper-3 grid place-items-center serif text-lg text-gold/40">
              {profile?.cover ? (
                <img
                  src={photoSrc(profile.cover, 480)}
                  alt=""
                  className="w-full h-full object-cover"
                />
              ) : (
                lead.profile_name[0]
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[0.6875rem] text-ink-muted">Анкета</span>
              <span className="block truncate font-serif text-[1.0625rem] text-ink">
                {profile?.name ?? lead.profile_name}
                {profile && (
                  <span className="ms-1.5 font-sans text-sm text-ink-muted">{profile.age}</span>
                )}
              </span>
              {profileCity && (
                <span className="block truncate text-[0.75rem] text-ink-muted">{profileCity}</span>
              )}
            </span>
            <span className="shrink-0 text-[0.75rem] text-brand-2">
              {onOpenProfile && profile ? "Открыть" : "Как видит гость"}
            </span>
          </button>
        ) : (
          <div className="text-[0.875rem] text-ink-2">
            Анкета: <span className="text-brand-2">{lead.profile_name}</span>
          </div>
        ))}
      {profileNote && <Badge tone="warn">{profileNote}</Badge>}
      {details.length > 0 && (
        <div className="text-[0.8125rem] text-ink-muted">{details.join(" · ")}</div>
      )}
      {lead.intent_brief && (
        <div className="rounded-xl border border-gold-line/40 bg-gold/5 px-3 py-2 text-[0.8125rem] text-ink-2">
          <div className="text-[0.6875rem] uppercase tracking-[0.14em] text-brand-2">
            Контекст подбора
          </div>
          <div className="mt-1 flex flex-wrap gap-x-2 gap-y-1">
            {lead.intent_brief.city && (
              <span>{getCity(lead.intent_brief.city)?.ru ?? lead.intent_brief.city}</span>
            )}
            {lead.intent_brief.date && <span>дата: {lead.intent_brief.date}</span>}
            {briefRoute && <span>маршрут: {briefRoute}</span>}
            {lead.intent_brief.budget && <span>бюджет: {lead.intent_brief.budget}</span>}
            {briefServices && <span>услуги: {briefServices}</span>}
          </div>
        </div>
      )}
      {lead.notes && (
        <p className="text-[0.875rem] text-ink-2 whitespace-pre-wrap rounded-xl bg-paper-2 px-3 py-2">
          {lead.notes}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Phone className="w-3.5 h-3.5 text-brand" aria-hidden="true" />
        <span className="text-[0.8125rem] text-ink-muted">{methodLabel(lead.method)}:</span>
        <button
          type="button"
          onClick={copy}
          className="text-[0.9375rem] font-medium text-ink select-all hover:text-brand-2"
          title="Скопировать контакт"
        >
          {lead.contact || "—"}
        </button>
      </div>

      {canAnswerHere && lead.status !== "closed" && (
        <div className="space-y-2">
          {draft === null ? (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  haptic.tap();
                  setDraft(reply);
                }}
                className="btn-primary btn-compact"
              >
                <MessageCircle className="w-4 h-4" aria-hidden="true" /> Ответить
              </button>
              {onOpenChat && (
                <button
                  type="button"
                  onClick={() => {
                    haptic.tap();
                    onOpenChat(lead.client_id!);
                  }}
                  className="btn-secondary btn-compact"
                >
                  Переписка
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-2 rounded-xl border border-gold-line bg-brand-tint/40 p-2.5">
              <textarea
                className={FIELD}
                rows={6}
                value={draft}
                autoFocus
                maxLength={4000}
                onChange={(e) => setDraft(e.target.value)}
                aria-label="Ответ клиенту"
              />
              <ReplyTemplateChips clientId={lead.client_id!} onPick={setDraft} />
              <p className="text-[0.6875rem] leading-relaxed text-ink-muted">
                Уйдёт клиенту в Telegram от бота и сохранится в переписке. Ответы клиента придут во
                «Входящие».
              </p>
              <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-2">
                <button
                  type="button"
                  onClick={() => setDraft(null)}
                  className="btn-secondary btn-compact"
                >
                  Отмена
                </button>
                <button
                  type="button"
                  disabled={send.isPending || !draft.trim()}
                  onClick={() => {
                    haptic.tap();
                    send.mutate(draft.trim());
                  }}
                  className="btn-primary btn-compact"
                >
                  {send.isPending ? "Отправляю…" : "Отправить от бота"}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {links.length > 0 && lead.status !== "closed" && (
        <div className="flex flex-wrap gap-2">
          {links.map((link, i) => (
            <a
              key={link.href}
              href={link.href}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => {
                e.preventDefault();
                haptic.tap();
                // Answering the client takes the request into work.
                if (lead.status === "new") onStatus("in_progress");
                // Inside Telegram, t.me opens in the app, not in a browser tab.
                // WhatsApp opens with the first reply already typed in.
                openExternal(withWhatsAppText(link.href, reply));
              }}
              className={`${i === 0 && !canAnswerHere ? "btn-primary" : "btn-secondary"} btn-compact`}
            >
              {canAnswerHere && link.kind === "telegram" ? "Написать лично" : link.label}
            </a>
          ))}
          <button type="button" onClick={copyReply} className="btn-secondary btn-compact">
            Скопировать ответ
          </button>
        </div>
      )}

      <div
        className="grid grid-cols-4 p-0.5 rounded-full border border-line"
        role="radiogroup"
        aria-label="Статус заявки"
      >
        {LEAD_STATUS.map((st) => (
          <button
            key={st.value}
            type="button"
            role="radio"
            aria-checked={leadChoice(lead) === st.value}
            onClick={() => {
              if (leadChoice(lead) === st.value) return;
              haptic.select();
              onStatus(st.value);
            }}
            className={`h-8 rounded-full text-[0.75rem] transition-colors ${
              leadChoice(lead) === st.value
                ? "bg-brand-tint text-ink"
                : "text-ink-muted hover:text-ink"
            }`}
          >
            {st.label}
          </button>
        ))}
      </div>
      {leadChoice(lead) === "lost" && (
        <div className="space-y-1.5">
          <div className="text-[0.75rem] text-ink-muted">
            {lead.loss_reason
              ? "Почему не вышло:"
              : "Почему не вышло? Отметьте, чтобы видеть, где теряются заявки"}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {LOSS_REASONS.map((r) => {
              const on = lead.loss_reason === r.value;
              return (
                <button
                  key={r.value}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    haptic.select();
                    onReason(on ? null : r.value);
                  }}
                  className={`h-8 px-3 rounded-full border text-[0.75rem] transition-colors ${
                    on
                      ? "border-gold-line bg-brand-tint text-brand-2"
                      : "border-line text-ink-muted hover:text-ink"
                  }`}
                >
                  {r.label}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </article>
  );
}

/** The saved replies, already filled with this client's details: one tap swaps the draft. */
function ReplyTemplateChips({
  clientId,
  onPick,
}: {
  clientId: string;
  onPick: (text: string) => void;
}) {
  const templates = useQuery({
    queryKey: ["crm-templates"],
    queryFn: () => crmTemplates({ data: { initData: initData() } }),
    staleTime: 5 * 60_000,
  });
  const ctx = useQuery({
    queryKey: ["crm-reply-context", clientId],
    queryFn: () => crmReplyContext({ data: { initData: initData(), id: clientId } }),
    staleTime: 60_000,
  });
  const list = (templates.data ?? []).map((t) => fillTemplate(t, ctx.data ?? {}));
  if (!list.length) return null;
  return (
    <details className="group">
      <summary className="cursor-pointer list-none text-[0.75rem] text-brand-2 [&::-webkit-details-marker]:hidden">
        Другие готовые ответы ({list.length})
      </summary>
      <div className="mt-2 flex flex-col gap-1.5">
        {list.map((t, i) => (
          <button
            key={i}
            type="button"
            onClick={() => {
              haptic.select();
              onPick(t);
            }}
            className="text-start px-3 py-2 rounded-xl border border-line text-[0.8125rem] text-ink-2 hover:border-gold-line"
          >
            {t}
          </button>
        ))}
      </div>
    </details>
  );
}

/** Where requests leaked in the last 30 days, from the managers' marks. */
function LossSummary({ leads }: { leads: AdminLead[] }) {
  const b = lossBreakdown(leads);
  if (!b.total) return null;
  return (
    <div className={`${CARD} p-3.5 text-[0.8125rem] text-ink-2`}>
      <div className="font-medium text-ink">Не вышло за 30 дней: {b.total}</div>
      {b.reasons.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {b.reasons.map((r) => (
            <Badge key={r.value} tone={r.value === "slow" || r.value === "busy" ? "warn" : "muted"}>
              {r.label}: {r.n}
            </Badge>
          ))}
        </div>
      )}
      {b.unmarked > 0 && (
        <div className="mt-1.5 text-[0.75rem] text-ink-muted">
          Без причины: {b.unmarked}. Отметьте причину в карточке заявки.
        </div>
      )}
    </div>
  );
}

function methodLabel(m: string): string {
  const map: Record<string, string> = {
    telegram: "Telegram",
    whatsapp: "WhatsApp",
    phone: "Телефон",
    email: "Email",
  };
  return map[m] || m || "Связь";
}

/** Guest statuses whose perks the owner can rewrite (Russian). */
const PERKS = LEVELS.map((l) => ({
  key: perksKey(l.id),
  name: l.name,
  min: l.min,
  placeholder: DEFAULT_PERKS[l.id].ru,
}));

const SETTINGS_PARTS = [
  ["set-contacts", "Контакты"],
  ["set-brand", "Бренд"],
  ["set-prices", "Цены клуба"],
  ["set-payment", "Оплата"],
  ["set-channels", "Каналы"],
  ["set-perks", "Привилегии"],
] as const;

function SettingsPart({
  id,
  title,
  hint,
  children,
}: {
  id: string;
  title: string;
  hint: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-32 pt-4 border-t border-gold/10 first-of-type:border-0">
      <h3 className="font-serif text-xl text-ink">{title}</h3>
      <p className="mt-0.5 mb-3 text-[0.75rem] text-ink-muted">{hint}</p>
      {children}
    </section>
  );
}

/** A settings key as the owner knows it, for the "what changes" list. */
function settingLabel(key: string, fields: { key: string; label: string }[]): string {
  const field = fields.find((f) => f.key === key);
  if (field) return field.label;
  const perk = PERKS.find((l) => l.key === key);
  if (perk) return `Привилегии: ${perk.name}`;
  if (key === "source_channel") return "Канал-источник";
  if (key === "info_channel") return "Информационный канал";
  if (key === "audience_alert_channel") return "Канал уведомлений о новых участниках";
  if (key === TRUSTED_MANAGERS_KEY) return "Доверенные контакты менеджеров";
  const pay: Record<string, string> = {
    rub: "Реквизиты RUB",
    usdt: "Кошелёк USDT",
    usdc: "Кошелёк USDC",
    btc: "Кошелёк Bitcoin",
    eth: "Кошелёк Ethereum",
    crypto: "Другая криптовалюта",
  };
  const m = /^club_payment_(\w+)_details$/.exec(key);
  if (m && pay[m[1]]) return pay[m[1]];
  const price = /^club_price_(\w+?)_(all|city)_(month|year|forever)$/.exec(key);
  const term = { month: "30 дней", year: "12 месяцев", forever: "навсегда" } as const;
  if (price)
    return `Цена клуба · ${price[1].toUpperCase()} · ${price[2] === "all" ? "все города" : "один город"} · ${term[price[3] as keyof typeof term]}`;
  if (key.startsWith("club_")) return `Цены клуба (${key.replace(/^club_/, "")})`;
  return key;
}

function SettingsAdmin() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["admin-settings"],
    queryFn: () => adminGetSettings({ data: { initData: initData() } }),
  });
  const [form, setForm] = useState<Record<string, string> | null>(null);
  const [preview, setPreview] = useState<AdminSettingsPreview | null>(null);
  const audit = useQuery({
    queryKey: ["admin-settings-audit"],
    queryFn: () => adminListSettingAudit({ data: { initData: initData() } }),
  });
  const values = form ?? {
    [TRUSTED_MANAGERS_KEY]: data?.[TRUSTED_MANAGERS_KEY] ?? "",
    telegram: data?.telegram ?? "",
    whatsapp: data?.whatsapp ?? "",
    email: data?.email ?? "",
    phone: data?.phone ?? "",
    hours: data?.hours ?? "",
    brand_name: data?.brand_name ?? "",
    brand_tagline_ru: data?.brand_tagline_ru ?? "",
    brand_tagline_en: data?.brand_tagline_en ?? "",
    source_channel: data?.source_channel ?? "",
    info_channel: data?.info_channel ?? "",
    audience_alert_channel: data?.audience_alert_channel ?? "",
    club_price_rub_all_forever: data?.club_price_rub_all_forever ?? "",
    club_price_rub_city_forever: data?.club_price_rub_city_forever ?? "",
    club_price_crypto_all_forever: data?.club_price_crypto_all_forever ?? "",
    club_price_crypto_city_forever: data?.club_price_crypto_city_forever ?? "",
    club_payment_rub_details: data?.club_payment_rub_details ?? "",
    club_payment_crypto_details: data?.club_payment_crypto_details ?? "",
    club_price_usd_all_forever: data?.club_price_usd_all_forever ?? "",
    club_price_usd_city_forever: data?.club_price_usd_city_forever ?? "",
    club_payment_usdt_details: data?.club_payment_usdt_details ?? "",
    club_payment_usdc_details: data?.club_payment_usdc_details ?? "",
    club_payment_btc_details: data?.club_payment_btc_details ?? "",
    club_payment_eth_details: data?.club_payment_eth_details ?? "",
    ...Object.fromEntries(CLUB_PRICE_EDITOR_KEYS.map((k) => [k, data?.[k] ?? ""])),
    ...Object.fromEntries(PERKS.map((l) => [l.key, data?.[l.key] ?? ""])),
  };

  const save = useMutation({
    mutationFn: () => adminSetSettings({ data: { initData: initData(), values } }),
    onSuccess: () => {
      toast.success("Сохранено");
      setPreview(null);
      qc.invalidateQueries({ queryKey: ["admin-settings"] });
      qc.invalidateQueries({ queryKey: ["settings"] });
      qc.invalidateQueries({ queryKey: ["site-content"] });
    },
    onError: (e: unknown) => toast.error(errorText(e)),
  });

  const previewMutation = useMutation({
    mutationFn: () => adminPreviewSettings({ data: { initData: initData(), values } }),
    onSuccess: (r) => {
      setPreview(r);
      // The list of changes sits at the end of the long form: bring it into view.
      setTimeout(
        () =>
          document
            .getElementById("settings-preview")
            ?.scrollIntoView({ block: "center", behavior: "smooth" }),
        50,
      );
    },
    onError: (e: unknown) => toast.error(errorText(e, "Не удалось проверить")),
  });

  const rollback = useMutation({
    mutationFn: (item: AdminSettingAudit) =>
      adminRollbackSetting({
        data: {
          initData: initData(),
          id: item.id,
          reason: "owner requested last-change rollback",
        },
      }),
    onSuccess: () => {
      toast.success("Последнее изменение отменено");
      setForm(null);
      setPreview(null);
      void qc.invalidateQueries({ queryKey: ["admin-settings"] });
      void qc.invalidateQueries({ queryKey: ["admin-settings-audit"] });
      void qc.invalidateQueries({ queryKey: ["settings"] });
      void qc.invalidateQueries({ queryKey: ["site-content"] });
    },
    onError: (e: unknown) => toast.error(errorText(e)),
  });

  const updateForm = (next: Record<string, string>) => {
    setForm(next);
    setPreview(null);
  };

  if (isLoading) return <div className="text-ivory/50 text-sm py-8">Загрузка…</div>;
  const inp =
    "w-full px-3 py-2.5 rounded-2xl border border-line bg-card text-ivory text-sm focus:outline-none focus:border-gold";
  const fields: { key: string; label: string; ph: string; help?: string; multiline?: boolean }[] = [
    {
      key: "telegram",
      label: "Telegram",
      ph: "https://t.me/username",
      help: "Полная ссылка на чат консьержа. Пусто — кнопка «Telegram» на сайте не показывается.",
    },
    {
      key: "whatsapp",
      label: "WhatsApp",
      ph: "https://wa.me/79990000000",
      help: "Ссылка wa.me с номером без «+» и пробелов. Пусто — кнопка скрыта.",
    },
    {
      key: "email",
      label: "Email",
      ph: "concierge@domain.com",
      help: "Адрес для писем. Пусто — кнопка «Email» скрыта.",
    },
    {
      key: "phone",
      label: "Телефон",
      ph: "+7 999 000 00 00",
      help: "Номер для звонка. Пусто — кнопка «Позвонить» скрыта.",
    },
    {
      key: "hours",
      label: "Часы работы",
      ph: "10:00 – 22:00",
      help: "Текст рядом с контактами. Произвольный, напр. «Ежедневно 10:00–22:00».",
    },
    {
      key: "brand_name",
      label: "Название бренда",
      ph: BRAND.name,
      help: `Имя в шапке, заголовках и поисковиках. Пусто — по умолчанию «${BRAND.name}».`,
    },
    {
      key: "brand_tagline_ru",
      label: "Слоган (RU)",
      ph: BRAND.taglineRu,
      help: "Короткая подпись под названием на русском. Пусто — стандартная.",
    },
    {
      key: "brand_tagline_en",
      label: "Слоган (EN)",
      ph: BRAND.taglineEn,
      help: "То же для английской версии сайта.",
    },
  ];

  const fieldInput = (fl: (typeof fields)[number]) => (
    <div key={fl.key}>
      <label className="block text-[0.75rem] font-medium text-gold mb-1.5">{fl.label}</label>
      <input
        className={inp}
        value={values[fl.key] ?? ""}
        placeholder={fl.ph}
        onChange={(e) => updateForm({ ...values, [fl.key]: e.target.value })}
      />
      {fl.help && <p className="mt-1.5 text-[11px] leading-relaxed text-ivory/50">{fl.help}</p>}
    </div>
  );
  const dirty = form !== null;
  const trustedRows = (values[TRUSTED_MANAGERS_KEY] ?? "").split("\n");
  const updateTrustedRows = (rows: string[]) =>
    updateForm({ ...values, [TRUSTED_MANAGERS_KEY]: rows.join("\n") });

  return (
    <div className="space-y-4">
      <nav className="flex flex-wrap gap-1.5" aria-label="Части настроек">
        {SETTINGS_PARTS.map(([id, label]) => (
          <a
            key={id}
            href={`#${id}`}
            className="inline-flex items-center h-8 px-3 rounded-full border border-line text-[0.75rem] text-ink-2 hover:text-ink hover:border-gold-line"
          >
            {label}
          </a>
        ))}
      </nav>
      <SettingsPart
        id="set-contacts"
        title="Контакты агентства"
        hint="Куда клиент пишет и звонит. Каждое поле — отдельная кнопка на сайте и в боте; пустое поле просто прячет свою кнопку, ничего не ломая."
      >
        <div className="grid sm:grid-cols-2 gap-3">{fields.slice(0, 5).map(fieldInput)}</div>
        <div className="mt-5 space-y-3">
          <h3 className="font-serif text-xl text-ink">Доверенные контакты менеджеров</h3>
          <p className="text-xs leading-relaxed text-ivory/60">
            Добавьте рабочие контакты всех менеджеров. Они будут проходить проверку подлинности на
            сайте и в боте. У одного менеджера может быть несколько контактов: Telegram, телефон (в
            том числе WhatsApp) и email. Список изменяет только владелец.
          </p>
          {trustedRows.map((contact, index) => (
            <div key={index} className="flex items-center gap-2">
              <input
                className={inp}
                aria-label={`Доверенный контакт ${index + 1}`}
                placeholder="@username, +7… или email"
                maxLength={200}
                value={contact}
                onChange={(e) =>
                  updateTrustedRows(trustedRows.map((v, i) => (i === index ? e.target.value : v)))
                }
              />
              <button
                type="button"
                className="shrink-0 rounded-xl p-3 text-ivory/60 hover:text-red-400"
                aria-label={`Удалить доверенный контакт ${index + 1}`}
                onClick={() => updateTrustedRows(trustedRows.filter((_, i) => i !== index))}
              >
                <Trash2 size={18} />
              </button>
            </div>
          ))}
          <button
            type="button"
            className="text-sm text-gold disabled:opacity-40"
            disabled={trustedRows.length >= TRUSTED_MANAGERS_MAX}
            onClick={() => updateTrustedRows([...trustedRows, ""])}
          >
            + Добавить контакт
          </button>
          <p className="text-[11px] leading-relaxed text-ivory/50">
            После сохранения удалённый контакт перестанет проходить проверку, если он также не
            указан среди основных контактов агентства выше. Основной Telegram остаётся контактом для
            кнопки связи с консьержем.
          </p>
        </div>
      </SettingsPart>
      <SettingsPart
        id="set-brand"
        title="Бренд"
        hint="Название и слоган видны в шапке сайта, в заголовке вкладки и в результатах поиска. Меняются сразу на всех страницах."
      >
        <div className="space-y-3">{fields.slice(5).map(fieldInput)}</div>
      </SettingsPart>

      <div id="set-prices" className="scroll-mt-32">
        <ClubPricesEditor
          initData={initData}
          values={values}
          onChange={updateForm}
          inputClass={inp}
        />
      </div>

      <div id="set-payment" className="scroll-mt-32 pt-4 border-t border-gold/10 space-y-3">
        <div>
          <p className="font-serif text-xl text-ink">Ручная оплата</p>
          <p className="mt-1 text-[11px] leading-relaxed text-ivory/50">
            Цены в рублях и USD задаются выше, в «Ценах закрытого каталога». Здесь реквизиты: способ
            появится у клиента, когда для него есть и цена, и кошелёк. Доступ откроется после
            подтверждения менеджером в боте.
          </p>
          <p className="mt-1 text-[11px] leading-relaxed text-ivory/50">
            Автоматическая криптооплата (без менеджера): заведите кабинет NOWPayments и добавьте в
            Railway переменные NOWPAYMENTS_API_KEY и NOWPAYMENTS_IPN_SECRET. Цены берутся из полей
            USD ниже, доступ открывается сам после подтверждения сети.
          </p>
        </div>
        <p className="text-[0.75rem] font-medium text-gold">Фиксированные крипто-цены (запасные)</p>
        <p className="-mt-1 text-[11px] leading-relaxed text-ivory/50">
          Если заполнить — именно эти суммы в USDT показываются при ручной криптооплате вместо
          пересчёта от цен выше. Оставьте пустыми, чтобы использовать общие цены из «Цен закрытого
          каталога».
        </p>
        <div className="grid sm:grid-cols-2 gap-3">
          {(
            [
              ["club_price_crypto_all_forever", "Crypto · все города · навсегда"],
              ["club_price_crypto_city_forever", "Crypto · один город · навсегда"],
            ] as const
          ).map(([key, label]) => (
            <div key={key}>
              <label className="block text-[0.75rem] font-medium text-gold mb-1.5">{label}</label>
              <input
                className={inp}
                value={values[key] ?? ""}
                placeholder={
                  key.includes("usd")
                    ? "например 120 (в долларах)"
                    : key.includes("crypto")
                      ? "например 120 USDT"
                      : "например 12 000 ₽"
                }
                onChange={(e) => updateForm({ ...values, [key]: e.target.value })}
              />
            </div>
          ))}
        </div>
        {(
          [
            [
              "club_payment_rub_details",
              "Реквизиты для RUB",
              "Карта/СБП, получатель, комментарий к переводу…",
              "Что клиент видит, когда выбирает оплату рублями. Укажите номер карты или СБП, имя получателя и что написать в комментарии.",
            ],
            [
              "club_payment_usdt_details",
              "Кошелёк USDT",
              "TRC20: T…\nERC20: 0x… (укажите сеть для каждого адреса)",
              "Обязательно укажите сеть у каждого адреса (TRC20, ERC20…). Перевод в чужой сети теряется безвозвратно.",
            ],
            [
              "club_payment_usdc_details",
              "Кошелёк USDC",
              "ERC20: 0x…\nили другая сеть с адресом",
              "Та же логика, что и у USDT: адрес + сеть. Сеть обязательно подписать.",
            ],
            [
              "club_payment_btc_details",
              "Кошелёк Bitcoin",
              "bc1…",
              "Адрес сети Bitcoin. Клиент платит сумму в BTC, пересчитанную от цены в USD по текущему курсу.",
            ],
            [
              "club_payment_eth_details",
              "Кошелёк Ethereum",
              "0x… (сеть Ethereum)",
              "Адрес сети Ethereum. Сумма в ETH считается от цены в USD по текущему курсу.",
            ],
            [
              "club_payment_crypto_details",
              "Другая криптовалюта (по желанию)",
              "Сеть, адрес кошелька, memo/tag и что прислать менеджеру…",
              "Запасной вариант для монет, которых нет выше. Клиент отправляет чек менеджеру, доступ открывается вручную.",
            ],
          ] as const
        ).map(([key, label, placeholder, help]) => (
          <div key={key}>
            <label className="block text-[0.75rem] font-medium text-gold mb-1.5">{label}</label>
            <textarea
              className={`${inp} min-h-24 resize-y`}
              value={values[key] ?? ""}
              placeholder={placeholder}
              onChange={(e) => updateForm({ ...values, [key]: e.target.value })}
            />
            <p className="mt-1.5 text-[11px] leading-relaxed text-ivory/50">{help}</p>
          </div>
        ))}
      </div>

      <div id="set-channels" className="scroll-mt-32 pt-4 border-t border-gold/10">
        <p className="font-serif text-xl text-ink mb-1">Каналы Telegram</p>
        <p className="mb-3 text-[11px] leading-relaxed text-ivory/50">
          Источник анкет, публичная витрина и служебные уведомления настраиваются отдельно.
        </p>
        <label className="block text-[0.75rem] font-medium text-gold mb-1.5">
          Канал-источник (необязательно)
        </label>
        <input
          className={inp}
          value={values.source_channel ?? ""}
          placeholder="@mychannel"
          onChange={(e) => updateForm({ ...values, source_channel: e.target.value })}
        />
        <p className="mt-1.5 text-[11px] leading-relaxed text-ivory/50">
          Откуда вы пересылаете боту посты-анкеты. Если указан — бот принимает анкеты только из
          этого канала и игнорирует пересылки из других (защита от случайного добавления). Пусто —
          принимается пересылка из любого чата.
        </p>
      </div>
      <div>
        <label className="block text-[0.75rem] font-medium text-gold mb-1.5">
          Информационный канал (необязательно)
        </label>
        <input
          className={inp}
          value={values.info_channel ?? ""}
          placeholder="@mychannel"
          onChange={(e) => updateForm({ ...values, info_channel: e.target.value })}
        />
        <p className="mt-1.5 text-[11px] leading-relaxed text-ivory/50">
          Витрина для публики: когда вы публикуете анкету, бот сам постит её анонс сюда. Бот должен
          быть администратором этого канала с правом публикации. Ссылка на канал показывается гостям
          на сайте.
        </p>
      </div>

      <div>
        <label className="block text-[0.75rem] font-medium text-gold mb-1.5">
          Канал уведомлений о новых участниках
        </label>
        <input
          className={inp}
          value={values.audience_alert_channel ?? ""}
          placeholder="@service_channel или -100…"
          onChange={(e) => updateForm({ ...values, audience_alert_channel: e.target.value })}
        />
        <p className="mt-1.5 text-[11px] leading-relaxed text-ivory/50">
          Новые пользователи бота и новые подписчики каналов, где бот — администратор. Укажите
          служебный канал и добавьте туда основного бота администратором с правом публикации. Пусто
          — отключено. Личные уведомления менеджерам продолжают приходить.
        </p>
      </div>

      <div id="set-perks" className="scroll-mt-32 pt-4 border-t border-gold/10">
        <div className="font-serif text-xl text-ink mb-1">Привилегии гостей</div>
        <p className="mb-3 text-[11px] text-ivory/50">
          Статус растёт с выполненными заявками и рекомендациями друзей. Текст виден гостю в боте
          (/bonus) и на странице «Привилегии». Пусто — стандартный текст.
        </p>
        {PERKS.map((l) => (
          <div key={l.key} className="mb-3">
            <label className="block text-[0.75rem] font-medium text-gold mb-1.5">
              {l.name} · с {l.min}
            </label>
            <textarea
              rows={2}
              className={inp}
              value={values[l.key] ?? ""}
              placeholder={l.placeholder}
              onChange={(e) => updateForm({ ...values, [l.key]: e.target.value })}
            />
          </div>
        ))}
      </div>
      {preview && (
        <div
          id="settings-preview"
          className="rounded-xl border border-gold/25 bg-gold/5 p-3 text-xs text-ivory/70"
          role="status"
        >
          <p className="text-gold font-medium">
            Изменений: {preview.changedCount}. Проверьте их и нажмите «Сохранить».
          </p>
          {preview.changes.length > 0 ? (
            <ul className="mt-2 space-y-1">
              {preview.changes.map((change) => (
                <li key={change.key} className="flex flex-wrap gap-x-2">
                  <span className="text-ivory/90 font-medium">
                    {settingLabel(change.key, fields)}:
                  </span>
                  <span>{change.before}</span>
                  <span aria-hidden="true">→</span>
                  <span>{change.after}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2">Новых изменений нет.</p>
          )}
        </div>
      )}

      <SettingsPart
        id="set-audit"
        title="История изменений и откат"
        hint="Значения показываются в безопасном виде. Откат сработает только если настройку после этой записи никто не менял."
      >
        {audit.isLoading ? (
          <p className="text-sm text-ivory/50">Загрузка журнала…</p>
        ) : (audit.data ?? []).length === 0 ? (
          <p className="text-sm text-ivory/50">Изменений настроек пока нет.</p>
        ) : (
          <div className="space-y-2">
            {(audit.data ?? []).map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line p-3 text-xs text-ivory/70"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium text-ivory">
                    {settingLabel(item.key, fields)}
                  </p>
                  <p className="mt-1 break-words">
                    {item.before} → {item.after}
                  </p>
                  <p className="mt-1 text-[11px] text-ivory/45">
                    {new Date(item.createdAt).toLocaleString()} · {item.reason}
                  </p>
                </div>
                <button
                  type="button"
                  className="px-3 py-2 rounded-full border border-gold-line text-gold hover:bg-gold/10 disabled:opacity-50"
                  disabled={rollback.isPending || item.reason.startsWith("rollback:")}
                  onClick={() => rollback.mutate(item)}
                >
                  {rollback.isPending ? "Откат…" : "Откатить"}
                </button>
              </div>
            ))}
          </div>
        )}
      </SettingsPart>

      {dirty && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gold/20 bg-gold/5 px-3 py-2 text-xs text-ivory/70">
          <span>Есть несохранённые изменения настроек.</span>
          <button
            type="button"
            className="px-3 py-2 rounded-full border border-line text-ivory/80 hover:border-gold-line hover:text-ivory"
            onClick={() => {
              setForm(null);
              setPreview(null);
            }}
            disabled={save.isPending || previewMutation.isPending}
          >
            Отменить изменения
          </button>
        </div>
      )}

      <div
        className="sticky z-20 -mx-1 px-1 py-2.5 surface-blur border-t border-line grid grid-cols-2 gap-2"
        style={{ bottom: "calc(var(--safe-bottom) + 0.5rem)" }}
      >
        <button
          type="button"
          onClick={() => {
            haptic.tap();
            previewMutation.mutate();
          }}
          disabled={!dirty || previewMutation.isPending || save.isPending}
          className="py-3 rounded-full border border-gold-line text-gold text-[0.8125rem] font-medium disabled:opacity-50"
        >
          {previewMutation.isPending
            ? "Проверка…"
            : dirty
              ? "1. Проверить изменения"
              : "Изменений нет"}
        </button>
        <button
          type="button"
          onClick={() => {
            haptic.tap();
            save.mutate();
          }}
          disabled={save.isPending || !preview || preview.changedCount === 0}
          className="py-3 rounded-full bg-brand text-paper text-[0.8125rem] font-medium disabled:opacity-50"
        >
          {save.isPending ? "Сохранение…" : "2. Сохранить"}
        </button>
      </div>
    </div>
  );
}

/**
 * Every interface text of the site, editable per language. An empty field
 * means "use the default", shown as the placeholder.
 */
function TextsAdmin() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["admin-settings"],
    queryFn: () => adminGetSettings({ data: { initData: initData() } }),
  });
  const [section, setSection] = useState(TEXT_SECTIONS[0].id);
  const [query, setQuery] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const save = useMutation({
    mutationFn: (values: Record<string, string>) =>
      adminSetSettings({ data: { initData: initData(), values } }),
    onSuccess: (_r, values) => {
      toast.success("Сохранено — на сайте обновится в течение минуты");
      setDrafts((d) => {
        const next = { ...d };
        for (const k of Object.keys(values)) delete next[k];
        return next;
      });
      qc.invalidateQueries({ queryKey: ["admin-settings"] });
      qc.invalidateQueries({ queryKey: ["site-content"] });
    },
    onError: (e: unknown) => toast.error(errorText(e)),
  });

  if (isLoading) return <div className="text-ivory/50 text-sm py-8">Загрузка…</div>;
  const q = query.trim().toLowerCase();
  const keys = q
    ? TEXT_SECTIONS.flatMap((s) => keysInSection(s.id)).filter((k) =>
        (["ru", "en"] as EditableLocale[]).some((l) =>
          `${data?.[textSettingKey(l, k)] ?? ""} ${defaultText(l, k)}`.toLowerCase().includes(q),
        ),
      )
    : keysInSection(section);
  const inp =
    "w-full px-3 py-2 rounded-2xl border border-line bg-card text-ivory text-sm focus:outline-none focus:border-gold";

  return (
    <div className="space-y-4">
      <input
        className={inp}
        value={query}
        placeholder="Поиск по тексту…"
        onChange={(e) => setQuery(e.target.value)}
      />
      {!q && (
        <div className="flex flex-wrap gap-1.5">
          {TEXT_SECTIONS.map((s) => (
            <button
              key={s.id}
              onClick={() => setSection(s.id)}
              className={`px-2.5 py-1.5 text-[11px] border ${
                section === s.id ? "border-gold text-gold" : "border-gold/20 text-ivory/60"
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>
      )}
      {keys.length === 0 && <p className="text-ivory/50 text-sm">Ничего не найдено.</p>}
      {keys.map((k) => {
        const fields = (["ru", "en"] as EditableLocale[]).map((l) => {
          const sk = textSettingKey(l, k);
          return { l, sk, value: drafts[sk] ?? data?.[sk] ?? "", dirty: sk in drafts };
        });
        const changed = fields.filter((f) => f.dirty);
        const overridden = fields.some((f) => (data?.[f.sk] ?? "").trim());
        return (
          <div key={k} className="pt-3 border-t border-gold/10 space-y-2">
            {fields.map((f) => (
              <div key={f.sk}>
                <label className="block text-[0.75rem] font-medium text-gold mb-1">
                  {f.l.toUpperCase()}
                </label>
                <textarea
                  className={inp}
                  rows={defaultText(f.l, k).length > 80 ? 3 : 1}
                  value={f.value}
                  placeholder={defaultText(f.l, k)}
                  onChange={(e) => setDrafts({ ...drafts, [f.sk]: e.target.value })}
                />
              </div>
            ))}
            <div className="flex gap-2">
              {changed.length > 0 && (
                <button
                  onClick={() =>
                    save.mutate(Object.fromEntries(changed.map((f) => [f.sk, f.value])))
                  }
                  disabled={save.isPending}
                  className="px-3 py-1.5 rounded-full bg-brand text-paper font-medium text-[0.75rem] font-medium"
                >
                  Сохранить
                </button>
              )}
              {overridden && !changed.length && (
                <button
                  onClick={() => save.mutate(Object.fromEntries(fields.map((f) => [f.sk, ""])))}
                  disabled={save.isPending}
                  className="px-3 py-1.5 rounded-xl border border-line text-ivory/70 text-[11px]"
                >
                  Вернуть исходный текст
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
