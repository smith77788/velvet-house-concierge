import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { currentBulkSelection, sameBulkSnapshot, type BulkSelection } from "./crm-bulk-selection";
import { directoryReadState, validDirectoryPage } from "./crm-directory-read";
import { VaultThread } from "./VaultThread";
import { DealBox } from "./DealsPanel";
import { CardVersions, DuplicatePairs } from "./ContactsTools";
import { plainBrandName } from "@/lib/brand-name";
import { useI18n } from "@/lib/i18n";
import { fillTemplate, REPLY_PLACEHOLDERS } from "@/lib/reply-templates";
import { ProfileName } from "./admin-links";
import {
  ACCESS_BY_EVIDENCE,
  OPERATOR_ACCESS_ICON,
  OPERATOR_ACCESS_LABEL,
  OPERATOR_CLIENT_ACCESS,
  type OperatorClientAccess,
} from "@/lib/client-access";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/lib/toast";
import {
  Search,
  X,
  Download,
  Upload,
  Send,
  MessageCircle,
  Trash2,
  ShieldCheck,
  History,
  StickyNote,
  Inbox,
  User,
  Star,
  SlidersHorizontal,
  Clock3,
  Check,
  Sparkles,
  Gift,
  Plus,
  ArrowLeft,
} from "lucide-react";
import {
  crmList,
  crmOverview,
  crmCard,
  crmUpdate,
  crmAddNote,
  crmDeleteNote,
  crmErase,
  crmExport,
  crmExportAccessCounts,
  crmImport,
  crmAudit,
  crmSetRetention,
  crmSendMessage,
  crmSuggestReplies,
  crmTranslate,
  crmMarkRead,
  crmAllowDirect,
  crmBan,
  crmAddTask,
  crmTaskDone,
  crmDeleteTask,
  crmMerge,
  crmBulk,
  crmTemplates,
  crmReplyContext,
  crmSetTemplates,
  crmRecommend,
  crmSendSelection,
  crmCardExtras,
  crmAnswering,
  crmAnsweringAll,
  crmAssign,
  crmAddDate,
  crmAdmins,
  crmDeleteDate,
  crmGetSettings,
  crmSaveSettings,
  type CrmFilter,
  type ClientRow,
  type ClientCard,
} from "@/lib/crm.server";
import { adminSetLeadStatus } from "@/lib/admin.server";
import { confirmAction, getInitData, haptic, openExternal, useBackButton } from "@/lib/telegram";
import { firstReply, leadContactLinks, withWhatsAppText } from "@/lib/lead-contact";
import { formatDay } from "@/lib/calendar";
import { BRAND } from "@/lib/site";
import { photoSrc } from "@/lib/image";
import { getCity } from "@/lib/cities";
import { isForever } from "@/lib/club-access";
import { INPUT } from "./ui";
import { errorText } from "@/lib/error-text";
import { plainText } from "@/lib/plain-text";

// Client base in the admin: one searchable list with quick filters, and a card
// per client with tabs (overview, conversation, requests, history, notes).
// Export to Excel/CSV (download or straight into the admin's bot chat) and
// import from the same files.

const initData = () => getInitData();
const onErr = (e: unknown) => toast.error(errorText(e));

const STATUSES = [
  { value: "new", label: "Новый", cls: "text-gold border-gold/40" },
  { value: "active", label: "В работе", cls: "text-sky-400 border-sky-400/40" },
  { value: "regular", label: "Постоянный", cls: "text-emerald-400 border-emerald-400/40" },
  { value: "vip", label: "VIP", cls: "text-amber-300 border-amber-300/50" },
  { value: "paused", label: "Пауза", cls: "text-ivory/50 border-ivory/20" },
  { value: "blocked", label: "Чёрный список", cls: "text-rose-400 border-rose-400/40" },
] as const;

type Status = (typeof STATUSES)[number]["value"];

const TEMP: Record<string, { label: string; cls: string }> = {
  hot: { label: "горячий", cls: "bg-rose-500" },
  warm: { label: "тёплый", cls: "bg-amber-400" },
  cold: { label: "холодный", cls: "bg-sky-500/70" },
};

const statusOf = (v: string) => STATUSES.find((s) => s.value === v) ?? STATUSES[0];

const QUICK: { key: string; label: string; filter: Partial<CrmFilter> }[] = [
  { key: "all", label: "Все", filter: {} },
  { key: "mine", label: "👤 Мои", filter: { mine: true } },
  { key: "unread", label: "Непрочитанные", filter: { unread: true, sort: "messages" } },
  { key: "tasks", label: "Задачи на сегодня", filter: { tasksDue: true, sort: "tasks" } },
  { key: "hot", label: "🔥 Горячие", filter: { temperature: "hot" } },
  { key: "open", label: "Открытые заявки", filter: { leads: "open" } },
  { key: "new", label: "Новые", filter: { status: "new", sort: "created" } },
  { key: "vip", label: "VIP", filter: { status: "vip" } },
  { key: "paid", label: "Платили", filter: { paid: "paid", sort: "paid" } },
  { key: "member", label: "Доступ активен", filter: { paid: "member" } },
  { key: "cold", label: "Холодные", filter: { temperature: "cold" } },
  { key: "access-active", label: "● Связь подтверждалась", filter: { access: "active" } },
  { key: "access-banned", label: "⛔ Забанены", filter: { access: "banned" } },
  { key: "bot-blocked", label: "🚫 Заблокировали бота", filter: { access: "bot_blocked" } },
];

// Filters behind the overview tiles that have no chip of their own: a tile
// opens exactly the clients its number counts.
const TILE_ONLY: { key: string; filter: Partial<CrmFilter> }[] = [
  { key: "week", filter: { createdDays: 7, sort: "created" } },
  { key: "active30", filter: { activeDays: 30 } },
];

const SORTS: { value: NonNullable<CrmFilter["sort"]>; label: string }[] = [
  { value: "activity", label: "По активности" },
  { value: "messages", label: "По сообщениям" },
  { value: "tasks", label: "По задачам" },
  { value: "created", label: "Сначала новые" },
  { value: "leads", label: "По числу заявок" },
  { value: "paid", label: "По оплатам" },
  { value: "name", label: "По имени" },
];

const FIELD = INPUT;
const CHIP =
  "shrink-0 px-3.5 h-9 inline-flex items-center rounded-full text-[0.8125rem] border transition-colors whitespace-nowrap";
const BTN =
  "inline-flex items-center justify-center gap-1.5 px-3.5 min-h-10 rounded-full border border-line-strong text-[0.8125rem] font-medium text-ink-2 hover:text-brand-2 hover:border-gold-line transition-colors disabled:opacity-40";

function ago(v: string | null | undefined): string {
  if (!v) return "—";
  const ms = Date.now() - new Date(v).getTime();
  const m = Math.round(ms / 60000);
  if (m < 1) return "только что";
  if (m < 60) return `${m} мин назад`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} ч назад`;
  const d = Math.round(h / 24);
  if (d < 31) return `${d} дн назад`;
  return new Date(v).toLocaleDateString("ru-RU");
}

const when = (v: string | null | undefined) =>
  v
    ? new Date(v).toLocaleString("ru-RU", {
        day: "2-digit",
        month: "2-digit",
        year: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";

function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return v;
}

function clientName(c: Pick<ClientRow, "display_name" | "first_name" | "tg_username" | "phones">) {
  return (
    c.display_name ||
    c.first_name ||
    (c.tg_username ? `@${c.tg_username}` : "") ||
    c.phones[0] ||
    "Без имени"
  );
}

// ======================================================================

export function ClientsAdmin({ openId }: { openId?: string | null }) {
  const [quick, setQuick] = useState("all");
  const [q, setQ] = useState("");
  const [more, setMore] = useState(false);
  const [status, setStatus] = useState<"" | Status>("");
  const [tag, setTag] = useState("");
  const [source, setSource] = useState("");
  const [sort, setSort] = useState<NonNullable<CrmFilter["sort"]>>("activity");
  const [opened, setOpened] = useState<string | null>(openId ?? null);
  const [panel, setPanel] = useState<"" | "export" | "import" | "audit">("");
  const [selecting, setSelecting] = useState(false);
  const selectionScope = JSON.stringify([quick, q, status, tag, source, sort]);
  const [selection, setSelection] = useState<BulkSelection>(() => ({
    scope: selectionScope,
    ids: new Set(),
  }));
  const [bulkBusy, setBulkBusy] = useState(false);
  const bulkLock = useRef(false);
  const beginBulk = () => {
    if (bulkLock.current) return false;
    bulkLock.current = true;
    setBulkBusy(true);
    return true;
  };
  const endBulk = () => {
    bulkLock.current = false;
    setBulkBusy(false);
  };
  const dq = useDebounced(q);

  const filter: CrmFilter = useMemo(() => {
    const base = [...QUICK, ...TILE_ONLY].find((x) => x.key === quick)?.filter ?? {};
    return {
      sort,
      ...base,
      q: dq || undefined,
      ...(status ? { status } : {}),
      ...(tag ? { tag } : {}),
      ...(source ? { source } : {}),
    };
  }, [quick, dq, status, tag, source, sort]);

  const overview = useQuery({
    queryKey: ["crm-overview"],
    queryFn: () => crmOverview({ data: { initData: initData() } }),
    staleTime: 30_000,
  });

  const PAGE = 40;
  const list = useInfiniteQuery({
    queryKey: ["crm-list", filter],
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const page = await crmList({
        data: { initData: initData(), filter: { ...filter, limit: PAGE, offset: pageParam } },
      });
      // A reply without the list (e.g. while the server restarts after a
      // deploy) is a failed load to retry, not a page that crashes the admin.
      if (!validDirectoryPage(page, pageParam)) throw new Error("Список клиентов не загрузился");
      return page;
    },
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((n, p) => n + (p?.rows?.length ?? 0), 0);
      return last && loaded < last.total ? loaded : undefined;
    },
    refetchInterval: 30_000,
  });
  const rows = list.data?.pages.flatMap((p) => p?.rows ?? []) ?? [];
  const readState = directoryReadState(list, q === dq);
  const selectionReady = readState === "ready";
  const visibleIds = new Set(rows.map((row) => row.id));
  const current = currentBulkSelection(
    selection,
    selectionScope,
    selectionReady ? visibleIds : null,
  );
  // Adjust before children commit so a previous scope (including A → B → A)
  // cannot render or revive old recipients. Pagination retains still-visible IDs.
  if (current !== selection) setSelection(current);
  const selected = current.ids;
  const replaceSelected = (ids: ReadonlySet<string>) =>
    setSelection({ scope: selectionScope, ids });
  const toggle = (id: string) => {
    if (!selectionReady || !visibleIds.has(id)) return;
    setSelection((prev) => {
      if (prev.scope !== selectionScope) return prev;
      const ids = new Set(prev.ids);
      if (ids.has(id)) ids.delete(id);
      else ids.add(id);
      return { scope: selectionScope, ids };
    });
  };
  const total = list.data?.pages[0]?.total;
  const ov = overview.data;
  const readLabel = readState === "ready" ? `Найдено: ${total}`
    : readState === "error" ? "Список клиентов недоступен"
    : readState === "paused" ? "Загрузка приостановлена — ждём соединения"
    : readState === "pending-search" ? "Уточняем поиск…"
    : readState === "checking" ? "Проверяем список…"
    : "Загрузка…";

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
        {[
          { label: "Клиентов", value: ov?.total, key: "all" },
          { label: "Непрочитано", value: ov?.unreadClients, key: "unread", accent: true },
          { label: "Открытые заявки", value: ov?.withOpenLeads, key: "open", accent: true },
          { label: "Новых за неделю", value: ov?.newWeek, key: "week" },
          { label: "Активны 30 дн", value: ov?.activeMonth, key: "active30" },
        ].map((c) => (
          <button
            key={c.label}
            onClick={() => {
              haptic.tap();
              setQuick(c.key);
            }}
            className="rounded-2xl border border-line bg-card p-2.5 text-center"
          >
            <div
              className={`serif text-xl ${c.accent && (c.value ?? 0) > 0 ? "text-gold" : "text-ivory"}`}
            >
              {c.value ?? "—"}
            </div>
            <div className="text-[0.75rem] font-medium text-ivory/50 mt-0.5 leading-tight">
              {c.label}
            </div>
          </button>
        ))}
      </div>

      {(overview.isError || overview.fetchStatus === "paused") && (
        <div role="status" className="text-[11px] text-ivory/60">
          Сводка недоступна{ov ? " — показаны прежние значения" : ""}
        </div>
      )}
      <div className="relative">
        <Search className="w-4 h-4 text-ivory/60 absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Имя, @username, телефон, e-mail, ID, заметка…"
          className={`${FIELD} pl-9 pr-9`}
          inputMode="search"
        />
        {q && (
          <button
            onClick={() => setQ("")}
            className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-ivory/50"
            aria-label="Очистить"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      <div className="flex gap-1.5 overflow-x-auto pb-1 -mx-1 px-1">
        {QUICK.map((x) => (
          <button
            key={x.key}
            onClick={() => {
              haptic.tap();
              setQuick(x.key);
            }}
            className={`${CHIP} ${quick === x.key ? "border-gold text-gold bg-gold/5" : "border-gold/20 text-ivory/60"}`}
          >
            {x.label}
          </button>
        ))}
        <button
          onClick={() => setMore((v) => !v)}
          className={`${CHIP} inline-flex items-center gap-1 ${more ? "border-gold text-gold" : "border-gold/20 text-ivory/60"}`}
        >
          <SlidersHorizontal className="w-3 h-3" /> Ещё
        </button>
      </div>

      {more && (
        <div className="grid grid-cols-2 gap-2 p-3 rounded-2xl border border-line bg-card">
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as Status | "")}
            className={FIELD}
          >
            <option value="">Любой статус</option>
            {STATUSES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as typeof sort)}
            className={FIELD}
          >
            {SORTS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
          <select value={tag} onChange={(e) => setTag(e.target.value)} className={FIELD}>
            <option value="">Любой тег</option>
            {ov?.tags.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <select value={source} onChange={(e) => setSource(e.target.value)} className={FIELD}>
            <option value="">Любой источник</option>
            {ov?.sources.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <button
            className={`${BTN} col-span-2`}
            onClick={() => {
              setStatus("");
              setTag("");
              setSource("");
              setSort("activity");
              setQuick("all");
              setQ("");
            }}
          >
            Сбросить фильтры
          </button>
        </div>
      )}

      <div className="flex flex-wrap gap-1.5">
        <button className={BTN} onClick={() => setPanel(panel === "export" ? "" : "export")}>
          <Download className="w-3.5 h-3.5" /> Экспорт
        </button>
        <button className={BTN} onClick={() => setPanel(panel === "import" ? "" : "import")}>
          <Upload className="w-3.5 h-3.5" /> Импорт
        </button>
        <button className={BTN} onClick={() => setPanel(panel === "audit" ? "" : "audit")}>
          <ShieldCheck className="w-3.5 h-3.5" /> Журнал и хранение
        </button>
        <button
          className={`${BTN} ${selecting ? "text-gold border-gold" : ""}`}
          onClick={() => {
            setSelecting((v) => !v);
            replaceSelected(new Set());
          }}
        >
          <Check className="w-3.5 h-3.5" /> {selecting ? "Готово" : "Выбрать"}
        </button>
      </div>

      {selecting && (
        <BulkBar
          key={selectionScope}
          ids={selected}
          ready={selectionReady}
          busy={bulkBusy}
          begin={beginBulk}
          end={endBulk}
          tags={ov?.tags ?? []}
          onSelectAll={() => {
            if (selectionReady) replaceSelected(visibleIds);
          }}
          onDone={(submitted) =>
            setSelection((prev) =>
              prev.scope === selectionScope && prev.ids === submitted
                ? { scope: selectionScope, ids: new Set() }
                : prev,
            )
          }
        />
      )}

      <DuplicatePairs onOpen={(id) => setOpened(id)} />

      {panel === "export" && <ExportPanel filter={filter} scope={quick} />}
      {panel === "import" && <ImportPanel />}
      {panel === "audit" && <AuditPanel retentionDays={ov?.retentionDays ?? 0} />}

      <div role="status" className="text-[11px] text-ivory/50">
        {readLabel}
        {readState !== "ready" && rows.length > 0 && " · показаны прежние результаты"}
      </div>
      {readState === "error" && (
        <button className={`${BTN} w-full`} onClick={() => void list.refetch()}>Повторить</button>
      )}

      {readState === "ready" && rows.length === 0 && (
        <div className="py-10 text-center text-sm text-ivory/60">
          {dq || quick !== "all" || status || tag || source
            ? "Никого не нашлось. Попробуйте другой запрос или фильтр."
            : "Клиентов пока нет. Они появятся, как только кто-то откроет бота, приложение или оставит заявку."}
        </div>
      )}

      <div className="space-y-2">
        {rows.map((c) => (
          <ClientListItem
            key={c.id}
            c={c}
            selecting={selecting}
            selected={selectionReady && selected.has(c.id)}
            onOpen={() => (selecting ? toggle(c.id) : setOpened(c.id))}
          />
        ))}
      </div>

      {list.hasNextPage && (
        <button
          className={`${BTN} w-full`}
          disabled={readState !== "ready" || list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          {list.isFetchingNextPage ? "Загрузка…" : "Показать ещё"}
        </button>
      )}

      {opened && <ClientCardView id={opened} onClose={() => setOpened(null)} />}
    </div>
  );
}

/** Who is writing to which client right now (refreshed every 10 s), and who I am. */
function useAnswering() {
  return useQuery({
    queryKey: ["crm-answering"],
    queryFn: () => crmAnsweringAll({ data: { initData: initData() } }),
    refetchInterval: 10_000,
    staleTime: 5_000,
  });
}

/** Manager id → name, for "who is responsible" on inbox rows. */
function useAdminNames() {
  return useQuery({
    queryKey: ["crm-admins"],
    queryFn: () => crmAdmins({ data: { initData: initData() } }),
    staleTime: 5 * 60_000,
  });
}

/**
 * «Входящие»: everyone who waits for the agency, oldest wait first. A tap opens
 * the full client card straight on the chat (or on the open request), so a
 * phone answer is two taps: the client, then the reply field.
 */
export function InboxPanel({ openId }: { openId?: string | null }) {
  const [opened, setOpened] = useState<{ id: string; tab: CardTab } | null>(
    openId ? { id: openId, tab: "chat" } : null,
  );
  const load = (filter: CrmFilter) => async () => {
    const page = await crmList({
      data: { initData: initData(), filter: { ...filter, limit: 50 } },
    });
    if (!page || !Array.isArray(page.rows)) throw new Error("Список не загрузился");
    return page.rows;
  };
  const waiting = useQuery({
    queryKey: ["crm-list", "inbox-unread"],
    queryFn: load({ unread: true, sort: "messages" }),
    refetchInterval: 15_000,
  });
  const open = useQuery({
    queryKey: ["crm-list", "inbox-open"],
    queryFn: load({ leads: "open", sort: "activity" }),
    refetchInterval: 30_000,
  });
  const unread = [...(waiting.data ?? [])].sort(
    (a, b) =>
      new Date(a.last_message_at ?? 0).getTime() - new Date(b.last_message_at ?? 0).getTime(),
  );
  const unreadIds = new Set(unread.map((c) => c.id));
  const openRows = (open.data ?? []).filter((c) => !unreadIds.has(c.id));
  // A request nobody has answered yet waits like a message does: it goes on
  // top, oldest first, not among the requests already in work.
  const fresh = openRows
    .filter((c) => (c.leads_new ?? 0) > 0)
    .sort(
      (a, b) => new Date(a.last_lead_at ?? 0).getTime() - new Date(b.last_lead_at ?? 0).getTime(),
    );
  const requests = openRows.filter((c) => !((c.leads_new ?? 0) > 0));
  const loading = waiting.isLoading || open.isLoading;
  const emptyRows = unread.length === 0 && fresh.length === 0 && requests.length === 0;
  const [phrases, setPhrases] = useState(false);
  const [onlyMine, setOnlyMine] = useState(false);
  const answering = useAnswering().data;
  const me = answering?.me;
  const names = new Map((useAdminNames().data?.admins ?? []).map((a) => [a.id, a.name]));
  const mine = (rows: ClientRow[]) =>
    onlyMine ? rows.filter((c) => !c.manager_id || Number(c.manager_id) === me) : rows;
  const who = (c: ClientRow) => {
    const busy = answering?.answering[c.id];
    const parts: string[] = [];
    if (busy && busy.managerId !== me) parts.push(`✍️ ${busy.name} отвечает…`);
    if (c.manager_id)
      parts.push(
        Number(c.manager_id) === me
          ? "👤 ваш клиент"
          : `👤 ${names.get(Number(c.manager_id)) ?? "другой менеджер"}`,
      );
    else parts.push("👤 без ответственного");
    return parts.join(" · ");
  };

  const section = (
    title: string,
    hint: string,
    rows: ClientRow[],
    tab: CardTab,
    line: (c: ClientRow) => string,
  ) =>
    rows.length > 0 && (
      <section className="space-y-2">
        <div>
          <h3 className="text-[0.9375rem] font-medium text-ivory">
            {title} <span className="text-gold">{rows.length}</span>
          </h3>
          <p className="text-[0.75rem] text-ivory/50">{hint}</p>
        </div>
        {rows.map((c) => (
          <button
            key={c.id}
            onClick={() => {
              haptic.tap();
              setOpened({ id: c.id, tab });
            }}
            className={`w-full text-left p-3 rounded-2xl border bg-card transition-colors hover:border-gold/60 ${
              c.sla_overdue ? "border-rose-400/60" : "border-line"
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className="serif text-[17px] text-ivory truncate flex-1">{clientName(c)}</span>
              {c.unread > 0 && (
                <span className="shrink-0 min-w-5 h-5 px-1.5 grid place-items-center rounded-full bg-brand text-paper text-[11px] font-medium">
                  {c.unread}
                </span>
              )}
            </div>
            <div
              className={`text-[0.75rem] mt-1 ${c.sla_overdue ? "text-rose-400" : "text-ivory/60"}`}
            >
              {line(c)}
            </div>
            <div className="text-[0.75rem] mt-0.5 text-ivory/50">{who(c)}</div>
          </button>
        ))}
      </section>
    );

  return (
    <div className="space-y-6">
      <div>
        <button
          className={`${BTN} ${phrases ? "text-gold border-gold" : ""}`}
          onClick={() => {
            haptic.tap();
            setPhrases((v) => !v);
          }}
        >
          ⚡ Быстрые ответы
        </button>
        <button
          className={`${BTN} ms-1.5 ${onlyMine ? "text-gold border-gold" : ""}`}
          onClick={() => {
            haptic.tap();
            setOnlyMine((v) => !v);
          }}
        >
          {onlyMine ? "👤 Мои и свободные" : "👥 Все клиенты"}
        </button>
        {phrases && <QuickRepliesEditor />}
      </div>
      {loading && <div className="text-ivory/50 text-sm py-8">Загрузка…</div>}
      {(waiting.isError || open.isError) && (
        <div role="status" className="py-3 text-sm text-ivory/70">
          Не все данные доступны. Показаны доступные сведения; список может быть устаревшим.
        </div>
      )}
      {!waiting.isError && !open.isError && (waiting.fetchStatus === "paused" || open.fetchStatus === "paused") && (
        <div role="status" className="py-3 text-sm text-ivory/70">
          Проверка приостановлена. Доступные сведения могут быть устаревшими.
        </div>
      )}
      {!loading && !waiting.isError && !open.isError && waiting.fetchStatus !== "paused" && open.fetchStatus !== "paused" && emptyRows && (waiting.isFetching || open.isFetching) && (
        <div role="status" className="py-3 text-sm text-ivory/70">Проверяем новые данные…</div>
      )}
      {!loading && waiting.isSuccess && open.isSuccess && waiting.fetchStatus === "idle" && open.fetchStatus === "idle" && emptyRows && (
        <div className="py-10 text-center text-sm text-ivory/60">
          ✨ Никто не ждёт ответа. Новые сообщения и заявки появятся здесь сами.
        </div>
      )}
      {section(
        "Ждут ответа",
        "Сначала те, кто ждёт дольше всех.",
        mine(unread),
        "chat",
        (c) =>
          `${c.sla_overdue ? "⚠️ ждёт слишком долго · " : ""}написал(а) ${ago(c.last_message_at)}` +
          (c.leads_open ? ` · открытых заявок: ${c.leads_open}` : ""),
      )}
      {section(
        "Новые заявки",
        "Ещё никто не ответил. Ответьте клиенту, и заявка перейдёт в работу.",
        mine(fresh),
        "leads",
        (c) =>
          `${c.sla_overdue ? "⚠️ ждёт слишком долго · " : ""}заявка ${ago(c.last_lead_at)}` +
          (c.leads_new > 1 ? ` · новых: ${c.leads_new}` : ""),
      )}
      {section(
        "Заявки в работе",
        "Клиенты с открытой заявкой: отметьте итог, когда всё состоится.",
        mine(requests),
        "leads",
        (c) =>
          `заявок открыто: ${c.leads_open} · последняя ${ago(c.last_lead_at)}` +
          (c.next_task_at ? ` · ⏰ ${when(c.next_task_at)}` : ""),
      )}
      {opened && (
        <ClientCardView
          key={opened.id}
          id={opened.id}
          initialTab={opened.tab}
          onClose={() => setOpened(null)}
        />
      )}
    </div>
  );
}

/**
 * The saved phrases managers send in one tap (here, in a client's chat and
 * under every guest message in the bot): add, edit, reorder, delete.
 */
function QuickRepliesEditor() {
  const qc = useQueryClient();
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState<number | null>(null);
  const [editText, setEditText] = useState("");
  const list = useQuery({
    queryKey: ["crm-templates"],
    queryFn: () => crmTemplates({ data: { initData: initData() } }),
    staleTime: 5 * 60_000,
  });
  const save = useMutation({
    mutationFn: (templates: string[]) =>
      crmSetTemplates({ data: { initData: initData(), templates } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["crm-templates"] }),
    onError: onErr,
  });
  const items = list.data ?? [];
  const move = (i: number, d: -1 | 1) => {
    const next = [...items];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    save.mutate(next);
  };
  return (
    <div className="mt-3 p-3 rounded-2xl border border-line bg-card space-y-2">
      <p className="text-[0.75rem] text-ivory/60">
        Фразы, которые отправляются клиенту одним нажатием: в переписке здесь и под каждым
        сообщением клиента в боте («⚡ Быстрый ответ»). Первые идут первыми.
      </p>
      {list.isLoading && <div className="text-ivory/50 text-sm">Загрузка…</div>}
      {items.map((t, i) =>
        editing === i ? (
          <div key={i} className="space-y-1.5">
            <textarea
              value={editText}
              onChange={(e) => setEditText(e.target.value)}
              rows={3}
              className={FIELD}
            />
            <div className="flex gap-1.5">
              <button
                className={BTN}
                disabled={!editText.trim()}
                onClick={() => {
                  save.mutate(items.map((x, j) => (j === i ? editText.trim() : x)));
                  setEditing(null);
                }}
              >
                Сохранить
              </button>
              <button className={BTN} onClick={() => setEditing(null)}>
                Отмена
              </button>
            </div>
          </div>
        ) : (
          <div key={i} className="flex items-start gap-1">
            <span className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-gold/20 text-[0.8125rem] text-ivory/80 whitespace-pre-wrap break-words">
              <b className="text-gold">{i + 1}.</b> {t}
            </span>
            <div className="flex flex-col">
              <button
                className="w-8 h-8 grid place-items-center text-ivory/60 disabled:opacity-30"
                disabled={i === 0 || save.isPending}
                onClick={() => move(i, -1)}
                aria-label="Выше"
              >
                ↑
              </button>
              <button
                className="w-8 h-8 grid place-items-center text-ivory/60 disabled:opacity-30"
                disabled={i === items.length - 1 || save.isPending}
                onClick={() => move(i, 1)}
                aria-label="Ниже"
              >
                ↓
              </button>
            </div>
            <div className="flex flex-col">
              <button
                className="w-8 h-8 grid place-items-center text-ivory/60"
                onClick={() => {
                  setEditing(i);
                  setEditText(t);
                }}
                aria-label="Изменить фразу"
              >
                ✏️
              </button>
              <button
                className="w-8 h-8 grid place-items-center text-rose-400/80"
                disabled={save.isPending}
                onClick={() => save.mutate(items.filter((_, j) => j !== i))}
                aria-label="Удалить фразу"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        ),
      )}
      <div className="space-y-1.5 pt-1">
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Новая фраза, например: «Модель свободна, подтвердите время»"
          rows={2}
          className={FIELD}
        />
        <button
          className={BTN}
          disabled={!draft.trim() || items.length >= 50 || save.isPending}
          onClick={() => {
            save.mutate([...items, draft.trim()]);
            setDraft("");
          }}
        >
          ➕ Добавить фразу
        </button>
      </div>
    </div>
  );
}

function ClientListItem({
  c,
  onOpen,
  selecting,
  selected,
}: {
  c: ClientRow;
  onOpen: () => void;
  selecting: boolean;
  selected: boolean;
}) {
  const st = statusOf(c.status);
  const temp = TEMP[c.temperature] ?? TEMP.cold;
  return (
    <button
      onClick={() => {
        haptic.tap();
        onOpen();
      }}
      className={`w-full text-left p-3 rounded-2xl border border-line bg-card hover:border-gold/60 transition-colors ${selected ? "border-gold bg-gold/5" : ""}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            {selecting && (
              <span
                className={`shrink-0 w-4 h-4 border grid place-items-center ${selected ? "border-gold rounded-full bg-brand text-paper font-medium" : "border-gold/40"}`}
              >
                {selected && <Check className="w-3 h-3" />}
              </span>
            )}
            <span className={`shrink-0 w-2 h-2 rounded-full ${temp.cls}`} title={temp.label} />
            <span className="serif text-[17px] text-ivory truncate">{clientName(c)}</span>
            <span
              className={`shrink-0 px-2 py-0.5 rounded-full text-[0.75rem] font-medium border ${st.cls}`}
            >
              {st.label}
            </span>
          </div>
          <div className="text-[11px] text-ivory/50 mt-0.5 truncate">
            {[
              c.tg_username && `@${c.tg_username}`,
              c.phones[0],
              c.city && (getCity(c.city)?.ru ?? c.city),
            ]
              .filter(Boolean)
              .join(" · ") || "контактов нет"}
          </div>
        </div>
        {c.unread > 0 && (
          <span className="shrink-0 min-w-5 h-5 px-1.5 grid place-items-center rounded-full bg-brand text-paper font-medium text-[11px] font-medium">
            {c.unread}
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-2 text-[11px] text-ivory/60">
        <AccessBadge c={c} />
        <span className="inline-flex items-center gap-1">
          <Clock3 className="w-3 h-3" /> {ago(c.last_seen_at)}
        </span>
        <span className="inline-flex items-center gap-1">
          <Inbox className="w-3 h-3" /> {c.leads_total}
          {c.leads_open > 0 && <span className="text-gold">({c.leads_open} откр.)</span>}
        </span>
        {c.tasks_open > 0 && (
          <span
            className={`inline-flex items-center gap-1 ${c.next_task_at && new Date(c.next_task_at) < new Date() ? "text-rose-400" : "text-ivory/70"}`}
          >
            ⏰ {c.next_task_at ? when(c.next_task_at) : c.tasks_open}
          </span>
        )}
        {c.messages_total > 0 && (
          <span className="inline-flex items-center gap-1">
            <MessageCircle className="w-3 h-3" /> {c.messages_total}
          </span>
        )}
        {c.stars_total > 0 && (
          <span className="inline-flex items-center gap-1 text-amber-300">
            <Star className="w-3 h-3" /> {c.stars_total}
          </span>
        )}
        {c.member_until && new Date(c.member_until) > new Date() && (
          <span className="text-emerald-400">
            {isForever(c.member_until)
              ? "доступ навсегда"
              : `доступ до ${new Date(c.member_until).toLocaleDateString("ru-RU")}`}
          </span>
        )}
        {c.tags.slice(0, 4).map((t) => (
          <span key={t} className="px-1.5 rounded-xl border border-line text-ivory/70">
            {t}
          </span>
        ))}
        {(c.auto_tags ?? []).slice(0, 3).map((t) => (
          <span key={`a:${t}`} className="px-1.5 rounded-xl border border-gold/30 text-gold/80">
            ✦ {t}
          </span>
        ))}
      </div>
    </button>
  );
}

const ACCESS_CLS: Record<OperatorClientAccess, string> = {
  active: "text-emerald-400 border-emerald-400/40",
  banned: "text-rose-400 border-rose-400/50 bg-rose-400/10",
  bot_blocked: "text-rose-300 border-rose-300/40",
  never: "text-ivory/50 border-ivory/20",
  unconfirmed: "text-ivory/50 border-ivory/20",
  deactivated: "text-ivory/50 border-ivory/20",
  chat_not_found: "text-ivory/50 border-ivory/20",
};

function AccessBadge({ c }: { c: ClientRow }) {
  const a = ACCESS_BY_EVIDENCE[c.botReachability ?? "unknown"];
  return (
    <span
      className={`inline-flex items-center gap-1 px-1.5 rounded-full border font-medium ${ACCESS_CLS[a]}`}
      title={`Основной бот: ${OPERATOR_ACCESS_LABEL[a]}`}
    >
      {OPERATOR_ACCESS_ICON[a]} {OPERATOR_ACCESS_LABEL[a]}
    </span>
  );
}

type BulkOp =
  | { kind: "status"; status: Status }
  | { kind: "addTag"; tag: string }
  | { kind: "removeTag"; tag: string }
  | { kind: "message"; text: string };

function BulkBar({
  ids,
  ready,
  busy,
  begin,
  end,
  tags,
  onSelectAll,
  onDone,
}: {
  ids: ReadonlySet<string>;
  ready: boolean;
  busy: boolean;
  begin: () => boolean;
  end: () => void;
  tags: string[];
  onSelectAll: () => void;
  onDone: (submitted: ReadonlySet<string>) => void;
}) {
  const qc = useQueryClient();
  const [tag, setTag] = useState("");
  const [msg, setMsg] = useState("");
  const live = useRef<{ ids: ReadonlySet<string>; ready: boolean; text: string } | null>(null);
  useLayoutEffect(() => {
    live.current = { ids, ready, text: msg };
    return () => {
      live.current = null;
    };
  }, [ids, ready, msg]);

  const submit = async (op: BulkOp) => {
    if (!ready || !ids.size || !begin()) return;
    const submitted = [...ids];
    const proof = initData();
    const message = op.kind === "message";
    try {
      if (
        message &&
        !(await confirmAction(`Отправить сообщение ${submitted.length} клиентам через бота?`))
      )
        return;
      if (
        !sameBulkSnapshot(live.current, ids, message ? op.text : undefined) ||
        initData() !== proof
      ) {
        if (live.current) toast.error("Выбор или сообщение изменились. Подтвердите заново.");
        return;
      }
      const result = await crmBulk({ data: { initData: proof, ids: submitted, op } });
      const stillCurrent = sameBulkSnapshot(live.current, ids, message ? op.text : undefined);
      if (stillCurrent) {
        toast.success(
          message
            ? `Отправлено: ${result.done}${result.failed ? `, не доставлено: ${result.failed}` : ""}`
            : `Готово: ${result.done}`,
        );
        if (message) setMsg("");
        onDone(ids);
      }
      void qc.invalidateQueries({ queryKey: ["crm-list"] });
      void qc.invalidateQueries({ queryKey: ["crm-overview"] });
    } catch (error) {
      if (live.current) onErr(error);
    } finally {
      end();
    }
  };
  const none = !ready || ids.size === 0 || busy;
  return (
    <div className="p-3 rounded-2xl border border-line bg-card space-y-2 sticky top-[calc(var(--topbar-h,3.5rem)+4px)] z-10">
      <div className="flex items-center justify-between text-[12px] text-ivory/80">
        <span>
          Выбрано: <b>{ready ? ids.size : 0}</b>
        </span>
        <button
          className="text-gold text-[11px] disabled:opacity-40"
          disabled={!ready}
          onClick={onSelectAll}
        >
          Выбрать всех на экране
        </button>
      </div>
      <div className="flex gap-1.5 overflow-x-auto">
        {STATUSES.map((s) => (
          <button
            key={s.value}
            disabled={none}
            onClick={() => void submit({ kind: "status", status: s.value })}
            className={`${CHIP} border-gold/20 text-ivory/70 disabled:opacity-40`}
          >
            {s.label}
          </button>
        ))}
      </div>
      <div className="flex gap-1.5">
        <input
          value={tag}
          onChange={(e) => setTag(e.target.value)}
          list="crm-tags"
          placeholder="Тег"
          className={FIELD}
        />
        <datalist id="crm-tags">
          {tags.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
        <button
          className={BTN}
          disabled={none || !tag.trim()}
          onClick={() => void submit({ kind: "addTag", tag })}
        >
          + Тег
        </button>
        <button
          className={BTN}
          disabled={none || !tag.trim()}
          onClick={() => void submit({ kind: "removeTag", tag })}
        >
          − Тег
        </button>
      </div>
      <div className="flex gap-1.5">
        <textarea
          value={msg}
          onChange={(e) => setMsg(e.target.value)}
          rows={2}
          placeholder="Сообщение выбранным через бота"
          className={FIELD}
        />
        <button
          className={`${BTN} text-gold`}
          disabled={none || !msg.trim()}
          onClick={() => void submit({ kind: "message", text: msg })}
          aria-label="Отправить выбранным"
        >
          <Send className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}

// ======================================================================
// Export / import / audit

function download(base64: string, fileName: string, mime: string) {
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

function ExportPanel({ filter, scope }: { filter: CrmFilter; scope: string }) {
  const [format, setFormat] = useState<"xlsx" | "csv" | "vcf">("xlsx");
  // An explicit status (including all) belongs to this quick view only.
  const [selection, setSelection] = useState<{
    scope: string;
    override?: OperatorClientAccess | "";
  }>({ scope });
  if (selection.scope !== scope) setSelection({ scope });
  const access =
    (selection.scope === scope ? selection.override : undefined) ?? filter.access ?? "";
  const base = { ...filter, access: undefined, limit: undefined, offset: undefined };
  const counts = useQuery({
    queryKey: ["crm-export-access-counts", base],
    queryFn: async () => {
      const payload = await crmExportAccessCounts({ data: { initData: initData(), filter: base } });
      const byAccess = payload?.byAccess;
      const sum = OPERATOR_CLIENT_ACCESS.reduce((total, key) => {
        const count = byAccess?.[key];
        if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) {
          throw new Error("Не удалось подтвердить количество клиентов");
        }
        return total + count;
      }, 0);
      if (!Number.isSafeInteger(sum) || payload?.total !== sum) {
        throw new Error("Не удалось подтвердить количество клиентов");
      }
      return payload;
    },
    staleTime: 30_000,
    gcTime: 0,
  });
  const byAccess = counts.isError ? undefined : counts.data?.byAccess;
  const total = counts.isError ? undefined : counts.data?.total;
  // The visible list may have a different status filter than this export.
  const exportCount =
    (access ? byAccess?.[access] : total) ?? (counts.isError ? "недоступно" : "…");
  const run = useMutation({
    mutationFn: (delivery: "download" | "telegram") =>
      crmExport({
        data: {
          initData: initData(),
          filter: { ...filter, access, limit: undefined, offset: undefined },
          format,
          delivery,
        },
      }),
    onSuccess: (r) => {
      if (r.base64) download(r.base64, r.fileName, r.mime);
      toast.success(
        r.base64
          ? `Файл готов: ${r.count} клиентов`
          : `Файл отправлен вам в чат с ботом (${r.count})`,
      );
    },
    onError: onErr,
  });
  return (
    <div className="p-3 rounded-2xl border border-line bg-card space-y-2.5">
      <div className="text-[12px] text-ivory/70">
        По текущему поиску и фильтрам найдено клиентов
        {access ? ` со статусом «${OPERATOR_ACCESS_LABEL[access]}»` : ""}:{" "}
        <b className="text-ivory" aria-live="polite">
          {exportCount}
        </b>
        . Все поля карточки, статус доступа, заявки, оплаты и заметки. Каждая выгрузка записывается
        в журнал.
      </div>
      <div className="flex flex-wrap gap-1.5">
        {(["", ...OPERATOR_CLIENT_ACCESS] as const).map((a) => (
          <button
            key={a || "all"}
            onClick={() => setSelection({ scope, override: a })}
            className={`${CHIP} ${access === a ? "border-gold text-gold bg-gold/5" : "border-gold/20 text-ivory/60"}`}
          >
            {a ? `${OPERATOR_ACCESS_ICON[a]} ${OPERATOR_ACCESS_LABEL[a]}` : "Все статусы"}
            {byAccess && <span className="ml-1 text-ivory/50">{a ? byAccess[a] : total}</span>}
          </button>
        ))}
      </div>
      <div className="flex gap-1.5">
        {(["xlsx", "csv", "vcf"] as const).map((f) => (
          <button
            key={f}
            onClick={() => setFormat(f)}
            className={`${CHIP} flex-1 ${format === f ? "border-gold text-gold bg-gold/5" : "border-gold/20 text-ivory/60"}`}
          >
            {f === "xlsx" ? "Excel (.xlsx)" : f === "csv" ? "CSV" : "Контакты (vCard)"}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        <button className={BTN} disabled={run.isPending} onClick={() => run.mutate("telegram")}>
          <Send className="w-3.5 h-3.5" /> В чат с ботом
        </button>
        <button className={BTN} disabled={run.isPending} onClick={() => run.mutate("download")}>
          <Download className="w-3.5 h-3.5" /> Скачать
        </button>
      </div>
      <div className="text-[11px] text-ivory/60">
        В приложении Telegram надёжнее «В чат с ботом»: файл придёт документом. «Скачать» работает
        на компьютере и в браузере.
      </div>
    </div>
  );
}

function ImportPanel() {
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; base64: string } | null>(null);
  const [result, setResult] = useState<Awaited<ReturnType<typeof crmImport>> | null>(null);

  const run = useMutation({
    mutationFn: (dryRun: boolean) =>
      crmImport({
        data: { initData: initData(), fileName: file!.name, base64: file!.base64, dryRun },
      }),
    onSuccess: (r) => {
      setResult(r);
      if (!r.dryRun) {
        toast.success(`Готово: добавлено ${r.created}, обновлено ${r.updated}`);
        qc.invalidateQueries({ queryKey: ["crm-list"] });
        qc.invalidateQueries({ queryKey: ["crm-overview"] });
      }
    },
    onError: onErr,
  });

  const pick = async (f: File | undefined) => {
    setResult(null);
    if (!f) return;
    if (f.size > 5 * 1024 * 1024) return toast.error("Файл больше 5 МБ");
    const buf = new Uint8Array(await f.arrayBuffer());
    let bin = "";
    for (let i = 0; i < buf.length; i += 0x8000)
      bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    setFile({ name: f.name, base64: btoa(bin) });
  };

  return (
    <div className="p-3 rounded-2xl border border-line bg-card space-y-2.5">
      <div className="text-[12px] text-ivory/70">
        Загрузите Excel (.xlsx) или CSV. Проще всего взять шапку из экспорта. Клиент находится по
        Telegram ID, ID карточки, @username, телефону или e-mail; заполненные ячейки обновляют
        карточку, пустые ничего не стирают. Сначала проверка, потом загрузка.
      </div>
      <input
        ref={fileRef}
        type="file"
        accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        className="hidden"
        onChange={(e) => void pick(e.target.files?.[0])}
      />
      <button className={`${BTN} w-full`} onClick={() => fileRef.current?.click()}>
        <Upload className="w-3.5 h-3.5" /> {file ? file.name : "Выбрать файл"}
      </button>
      {file && (
        <div className="grid grid-cols-2 gap-1.5">
          <button className={BTN} disabled={run.isPending} onClick={() => run.mutate(true)}>
            Проверить
          </button>
          <button
            className={`${BTN} text-gold`}
            disabled={run.isPending || !result?.dryRun}
            onClick={() => run.mutate(false)}
          >
            Загрузить
          </button>
        </div>
      )}
      {result && (
        <div className="text-[12px] text-ivory/80 space-y-1">
          <div>
            {result.dryRun ? "Будет" : "Сделано"}: новых <b>{result.created}</b>, обновится{" "}
            <b>{result.updated}</b>, ошибок <b>{result.errors.length}</b>
          </div>
          {result.errors.slice(0, 15).map((e, i) => (
            <div key={i} className="text-rose-300/90 text-[11px]">
              Строка {e.line}: {e.error}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const AUDIT_LABEL: Record<string, string> = {
  export: "Скачал выгрузку",
  export_telegram: "Выгрузка в Telegram",
  export_leads: "Скачал выгрузку заявок",
  import: "Импорт",
  erase: "Удалил клиента",
  client_self_erase: "Клиент удалил свои данные",
  retention: "Срок хранения",
  crm_settings: "Настройки CRM",
  broadcast: "Рассылка",
  merge: "Объединил клиентов",
};

function AuditPanel({ retentionDays }: { retentionDays: number }) {
  const qc = useQueryClient();
  const [days, setDays] = useState(String(retentionDays || ""));
  // The overview may arrive after the panel opened: show the saved value
  // instead of an empty field that would reset the period to "forever".
  const [synced, setSynced] = useState(retentionDays);
  if (synced !== retentionDays) {
    setSynced(retentionDays);
    setDays(String(retentionDays || ""));
  }
  const log = useQuery({
    queryKey: ["crm-audit"],
    queryFn: () => crmAudit({ data: { initData: initData() } }),
  });
  const save = useMutation({
    mutationFn: () =>
      crmSetRetention({
        data: { initData: initData(), days: Math.max(0, Math.floor(Number(days) || 0)) },
      }),
    onSuccess: () => {
      toast.success("Сохранено");
      qc.invalidateQueries({ queryKey: ["crm-overview"] });
      qc.invalidateQueries({ queryKey: ["crm-audit"] });
    },
    onError: onErr,
  });
  return (
    <div className="p-3 rounded-2xl border border-line bg-card space-y-3">
      <CrmSettingsBlock />
      <div className="space-y-1.5 pt-3 border-t border-gold/10">
        <div className="text-[12px] text-ivory/80">Срок хранения неактивных клиентов</div>
        <div className="text-[11px] text-ivory/50">
          Клиента без активности дольше этого срока, без открытых заявок и без действующего доступа
          удалим полностью. Пусто или 0 — хранить без срока. Закрытые заявки отдельно удаляются
          через срок из настройки сервера LEAD_RETENTION_DAYS, а строка о заявке остаётся в истории
          клиента.
        </div>
        <div className="flex gap-1.5">
          <input
            value={days}
            onChange={(e) => setDays(e.target.value.replace(/\D/g, ""))}
            placeholder="0 — без срока"
            inputMode="numeric"
            className={FIELD}
          />
          <button className={BTN} disabled={save.isPending} onClick={() => save.mutate()}>
            <Check className="w-3.5 h-3.5" /> Дней
          </button>
        </div>
      </div>
      <div>
        <div className="text-[12px] text-ivory/80 mb-1.5">Журнал доступа к базе</div>
        {log.data?.length ? (
          <div className="space-y-1 max-h-64 overflow-y-auto">
            {log.data.map((a) => (
              <div key={a.id} className="text-[11px] text-ivory/65">
                <span className="text-ivory/60">{when(a.created_at)}</span> · {a.actor} ·{" "}
                <span className="text-ivory/85">{AUDIT_LABEL[a.action] ?? a.action}</span>
                {a.details ? ` · ${a.details}` : ""}
              </div>
            ))}
          </div>
        ) : (
          <div className="text-[11px] text-ivory/60">Записей пока нет.</div>
        )}
      </div>
    </div>
  );
}

// ======================================================================
// Client card

type CardTab = "overview" | "chat" | "pick" | "leads" | "history" | "notes";

function ClientCardView({
  id,
  onClose,
  initialTab = "overview",
}: {
  id: string;
  onClose: () => void;
  initialTab?: CardTab;
}) {
  const qc = useQueryClient();
  const [tab, setTab] = useState<CardTab>(initialTab);
  const card = useQuery({
    queryKey: ["crm-card", id],
    queryFn: () => crmCard({ data: { initData: initData(), id } }),
    refetchInterval: tab === "chat" ? 10_000 : false,
  });
  // Telegram's back button closes the card first, not the whole admin.
  useBackButton(onClose);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["crm-card", id] });
    qc.invalidateQueries({ queryKey: ["crm-list"] });
    qc.invalidateQueries({ queryKey: ["crm-overview"] });
  };

  // Lock page scroll behind the sheet.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const c = card.data?.client;
  const unread = c?.unread ?? 0;
  useEffect(() => {
    if (tab === "chat" && unread > 0)
      void crmMarkRead({ data: { initData: initData(), id } }).then(refresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, unread, id]);

  const tabs: { key: CardTab; label: string; icon: typeof User; badge?: number }[] = [
    { key: "overview", label: "Обзор", icon: User },
    { key: "chat", label: "Чат", icon: MessageCircle, badge: unread },
    { key: "pick", label: "Подбор", icon: Sparkles },
    { key: "leads", label: "Заявки", icon: Inbox, badge: c?.leads_open },
    { key: "history", label: "История", icon: History },
    { key: "notes", label: "Заметки", icon: StickyNote, badge: c?.notes_count },
  ];

  return (
    <div className="fixed inset-0 z-50 bg-paper overflow-y-auto" role="dialog" aria-modal="true">
      <div className="container-luxe max-w-2xl mx-auto pb-16">
        <div className="sticky top-0 z-10 pt-4 pb-3 mb-1 bg-paper flex items-start gap-3">
          <button
            onClick={onClose}
            className="w-9 h-9 shrink-0 grid place-items-center rounded-xl border border-line-strong text-ivory/70"
            aria-label="Назад к списку клиентов"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0 flex-1">
            <div className="serif text-2xl text-ivory truncate">{c ? clientName(c) : "…"}</div>
            {c && (
              <div className="text-[11px] text-ivory/50 mt-0.5">
                {c.tg_user_id
                  ? `Telegram ID ${c.tg_user_id}`
                  : "нет чата в боте · контакт в заявке"}{" "}
                · с нами с {new Date(c.first_seen_at).toLocaleDateString("ru-RU")} · активность{" "}
                {ago(c.last_seen_at)}
              </div>
            )}
          </div>
        </div>

        {/* One segmented bar: six sections fit a phone width with whole labels. */}
        <div className="grid grid-cols-6 gap-0.5 mb-4 p-1 rounded-2xl border border-line bg-paper-2/60">
          {tabs.map((t) => (
            <button
              key={t.key}
              onClick={() => {
                haptic.tap();
                setTab(t.key);
              }}
              aria-pressed={tab === t.key}
              className={`relative flex min-w-0 flex-col items-center gap-1 rounded-xl py-2 text-[0.6875rem] font-medium leading-none tracking-[-0.01em] transition-colors ${
                tab === t.key ? "bg-gold/12 text-gold" : "text-ivory/60"
              }`}
            >
              <t.icon className="w-4 h-4" strokeWidth={1.5} />
              <span className="max-w-full truncate">{t.label}</span>
              {!!t.badge && (
                <span className="absolute top-0.5 right-0.5 min-w-4 h-4 px-1 grid place-items-center rounded-full bg-brand text-paper font-medium text-[9px]">
                  {t.badge}
                </span>
              )}
            </button>
          ))}
        </div>

        {card.isLoading && <div className="text-ivory/50 text-sm py-8">Загрузка…</div>}
        {card.data === null && (
          <div className="text-ivory/60 text-sm py-8">Клиент не найден (удалён?).</div>
        )}
        {card.data && tab === "overview" && (
          <Overview card={card.data} onChanged={refresh} onErased={onClose} />
        )}
        {card.data && tab === "chat" && <Chat card={card.data} onChanged={refresh} />}
        {card.data && tab === "chat" && <VaultThread clientId={id} />}
        {card.data && tab === "pick" && <Pick card={card.data} onChanged={refresh} />}
        {card.data && tab === "leads" && <Leads card={card.data} onChanged={refresh} />}
        {card.data && tab === "history" && <Timeline card={card.data} />}
        {card.data && tab === "notes" && <Notes card={card.data} onChanged={refresh} />}
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3 py-1.5 border-b border-gold/10 text-[12.5px]">
      <span className="text-ivory/50 shrink-0">{label}</span>
      <span className="text-ivory text-right break-words min-w-0">{children}</span>
    </div>
  );
}

const cardBotLabel: Record<NonNullable<ClientCard["botReachability"]>, string> = {
  active: "По последней проверке бот мог писать",
  blocked: "Telegram подтвердил блокировку этого бота",
  chat_not_found: "Telegram не нашёл чат с этим ботом",
  deactivated: "Telegram сообщил, что аккаунт деактивирован",
  agency_banned: "Доступ закрыт агентством",
  no_link: "Telegram не привязан к карточке",
  unknown: "Доступность не подтверждена",
};

function Overview({
  card,
  onChanged,
  onErased,
}: {
  card: ClientCard;
  onChanged: () => void;
  onErased: () => void;
}) {
  const c = card.client;
  const [edit, setEdit] = useState(false);
  const fromClient = () => ({
    display_name: c.display_name,
    tg_username: c.tg_username ?? "",
    phones: c.phones.join(", "),
    emails: c.emails.join(", "),
    city: c.city,
    tags: c.tags.join(", "),
    manager: c.manager,
    source: c.source,
    preferred_contact: c.preferred_contact,
    about: c.about,
  });
  const [form, setForm] = useState(fromClient);
  const list = (v: string) =>
    v
      .split(/[,;\n]/)
      .map((x) => x.trim())
      .filter(Boolean);

  const update = useMutation({
    mutationFn: (patch: Record<string, unknown>) =>
      crmUpdate({ data: { initData: initData(), id: c.id, patch: patch as never } }),
    onSuccess: () => {
      haptic.success();
      setEdit(false);
      onChanged();
    },
    onError: onErr,
  });
  const erase = useMutation({
    mutationFn: () => crmErase({ data: { initData: initData(), id: c.id } }),
    onSuccess: (r) => {
      toast.success(`Клиент удалён, заявок удалено: ${r.leads}`);
      onChanged();
      onErased();
    },
    onError: onErr,
  });
  const allow = useMutation({
    mutationFn: () => crmAllowDirect({ data: { initData: initData(), id: c.id } }),
    onSuccess: (r) => {
      if (r.ok) toast.success("Клиенту отправлена ссылка на ваш личный чат");
      else toast.error(r.reason ?? "Не удалось");
      onChanged();
    },
    onError: onErr,
  });

  const ban = useMutation({
    mutationFn: (banned: boolean) =>
      crmBan({ data: { initData: initData(), id: c.id, banned, reason: "" } }),
    onSuccess: (_r, banned) => {
      haptic.success();
      toast.success(banned ? "Клиент заблокирован полностью" : "Блокировка снята");
      onChanged();
    },
    onError: onErr,
  });
  const banned = c.status === "blocked";

  const memberActive = c.member_until && new Date(c.member_until) > new Date();

  return (
    <div className="space-y-4">
      {banned && (
        <div className="rounded-xl border border-rose-400/40 bg-rose-500/10 p-3 text-[0.8125rem] text-rose-200">
          ⛔ <b>Клиент заблокирован полностью.</b> Бот ему не отвечает, мини-приложение показывает
          «Доступ закрыт», заявки и оплаты от него не принимаются.
        </div>
      )}
      <DealBox clientId={c.id} />
      <div>
        <div className="text-[0.75rem] font-medium text-ivory/50 mb-1.5">Статус</div>
        <div className="flex flex-wrap gap-1.5">
          {STATUSES.map((s) => (
            <button
              key={s.value}
              disabled={update.isPending}
              onClick={() => update.mutate({ status: s.value })}
              className={`${CHIP} ${c.status === s.value ? `${s.cls} bg-gold/5` : "border-gold/20 text-ivory/55"}`}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      <Tasks card={card} onChanged={onChanged} />

      <Keeper card={card} onChanged={onChanged} />

      <div className="grid grid-cols-4 gap-2">
        {[
          { label: "Заявок", value: c.leads_total },
          { label: "Открыто", value: c.leads_open },
          { label: "Сообщений", value: c.messages_total },
          { label: "Звёзд", value: c.stars_total },
        ].map((x) => (
          <div key={x.label} className="rounded-2xl border border-line bg-card p-2 text-center">
            <div className="serif text-lg text-ivory">{x.value}</div>
            <div className="text-[0.75rem] font-medium text-ivory/50">{x.label}</div>
          </div>
        ))}
      </div>

      {!edit ? (
        <div className="rounded-2xl border border-line bg-card p-3">
          <Row label="Как обращаться">{c.display_name || "—"}</Row>
          <Row label="Telegram">
            {c.tg_username ? (
              <a
                href={`https://t.me/${c.tg_username}`}
                target="_blank"
                rel="noreferrer"
                className="text-sky-400"
              >
                @{c.tg_username}
              </a>
            ) : (
              "—"
            )}
            {c.is_premium ? " · Premium" : ""}
          </Row>
          <Row label="Имя в Telegram">
            {[c.first_name, c.last_name].filter(Boolean).join(" ") || "—"}
          </Row>
          <Row label="Телефоны">{c.phones.join(", ") || "—"}</Row>
          <Row label="E-mail">{c.emails.join(", ") || "—"}</Row>
          <Row label="Город">{c.city ? (getCity(c.city)?.ru ?? c.city) : "—"}</Row>
          <Row label="Язык">{c.locale || c.language_code || "—"}</Row>
          <Row label="Способ связи">{c.preferred_contact || "—"}</Row>
          <Row label="Пожелания клиента">{c.about || "—"}</Row>
          <Row label="Теги">{c.tags.join(", ") || "—"}</Row>
          {(c.auto_tags ?? []).length > 0 && (
            <Row label="Умные теги">{c.auto_tags.map((t) => `✦ ${t}`).join(", ")}</Row>
          )}
          <Row label="Менеджер">{c.manager || "—"}</Row>
          <Row label="Источник">
            {c.source || "—"}
            {c.start_param ? ` · метка ${c.start_param}` : ""}
          </Row>
          <Row label="Закрытый каталог">
            {c.member_until
              ? isForever(c.member_until)
                ? "активен навсегда"
                : `${memberActive ? "активен" : "истёк"} до ${new Date(c.member_until).toLocaleDateString("ru-RU")}`
              : "нет"}
          </Row>
          <Row label="Бот">{cardBotLabel[card.botReachability ?? "unknown"]}</Row>
          <Row label="Открытий приложения">{c.app_opens}</Row>
          <Row label="Сохранённых анкет">{c.favorites.length}</Row>
          <Row label="Уведомления">
            {c.notify_status ? "о заявках: да" : "о заявках: нет"} ·{" "}
            {c.notify_news ? "новости: да" : "новости: нет"}
          </Row>
          <Row label="Согласие на обработку">
            {c.consent_at ? `${when(c.consent_at)} (${c.consent_source ?? "—"})` : "не получено"}
          </Row>
          <Row label="Личный диалог">
            {c.direct_allowed_at
              ? `разрешён ${when(c.direct_allowed_at)} · ${c.direct_allowed_by ?? ""}`
              : "нет, только через бота"}
          </Row>
        </div>
      ) : (
        <div className="rounded-2xl border border-line bg-card p-3 space-y-2">
          {(
            [
              ["display_name", "Как обращаться"],
              ["tg_username", "@username"],
              ["phones", "Телефоны (через запятую)"],
              ["emails", "E-mail (через запятую)"],
              ["city", "Город"],
              ["tags", "Теги (через запятую)"],
              ["manager", "Менеджер"],
              ["source", "Источник"],
              ["preferred_contact", "Способ связи"],
            ] as const
          ).map(([k, label]) => (
            <label key={k} className="block">
              <span className="text-[0.75rem] font-medium text-ivory/50">{label}</span>
              <input
                value={form[k]}
                onChange={(e) => setForm({ ...form, [k]: e.target.value })}
                className={FIELD}
              />
            </label>
          ))}
          <label className="block">
            <span className="text-[0.75rem] font-medium text-ivory/50">Пожелания клиента</span>
            <textarea
              value={form.about}
              onChange={(e) => setForm({ ...form, about: e.target.value })}
              rows={3}
              className={FIELD}
            />
          </label>
        </div>
      )}

      <div className="grid grid-cols-2 gap-1.5">
        {!edit ? (
          <button
            className={BTN}
            onClick={() => {
              // Start from the card as it is now (it refreshes while open).
              setForm(fromClient());
              setEdit(true);
            }}
          >
            Изменить данные
          </button>
        ) : (
          <>
            <button
              className={`${BTN} text-gold`}
              disabled={update.isPending}
              onClick={() =>
                update.mutate({
                  ...form,
                  tg_username: form.tg_username || null,
                  phones: list(form.phones),
                  emails: list(form.emails),
                  tags: list(form.tags),
                })
              }
            >
              Сохранить
            </button>
            <button className={BTN} onClick={() => setEdit(false)}>
              Отмена
            </button>
          </>
        )}
        {!edit && c.tg_user_id && !c.direct_allowed_at && (
          <button
            className={BTN}
            disabled={allow.isPending}
            onClick={() => {
              void confirmAction("Отправить клиенту ссылку на ваш личный Telegram?").then(
                (ok) => ok && allow.mutate(),
              );
            }}
          >
            Разрешить личный диалог
          </button>
        )}
      </div>

      {card.duplicates.length > 0 && <Duplicates card={card} onChanged={onChanged} />}

      <CardVersions clientId={c.id} onChanged={onChanged} />

      <div className="pt-2 border-t border-gold/10 space-y-2">
        <button
          className={`${BTN} w-full ${banned ? "text-emerald-400" : "text-rose-400"}`}
          disabled={ban.isPending}
          onClick={() => {
            void confirmAction(
              banned
                ? "Снять блокировку? Клиент снова сможет пользоваться ботом, приложением и оставлять заявки."
                : "Заблокировать клиента полностью? Бот перестанет ему отвечать, приложение и заявки закроются. Снять блокировку можно здесь же в любой момент.",
            ).then((ok) => ok && ban.mutate(!banned));
          }}
        >
          {banned ? "✓ Разблокировать" : "⛔ Заблокировать полностью"}
        </button>
        <button
          className={`${BTN} w-full text-rose-400/90`}
          disabled={erase.isPending}
          onClick={() => {
            void confirmAction(
              "Удалить клиента полностью: карточку, переписку, историю и все его заявки? Это нельзя отменить. Используйте по запросу клиента.",
            ).then((ok) => ok && erase.mutate());
          }}
        >
          <Trash2 className="w-3.5 h-3.5" /> Удалить все данные клиента
        </button>
      </div>
    </div>
  );
}

function localInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function Tasks({ card, onChanged }: { card: ClientCard; onChanged: () => void }) {
  const [text, setText] = useState("");
  const [due, setDue] = useState(() => localInput(new Date(Date.now() + 24 * 3600_000)));
  const add = useMutation({
    mutationFn: () =>
      crmAddTask({
        data: {
          initData: initData(),
          id: card.client.id,
          text,
          dueAt: new Date(due).toISOString(),
        },
      }),
    onSuccess: () => {
      setText("");
      haptic.success();
      onChanged();
    },
    onError: onErr,
  });
  const done = useMutation({
    mutationFn: (v: { taskId: string; done: boolean }) =>
      crmTaskDone({ data: { initData: initData(), ...v } }),
    onSuccess: onChanged,
    onError: onErr,
  });
  const del = useMutation({
    mutationFn: (taskId: string) => crmDeleteTask({ data: { initData: initData(), taskId } }),
    onSuccess: onChanged,
    onError: onErr,
  });
  const quick = (hours: number) => setDue(localInput(new Date(Date.now() + hours * 3600_000)));
  return (
    <div className="rounded-2xl border border-line bg-card p-3 space-y-2">
      <div className="text-[0.75rem] font-medium text-ivory/50">Задачи и напоминания</div>
      {card.tasks.map((t) => {
        const overdue = !t.done_at && new Date(t.due_at) < new Date();
        return (
          <div key={t.id} className="flex items-start gap-2 text-[12.5px]">
            <button
              onClick={() => done.mutate({ taskId: t.id, done: !t.done_at })}
              className={`mt-0.5 shrink-0 w-4 h-4 border grid place-items-center ${t.done_at ? "border-gold rounded-full bg-brand text-paper font-medium" : "border-gold/40"}`}
              aria-label={t.done_at ? "Вернуть задачу" : "Выполнено"}
            >
              {t.done_at && <Check className="w-3 h-3" />}
            </button>
            <div
              className={`flex-1 min-w-0 ${t.done_at ? "line-through text-ivory/60" : "text-ivory"}`}
            >
              <div className="break-words">{t.text}</div>
              <div className={`text-[10.5px] ${overdue ? "text-rose-400" : "text-ivory/60"}`}>
                {when(t.due_at)} · {t.author}
              </div>
            </div>
            <button
              onClick={() => {
                void confirmAction("Удалить задачу?").then((ok) => ok && del.mutate(t.id));
              }}
              className="text-ivory/60 p-0.5"
              aria-label="Удалить задачу"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Например: перезвонить и предложить выезд"
        className={FIELD}
      />
      <div className="flex gap-1.5 flex-wrap">
        {[
          [2, "Через 2 ч"],
          [24, "Завтра"],
          [72, "3 дня"],
          [168, "Неделя"],
        ].map(([h, l]) => (
          <button
            key={h}
            onClick={() => quick(h as number)}
            className={`${CHIP} border-gold/20 text-ivory/60`}
          >
            {l}
          </button>
        ))}
      </div>
      {/* The date field shrinks so «Добавить» stays inside the card on a phone. */}
      <div className="flex gap-1.5">
        <input
          type="datetime-local"
          value={due}
          onChange={(e) => setDue(e.target.value)}
          className={`${FIELD} min-w-0 flex-1`}
        />
        <button
          className={`${BTN} shrink-0 text-gold`}
          disabled={!text.trim() || add.isPending}
          onClick={() => add.mutate()}
        >
          Добавить
        </button>
      </div>
      <div className="text-[10.5px] text-ivory/60">
        В назначенное время бот напомнит вам в Telegram.
      </div>
    </div>
  );
}

function Duplicates({ card, onChanged }: { card: ClientCard; onChanged: () => void }) {
  const merge = useMutation({
    mutationFn: (sourceId: string) =>
      crmMerge({ data: { initData: initData(), targetId: card.client.id, sourceId } }),
    onSuccess: () => {
      toast.success("Карточки объединены");
      onChanged();
    },
    onError: onErr,
  });
  return (
    <div className="rounded-2xl border border-line bg-card p-3 space-y-2">
      <div className="text-[0.75rem] font-medium text-amber-300/80">Похоже на дубли</div>
      {card.duplicates.map((d) => (
        <div key={d.id} className="flex items-center justify-between gap-2 text-[12.5px]">
          <div className="min-w-0">
            <div className="text-ivory truncate">{d.display_name || "Без имени"}</div>
            <div className="text-[10.5px] text-ivory/60">
              {d.reason} · активность {ago(d.last_seen_at)}
            </div>
          </div>
          <button
            className={BTN}
            disabled={merge.isPending}
            onClick={() => {
              void confirmAction("Перенести всё из той карточки в эту и удалить ту?").then(
                (ok) => ok && merge.mutate(d.id),
              );
            }}
          >
            Объединить
          </button>
        </div>
      ))}
    </div>
  );
}

function Templates({ clientId, onPick }: { clientId: string; onPick: (t: string) => void }) {
  const qc = useQueryClient();
  // The client's details fill {имя}, {анкета}, {цена}…: the manager sees and
  // sends the finished sentence, not a form to complete by hand.
  const ctx = useQuery({
    queryKey: ["crm-reply-context", clientId],
    queryFn: () => crmReplyContext({ data: { initData: initData(), id: clientId } }),
    staleTime: 60_000,
  });
  const [edit, setEdit] = useState(false);
  const [draft, setDraft] = useState("");
  const list = useQuery({
    queryKey: ["crm-templates"],
    queryFn: () => crmTemplates({ data: { initData: initData() } }),
    staleTime: 5 * 60_000,
  });
  const save = useMutation({
    mutationFn: (templates: string[]) =>
      crmSetTemplates({ data: { initData: initData(), templates } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["crm-templates"] }),
    onError: onErr,
  });
  const items = list.data ?? [];
  return (
    <div className="space-y-1.5">
      {/* Whole sentences, wrapped: a cut-off template can't be checked before sending. */}
      <div className="flex flex-col gap-1.5 pb-1">
        {items.map((t, i) => (
          <span key={i} className="flex items-start gap-1">
            <button
              onClick={() => onPick(fillTemplate(t, ctx.data ?? {}))}
              className="flex-1 min-w-0 text-left px-3.5 py-2 rounded-xl border border-gold/20 text-[0.8125rem] text-ivory/80 whitespace-pre-wrap break-words transition-colors hover:border-gold-line"
            >
              {edit ? t : fillTemplate(t, ctx.data ?? {})}
            </button>
            {edit && (
              <button
                onClick={() => save.mutate(items.filter((_, j) => j !== i))}
                className="w-9 h-9 grid place-items-center text-rose-400/80"
                aria-label="Удалить шаблон"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </span>
        ))}
        <button
          onClick={() => setEdit((v) => !v)}
          className={`${CHIP} self-start border-gold/20 text-gold`}
        >
          {edit ? "Готово" : "Шаблоны…"}
        </button>
      </div>
      {edit && (
        <p className="text-[11px] leading-relaxed text-ivory/55">
          Подставляются сами: {REPLY_PLACEHOLDERS.join(" ")}. Часть в [квадратных скобках]
          пропадает, если данных нет: «Здравствуйте[, {"{имя}"}]!»
        </p>
      )}
      {edit && (
        <div className="flex gap-1.5">
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Новый шаблон ответа"
            className={`${FIELD} min-w-0 flex-1`}
          />
          <button
            className={BTN}
            disabled={!draft.trim()}
            onClick={() => {
              save.mutate([...items, draft.trim()]);
              setDraft("");
            }}
          >
            Добавить
          </button>
        </div>
      )}
    </div>
  );
}

/** "бот" stays as is; a manager's bare Telegram name ("МО") gets a role. */
function senderLabel(author: string | null | undefined): string {
  if (!author || author === "менеджер") return "менеджер";
  if (author === "бот" || author === "система") return author;
  return `менеджер ${author}`;
}

/** The guest's language for the translate toggle, from the stored locale. */
function guestLang(locale: string | null, languageCode: string | null): "ru" | "en" | "ar" {
  const v = (locale || languageCode || "ru").toLowerCase();
  if (v.startsWith("ar")) return "ar";
  if (v.startsWith("en")) return "en";
  return "ru";
}

function Chat({ card, onChanged }: { card: ClientCard; onChanged: () => void }) {
  const [text, setText] = useState("");
  const answering = useAnswering();
  const me = answering.data?.me;
  const busy = answering.data?.answering[card.client.id];
  const otherBusy = busy && busy.managerId !== me ? busy.name : null;
  const lastPing = useRef(0);
  // Tell the team "I'm answering" while typing, at most every 30 s.
  const ping = () => {
    if (Date.now() - lastPing.current < 30_000) return;
    lastPing.current = Date.now();
    void crmAnswering({ data: { initData: initData(), id: card.client.id } }).catch(() => {});
  };
  const qc = useQueryClient();
  // The open request's result right from the conversation, without the «Заявки» tab.
  const openLead = card.leads.find((l) => l.status !== "closed");
  const outcome = useMutation({
    mutationFn: (status: "in_progress" | "closed" | "lost") =>
      adminSetLeadStatus({ data: { initData: initData(), id: openLead!.id, status } }),
    onSuccess: (_r, status) => {
      haptic.success();
      toast.success(
        status === "closed"
          ? "Отмечено: состоялась"
          : status === "lost"
            ? "Отмечено: не договорились"
            : "Заявка в работе",
      );
      onChanged();
      qc.invalidateQueries({ queryKey: ["admin-leads"] });
      qc.invalidateQueries({ queryKey: ["admin-stats"] });
    },
    onError: onErr,
  });
  const take = useMutation({
    mutationFn: () =>
      crmAssign({ data: { initData: initData(), ids: [card.client.id], managerId: me ?? null } }),
    onSuccess: () => {
      haptic.success();
      toast.success("Клиент закреплён за вами");
      onChanged();
    },
    onError: onErr,
  });
  const endRef = useRef<HTMLDivElement>(null);
  // AI help (empty/off when no AI provider is set — the server just returns nothing).
  const lang = guestLang(card.client.locale, card.client.language_code);
  const [translateOut, setTranslateOut] = useState(false);
  const [suggests, setSuggests] = useState<string[]>([]);
  const [translations, setTranslations] = useState<Record<string, string>>({});
  const suggest = useMutation({
    mutationFn: () => crmSuggestReplies({ data: { initData: initData(), id: card.client.id } }),
    onSuccess: (r) => {
      setSuggests(r.replies);
      if (r.replies.length === 0) toast.error("ИИ не настроен или не дал ответа");
    },
    onError: onErr,
  });
  const translateIn = useMutation({
    mutationFn: (m: { id: string; text: string }) =>
      crmTranslate({ data: { initData: initData(), text: m.text, to: "ru" } }).then((r) => ({
        id: m.id,
        text: r.text,
      })),
    onSuccess: (r) => {
      if (r.text) setTranslations((prev) => ({ ...prev, [r.id]: r.text! }));
      else toast.error("ИИ не настроен или не дал перевод");
    },
    onError: onErr,
  });
  const send = useMutation({
    mutationFn: async () => {
      let out = text;
      if (translateOut && lang !== "ru") {
        const r = await crmTranslate({ data: { initData: initData(), text, to: lang } });
        if (r.text) out = r.text;
      }
      return crmSendMessage({ data: { initData: initData(), id: card.client.id, text: out } });
    },
    onSuccess: (r) => {
      if (r.ok) {
        haptic.success();
        setText("");
        setSuggests([]);
      } else toast.error(r.reason ?? "Не доставлено");
      onChanged();
    },
    onError: onErr,
  });
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [card.messages.length]);

  return (
    <div className="space-y-3">
      <div className="text-[11px] text-ivory/60">
        Переписка идёт через бота и хранится здесь целиком, даже если чат в Telegram очищен. В боте
        можно отвечать, нажав «Ответить» на сообщении клиента.
      </div>
      {otherBusy && (
        <div className="text-[0.8125rem] rounded-xl border border-amber-400/40 bg-amber-400/10 text-amber-200 px-3 py-2">
          ✍️ Сейчас этому клиенту отвечает {otherBusy}. Проверьте, чтобы не ответить дважды.
        </div>
      )}
      {openLead && (
        <div className="rounded-xl border border-line bg-card p-2.5 space-y-1.5">
          <div className="text-[0.75rem] text-ivory/60">
            Заявка {openLead.status === "new" ? "новая" : "в работе"}
            {openLead.profile_name && (
              <>
                {" · "}
                <ProfileName id={openLead.profile_id} name={openLead.profile_name} />
              </>
            )}
            {openLead.date ? ` · ${openLead.date}` : ""}. Итог:
          </div>
          <div className="flex gap-1.5">
            {openLead.status === "new" && (
              <button
                className={`${BTN} flex-1`}
                disabled={outcome.isPending}
                onClick={() => outcome.mutate("in_progress")}
              >
                🟡 В работу
              </button>
            )}
            <button
              className={`${BTN} flex-1`}
              disabled={outcome.isPending}
              onClick={() => outcome.mutate("closed")}
            >
              ✅ Состоялась
            </button>
            <button
              className={`${BTN} flex-1`}
              disabled={outcome.isPending}
              onClick={() => outcome.mutate("lost")}
            >
              ✖ Не договорились
            </button>
          </div>
        </div>
      )}
      {me !== undefined && Number(card.client.manager_id) !== me && (
        <button className={BTN} disabled={take.isPending} onClick={() => take.mutate()}>
          🙋 Взять себе
        </button>
      )}
      <div className="space-y-2">
        {card.messages.length === 0 && (
          <div className="py-8 text-center text-sm text-ivory/55">Сообщений пока нет.</div>
        )}
        {card.messages.map((m) => (
          <div
            key={m.id}
            className={`flex ${m.direction === "out" ? "justify-end" : "justify-start"}`}
          >
            <div
              className={`max-w-[85%] px-3 py-2 text-[13px] whitespace-pre-wrap break-words ${
                m.direction === "out"
                  ? "bg-gold/10 rounded-xl border border-line"
                  : "rounded-2xl border border-line bg-card"
              }`}
            >
              {m.media && <div className="text-[11px] text-ivory/50 mb-0.5">[{m.media}]</div>}
              {m.text && <div className="text-ivory">{plainText(m.text)}</div>}
              {translations[m.id] && (
                <div className="text-[12px] text-ivory/70 mt-1 pt-1 border-t border-line italic">
                  🌐 {translations[m.id]}
                </div>
              )}
              {m.direction === "in" && m.text && !translations[m.id] && (
                <button
                  type="button"
                  disabled={translateIn.isPending}
                  onClick={() => translateIn.mutate({ id: m.id, text: m.text })}
                  className="text-[11px] text-gold/80 mt-1 underline underline-offset-2"
                >
                  Перевести
                </button>
              )}
              <div className="text-[10px] text-ivory/60 mt-1 text-right">
                {m.direction === "out" ? `${senderLabel(m.author)} · ` : ""}
                {when(m.created_at)}
                {!m.delivered && <span className="text-rose-400"> · не доставлено</span>}
              </div>
            </div>
          </div>
        ))}
        <div ref={endRef} />
      </div>
      {card.client.tg_user_id && (
        <Templates
          clientId={card.client.id}
          onPick={(t) => setText((v) => (v ? `${v}\n${t}` : t))}
        />
      )}
      {card.client.tg_user_id && (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={suggest.isPending}
              onClick={() => suggest.mutate()}
              className={`${BTN} text-[0.75rem]`}
            >
              💡 {suggest.isPending ? "Думаю…" : "Подсказать ответ"}
            </button>
            {lang !== "ru" && (
              <button
                type="button"
                onClick={() => setTranslateOut((v) => !v)}
                className={`${BTN} text-[0.75rem] ${translateOut ? "text-gold border-gold" : ""}`}
              >
                🌐 Отвечать на языке клиента ({lang})
              </button>
            )}
          </div>
          {suggests.map((sg, i) => (
            <button
              key={i}
              type="button"
              onClick={() => {
                haptic.tap();
                setText(sg);
              }}
              className="block w-full text-left px-3 py-2 rounded-xl border border-gold/20 text-[0.8125rem] text-ivory/80 whitespace-pre-wrap hover:border-gold-line"
            >
              {sg}
            </button>
          ))}
        </div>
      )}
      {card.client.tg_user_id ? (
        <div className="flex gap-1.5 sticky bottom-0 py-2 bg-paper">
          <textarea
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              if (e.target.value.trim()) ping();
            }}
            rows={2}
            placeholder="Ответ клиенту от имени бота…"
            className={FIELD}
          />
          <button
            className={`${BTN} text-gold`}
            disabled={!text.trim() || send.isPending}
            onClick={() => send.mutate()}
            aria-label="Отправить"
          >
            <Send className="w-4 h-4" />
          </button>
        </div>
      ) : (
        <div className="text-[12px] text-ivory/55">
          У клиента нет Telegram: свяжитесь по контактам из обзора.
        </div>
      )}
    </div>
  );
}

/**
 * One tap to write to the guest in the channel they chose (a web request
 * has no Telegram account to chat with from the card). Writing takes a new
 * request into work, like answering from the requests list.
 */
function LeadReachButtons({
  lead,
  onAnswered,
}: {
  lead: ClientCard["leads"][number];
  onAnswered: () => void;
}) {
  const { brand } = useI18n();
  const links = leadContactLinks(lead);
  if (!links.length) return null;
  const reply = firstReply(
    lead,
    plainBrandName(brand.name),
    lead.city ? getCity(lead.city)?.ru : null,
  );
  return (
    <div className="flex flex-wrap gap-1.5 pt-1">
      {links.map((link, i) => (
        <a
          key={link.href}
          href={link.href}
          target="_blank"
          rel="noreferrer"
          onClick={(e) => {
            e.preventDefault();
            haptic.tap();
            onAnswered();
            openExternal(withWhatsAppText(link.href, reply));
          }}
          className={`${i === 0 ? "btn-primary" : "btn-secondary"} btn-compact`}
        >
          {link.label === "Telegram" ? "Написать в Telegram" : link.label}
        </a>
      ))}
      <button
        type="button"
        onClick={() => {
          haptic.tap();
          void navigator.clipboard?.writeText(reply).then(
            () => toast.success("Ответ скопирован — вставьте его в чат с клиентом"),
            () => toast.error("Не удалось скопировать"),
          );
        }}
        className="btn-secondary btn-compact"
      >
        Скопировать ответ
      </button>
    </div>
  );
}

const LEAD_STATUS = [
  { value: "new", label: "Новая" },
  { value: "in_progress", label: "В работе" },
  { value: "closed", label: "Закрыта" },
] as const;

function Leads({ card, onChanged }: { card: ClientCard; onChanged: () => void }) {
  const qc = useQueryClient();
  const set = useMutation({
    mutationFn: (v: { id: string; status: (typeof LEAD_STATUS)[number]["value"] }) =>
      adminSetLeadStatus({ data: { initData: initData(), ...v } }),
    onSuccess: () => {
      onChanged();
      qc.invalidateQueries({ queryKey: ["admin-leads"] });
      qc.invalidateQueries({ queryKey: ["admin-stats"] });
    },
    onError: onErr,
  });
  if (!card.leads.length)
    return <div className="py-8 text-center text-sm text-ivory/55">Заявок нет.</div>;
  return (
    <div className="space-y-2">
      {card.leads.map((l) => (
        <div
          key={l.id}
          className={`p-3 rounded-2xl border border-line bg-card space-y-1.5 ${l.status === "closed" ? "opacity-60" : ""}`}
        >
          <div className="flex justify-between gap-2 text-[12px]">
            <span className="text-ivory">
              {l.profile_name ? (
                <>
                  Анкета: <ProfileName id={l.profile_id} name={l.profile_name} />
                </>
              ) : (
                "Без анкеты"
              )}
            </span>
            <span className="text-ivory/60">{when(l.created_at)}</span>
          </div>
          <div className="text-[12px] text-ivory/70">
            {[
              l.name,
              l.city && (getCity(l.city)?.ru ?? l.city),
              l.date &&
                (/^\d{4}-\d{2}-\d{2}$/.test(l.date) ? formatDay(l.date, "ru", true) : l.date),
              l.duration,
              l.language,
            ]
              .filter(Boolean)
              .join(" · ")}
          </div>
          <div className="text-[12px] text-ivory">
            {l.method}: <span className="select-all">{l.contact}</span>
          </div>
          {l.status !== "closed" && (
            <LeadReachButtons
              lead={l}
              onAnswered={() => {
                if (l.status === "new") set.mutate({ id: l.id, status: "in_progress" });
              }}
            />
          )}
          {l.notes && (
            <div className="text-[12px] text-ivory/65 whitespace-pre-wrap">{l.notes}</div>
          )}
          <div className="flex gap-1.5 pt-1">
            {LEAD_STATUS.map((s) => (
              <button
                key={s.value}
                onClick={() => set.mutate({ id: l.id, status: s.value })}
                className={`flex-1 py-1.5 text-[0.75rem] font-medium border ${
                  l.status === s.value
                    ? "border-gold text-gold bg-gold/5"
                    : "border-gold/20 text-ivory/50"
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

const EVENT_ICON: Record<string, string> = {
  created: "✦",
  inquiry: "📩",
  inquiry_status: "↻",
  bot_start: "▶︎",
  bot_blocked: "⛔",
  bot_unblocked: "✓",
  banned: "⛔",
  unbanned: "✓",
  app_open: "📱",
  profile_view: "👁",
  favorite: "★",
  edit: "✎",
  self_edit: "✎",
  import: "⇪",
  direct_allowed: "🔓",
  payment: "⭐",
  task: "⏰",
  task_done: "☑︎",
  merge: "⇄",
  selection: "🎁",
  selection_open: "👀",
  deal_stage: "▸",
  manager_chat: "🔒",
};

function Timeline({ card }: { card: ClientCard }) {
  const items = [
    ...card.events.map((e) => ({
      at: e.created_at,
      icon: EVENT_ICON[e.kind] ?? "•",
      text: e.summary,
      who: e.actor,
    })),
    ...card.payments.map((p) => ({
      at: p.created_at,
      icon: "⭐",
      text: `Оплата: ${p.stars} звёзд, ${p.days} дн. (${p.scope === "all" ? "все города" : p.scope})${p.status !== "paid" ? ` · ${p.status === "refunded" ? "возврат" : p.status}` : ""}`,
      who: null as string | null,
    })),
  ].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
  if (!items.length)
    return <div className="py-8 text-center text-sm text-ivory/55">Истории пока нет.</div>;
  return (
    <div className="space-y-0">
      {items.map((it, i) => (
        <div key={i} className="flex gap-3 py-2 border-b border-gold/10">
          <span className="w-5 text-center shrink-0">{it.icon}</span>
          <div className="min-w-0">
            <div className="text-[12.5px] text-ivory break-words">{plainText(it.text)}</div>
            <div className="text-[10.5px] text-ivory/60">
              {when(it.at)}
              {it.who ? ` · ${it.who}` : ""}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function Notes({ card, onChanged }: { card: ClientCard; onChanged: () => void }) {
  const [text, setText] = useState("");
  const add = useMutation({
    mutationFn: () => crmAddNote({ data: { initData: initData(), id: card.client.id, text } }),
    onSuccess: () => {
      setText("");
      onChanged();
    },
    onError: onErr,
  });
  const del = useMutation({
    mutationFn: (noteId: string) => crmDeleteNote({ data: { initData: initData(), noteId } }),
    onSuccess: onChanged,
    onError: onErr,
  });
  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={3}
          placeholder="Заметка для команды: предпочтения, договорённости, важное…"
          className={FIELD}
        />
        <button
          className={`${BTN} w-full text-gold`}
          disabled={!text.trim() || add.isPending}
          onClick={() => add.mutate()}
        >
          Добавить заметку
        </button>
      </div>
      {card.notes.length === 0 && (
        <div className="text-center text-sm text-ivory/55 py-4">Заметок нет.</div>
      )}
      {card.notes.map((n) => (
        <div key={n.id} className="p-3 rounded-2xl border border-line bg-card">
          <div className="text-[13px] text-ivory whitespace-pre-wrap break-words">{n.text}</div>
          <div className="flex justify-between items-center mt-1.5">
            <span className="text-[10.5px] text-ivory/60">
              {when(n.created_at)} · {n.author}
            </span>
            <button
              onClick={() => {
                void confirmAction("Удалить заметку?").then((ok) => ok && del.mutate(n.id));
              }}
              className="text-rose-400/70 p-1"
              aria-label="Удалить заметку"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

// ======================================================================
// Responsible manager, birthday and important dates

const MONTHS = [
  "января",
  "февраля",
  "марта",
  "апреля",
  "мая",
  "июня",
  "июля",
  "августа",
  "сентября",
  "октября",
  "ноября",
  "декабря",
];

function Keeper({ card, onChanged }: { card: ClientCard; onChanged: () => void }) {
  const c = card.client;
  const qc = useQueryClient();
  const extras = useQuery({
    queryKey: ["crm-extras", c.id],
    queryFn: () => crmCardExtras({ data: { initData: initData(), id: c.id } }),
  });
  const reload = () => {
    qc.invalidateQueries({ queryKey: ["crm-extras", c.id] });
    onChanged();
  };
  const assign = useMutation({
    mutationFn: (managerId: number | null) =>
      crmAssign({ data: { initData: initData(), ids: [c.id], managerId } }),
    onSuccess: () => {
      haptic.success();
      reload();
    },
    onError: onErr,
  });
  const birthday = useMutation({
    mutationFn: (v: string) =>
      crmUpdate({ data: { initData: initData(), id: c.id, patch: { birthday: v || null } } }),
    onSuccess: () => {
      haptic.success();
      reload();
    },
    onError: onErr,
  });
  const [label, setLabel] = useState("");
  const [date, setDate] = useState("");
  const addDate = useMutation({
    mutationFn: () => {
      const [, m, d] = date.split("-").map(Number);
      return crmAddDate({ data: { initData: initData(), id: c.id, label, month: m, day: d } });
    },
    onSuccess: () => {
      setLabel("");
      setDate("");
      reload();
    },
    onError: onErr,
  });
  const delDate = useMutation({
    mutationFn: (dateId: string) => crmDeleteDate({ data: { initData: initData(), dateId } }),
    onSuccess: reload,
    onError: onErr,
  });
  const admins = extras.data?.admins ?? [];
  const bday = c.birthday ? new Date(c.birthday).toISOString().slice(0, 10) : "";

  return (
    <div className="rounded-2xl border border-line bg-card p-3 space-y-3">
      <div>
        <div className="text-[0.75rem] font-medium text-ivory/50 mb-1.5">Ответственный</div>
        <div className="flex flex-wrap gap-1.5">
          {admins.map((a) => (
            <button
              key={a.id}
              disabled={assign.isPending}
              onClick={() => assign.mutate(Number(c.manager_id) === a.id ? null : a.id)}
              className={`${CHIP} ${
                Number(c.manager_id) === a.id
                  ? "border-gold text-gold bg-gold/5"
                  : "border-gold/20 text-ivory/55"
              }`}
            >
              {a.id === extras.data?.me ? `${a.name} (вы)` : a.name}
            </button>
          ))}
          {!admins.length && <span className="text-[11px] text-ivory/60">Загрузка…</span>}
        </div>
        <div className="text-[10.5px] text-ivory/60 mt-1">
          Ему приходят напоминания и тревоги «клиент ждёт ответа». Новые клиенты распределяются
          автоматически.
        </div>
      </div>

      <label className="block">
        <span className="text-[0.75rem] font-medium text-ivory/50">День рождения</span>
        <input
          type="date"
          defaultValue={bday}
          key={bday}
          onBlur={(e) => {
            if (e.target.value !== bday) birthday.mutate(e.target.value);
          }}
          className={`${FIELD} mt-1`}
        />
      </label>

      <div>
        <div className="text-[0.75rem] font-medium text-ivory/50 mb-1.5">Важные даты</div>
        {extras.data?.dates.map((d) => (
          <div
            key={d.id}
            className="flex items-center justify-between gap-2 py-1 text-[12.5px] text-ivory/85"
          >
            <span>
              <Gift className="w-3.5 h-3.5 inline -mt-0.5 mr-1.5 text-gold/80" />
              {d.day} {MONTHS[d.month - 1]} · {d.label}
            </span>
            <button
              onClick={() => delDate.mutate(d.id)}
              className="p-1 text-ivory/60 hover:text-rose-400"
              aria-label="Удалить дату"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
        <div className="space-y-1.5 mt-1">
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Годовщина, день рождения жены…"
            className={FIELD}
          />
          <div className="flex gap-1.5">
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className={FIELD}
            />
            <button
              className={`${BTN} shrink-0`}
              disabled={!label.trim() || !date || addDate.isPending}
              onClick={() => addDate.mutate()}
            >
              <Plus className="w-3.5 h-3.5" /> Добавить
            </button>
          </div>
        </div>
        <div className="text-[10.5px] text-ivory/60 mt-1">
          За день до даты ответственному придёт напоминание.
        </div>
      </div>
    </div>
  );
}

// ======================================================================
// Taste and personal selections

function Pick({ card, onChanged }: { card: ClientCard; onChanged: () => void }) {
  const c = card.client;
  const qc = useQueryClient();
  const rec = useQuery({
    queryKey: ["crm-recommend", c.id],
    queryFn: () => crmRecommend({ data: { initData: initData(), id: c.id } }),
  });
  const [chosen, setChosen] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const send = useMutation({
    mutationFn: () =>
      crmSendSelection({
        data: { initData: initData(), id: c.id, profileIds: chosen, note },
      }),
    onSuccess: (r) => {
      if (r.ok) {
        toast.success("Подборка отправлена клиенту в бот");
        haptic.success();
        setChosen([]);
        setNote("");
      } else toast.error(r.reason ?? "Не удалось отправить");
      qc.invalidateQueries({ queryKey: ["crm-recommend", c.id] });
      onChanged();
    },
    onError: onErr,
  });
  const pick = (id: string) =>
    setChosen((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : prev.length >= 10 ? prev : [...prev, id],
    );

  if (rec.isLoading) return <div className="text-ivory/50 text-sm py-8">Считаю вкус клиента…</div>;
  if (!rec.data) return null;
  const { taste, items, selections } = rec.data;
  const cityName = (slug: string) => getCity(slug)?.ru ?? slug;

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-line bg-card p-3">
        <div className="text-[0.75rem] font-medium text-ivory/50 mb-2">Вкус клиента</div>
        {taste.signals === 0 ? (
          <div className="text-[12px] text-ivory/60">
            Пока мало данных: клиент ещё не смотрел и не сохранял анкеты в приложении. Ниже — лучшие
            анкеты его города.
          </div>
        ) : (
          <div className="space-y-1 text-[12.5px] text-ivory/85">
            <div>
              <span className="text-ivory/50">Города: </span>
              {taste.cities.map((x) => cityName(x.slug)).join(", ")}
            </div>
            {taste.age && (
              <div>
                <span className="text-ivory/50">Возраст: </span>
                {taste.age.min === taste.age.max
                  ? taste.age.min
                  : `${taste.age.min}–${taste.age.max}`}{" "}
                (чаще около {taste.age.avg})
              </div>
            )}
            {taste.heightAvg && (
              <div>
                <span className="text-ivory/50">Рост: </span>около {taste.heightAvg} см
              </div>
            )}
            {taste.languages.length > 0 && (
              <div>
                <span className="text-ivory/50">Языки: </span>
                {taste.languages.join(", ")}
              </div>
            )}
            {taste.interests.length > 0 && (
              <div>
                <span className="text-ivory/50">Интересы: </span>
                {taste.interests.join(", ")}
              </div>
            )}
            <div className="text-[10.5px] text-ivory/60 pt-1">
              По {taste.signals} действиям: просмотры, сохранённые анкеты и заявки.
            </div>
          </div>
        )}
      </div>

      <div>
        <div className="flex items-baseline justify-between mb-1.5">
          <div className="text-[0.75rem] font-medium text-ivory/50">Подходят и ещё не видел</div>
          <div className="text-[10.5px] text-ivory/60">выбрано {chosen.length} из 10</div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {items.map((p) => {
            const on = chosen.includes(p.id);
            return (
              <button
                key={p.id}
                onClick={() => pick(p.id)}
                className={`relative text-left border ${on ? "border-gold" : "border-gold/20"} bg-card`}
              >
                <div className="aspect-[4/5] bg-onyx overflow-hidden">
                  {p.cover && !p.closed ? (
                    <img
                      src={photoSrc(`/uploads/${p.cover}`, 480)}
                      alt=""
                      loading="lazy"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full grid place-items-center text-2xl text-ivory/25">
                      {p.closed ? "🔒" : "✦"}
                    </div>
                  )}
                </div>
                <div className="p-1.5">
                  <div className="text-[12px] text-ivory truncate">
                    {p.name}, {p.age}
                  </div>
                  <div className="text-[10px] text-ivory/50 truncate">
                    {cityName(p.city)} · совпадение {p.score}%
                    {p.offeredBefore ? " · уже предлагали" : ""}
                  </div>
                </div>
                {on && (
                  <span className="absolute top-1.5 right-1.5 w-6 h-6 grid place-items-center rounded-full bg-brand text-paper font-medium">
                    <Check className="w-3.5 h-3.5" />
                  </span>
                )}
              </button>
            );
          })}
        </div>
        {!items.length && (
          <div className="text-[12px] text-ivory/50">Нет подходящих опубликованных анкет.</div>
        )}
      </div>

      <div className="rounded-2xl border border-line bg-card p-3 space-y-2">
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          maxLength={1000}
          placeholder="Сопроводительный текст: «Подобрала для вас на выходные…» (по желанию)"
          className={FIELD}
        />
        <button
          className={`${BTN} w-full text-gold`}
          disabled={!chosen.length || send.isPending || !c.tg_user_id}
          onClick={() => send.mutate()}
        >
          <Send className="w-3.5 h-3.5" />
          {c.tg_user_id ? `Отправить подборку в бот (${chosen.length})` : "У клиента нет Telegram"}
        </button>
        <div className="text-[10.5px] text-ivory/60">
          Клиент получит обложки и кнопки, которые открывают анкеты в приложении. Вы увидите, какие
          он открыл. Фото закрытых анкет в чат не отправляются.
        </div>
      </div>

      {selections.length > 0 && (
        <div>
          <div className="text-[0.75rem] font-medium text-ivory/50 mb-1.5">
            Отправленные подборки
          </div>
          <div className="space-y-2">
            {selections.map((sel) => {
              const opened = sel.items.filter((i) => i.opened).length;
              return (
                <div
                  key={sel.id}
                  className="rounded-2xl border border-line bg-card p-2.5 text-[12px]"
                >
                  <div className="flex justify-between gap-2 text-ivory/50 text-[10.5px]">
                    <span>
                      {when(sel.created_at)} · {sel.author}
                      {!sel.delivered && <span className="text-rose-400"> · не доставлено</span>}
                    </span>
                    <span className={opened ? "text-gold" : ""}>
                      открыто {opened} из {sel.items.length}
                    </span>
                  </div>
                  {sel.note && <div className="text-ivory/70 mt-1">{sel.note}</div>}
                  <div className="flex flex-wrap gap-1 mt-1.5">
                    {sel.items.map((i) => (
                      <span
                        key={i.id}
                        className={`px-1.5 py-0.5 border text-[11px] ${
                          i.opened ? "border-gold/60 text-gold" : "border-gold/15 text-ivory/55"
                        }`}
                      >
                        {i.opened ? "👀 " : ""}
                        {i.name}
                      </span>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

// ======================================================================
// CRM settings: answer speed, working hours, "time to get in touch"

function CrmSettingsBlock() {
  const qc = useQueryClient();
  const cur = useQuery({
    queryKey: ["crm-settings"],
    queryFn: () => crmGetSettings({ data: { initData: initData() } }),
  });
  const [form, setForm] = useState<{
    sla: string;
    hours: string;
    tz: string;
    offText: string;
    revisit: string;
  } | null>(null);
  useEffect(() => {
    if (cur.data && !form)
      setForm({
        sla: String(cur.data.slaMinutes),
        hours: cur.data.hours,
        tz: String(cur.data.tzOffset),
        offText: cur.data.offText,
        revisit: String(cur.data.revisitDays),
      });
  }, [cur.data, form]);
  const save = useMutation({
    mutationFn: () =>
      crmSaveSettings({
        data: {
          initData: initData(),
          slaMinutes: Math.floor(Number(form!.sla) || 0),
          hours: form!.hours.trim(),
          tzOffset: Number(form!.tz) || 0,
          offText: form!.offText,
          revisitDays: Math.floor(Number(form!.revisit) || 0),
        },
      }),
    onSuccess: () => {
      toast.success("Настройки CRM сохранены");
      qc.invalidateQueries({ queryKey: ["crm-settings"] });
      qc.invalidateQueries({ queryKey: ["crm-audit"] });
    },
    onError: onErr,
  });
  if (!form) return <div className="text-[11px] text-ivory/60">Загрузка настроек…</div>;
  const field = (
    k: keyof typeof form,
    label: string,
    hint: string,
    props: React.InputHTMLAttributes<HTMLInputElement> = {},
  ) => (
    <label className="block">
      <span className="text-[12px] text-ivory/80">{label}</span>
      <input
        value={form[k]}
        onChange={(e) => setForm({ ...form, [k]: e.target.value })}
        className={`${FIELD} mt-1`}
        {...props}
      />
      <span className="block text-[10.5px] text-ivory/60 mt-0.5">{hint}</span>
    </label>
  );
  return (
    <div className="space-y-2.5">
      <div className="text-[12px] text-gold/90 uppercase tracking-[0.14em]">Работа с клиентами</div>
      {field(
        "sla",
        "Ответить клиенту в течение, минут",
        "Если клиент ждёт дольше, ответственному (или всем) придёт тревога в бот. 0 — выключено.",
        { inputMode: "numeric" },
      )}
      <div className="grid grid-cols-2 gap-2">
        {field("hours", "Рабочие часы", "Например 10-23. Пусто — круглосуточно.", {
          placeholder: "10-23",
        })}
        {field("tz", "Часовой пояс, UTC+", "Москва и Минск — 3, Дубай — 4.", {
          inputMode: "decimal",
        })}
      </div>
      <label className="block">
        <span className="text-[12px] text-ivory/80">Автоответ вне рабочих часов</span>
        <textarea
          value={form.offText}
          onChange={(e) => setForm({ ...form, offText: e.target.value })}
          rows={2}
          className={`${FIELD} mt-1`}
        />
      </label>
      {field(
        "revisit",
        "Напомнить о клиенте через, дней",
        "Если клиент давно не обращался, менеджер получит задачу «пора напомнить о себе». Для постоянных клиентов срок считается по их обычному ритму. 0 — выключено.",
        { inputMode: "numeric" },
      )}
      <button className={`${BTN} w-full`} disabled={save.isPending} onClick={() => save.mutate()}>
        <Check className="w-3.5 h-3.5" /> Сохранить настройки
      </button>
    </div>
  );
}
