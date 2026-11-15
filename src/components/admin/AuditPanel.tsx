import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw, ShieldCheck } from "lucide-react";
import { adminAudit } from "@/lib/admin-audit.server";
import { getInitData } from "@/lib/telegram";
import { Badge, CARD, Empty, INPUT, Section } from "./ui";

const SOURCES = [
  "all",
  "profile",
  "crm",
  "settings",
  "feature_flag",
  "trust",
  "marketing",
] as const;
type Source = (typeof SOURCES)[number];

const SOURCE_LABEL: Record<Source, string> = {
  all: "Все источники",
  profile: "Анкеты",
  crm: "CRM и команда",
  settings: "Настройки",
  feature_flag: "Функции",
  trust: "Проверки",
  marketing: "Маркетинг",
};

export function AuditPanel() {
  const [source, setSource] = useState<Source>("all");
  const [search, setSearch] = useState("");
  const query = useQuery({
    queryKey: ["admin-unified-audit"],
    queryFn: () => adminAudit({ data: { initData: getInitData() } }),
    staleTime: 15_000,
  });
  const events = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (query.data?.events ?? []).filter(
      (event) =>
        (source === "all" || event.source === source) &&
        (!needle ||
          `${event.action} ${event.actor} ${event.entityId ?? ""} ${event.detail}`
            .toLowerCase()
            .includes(needle)),
    );
  }, [query.data?.events, search, source]);

  if (query.isLoading) return <p className="text-sm text-ink-muted">Загружаем журнал…</p>;
  if (query.isError) {
    return (
      <div className={`${CARD} p-5`} role="alert">
        <p className="text-sm text-ink-2">Журнал временно недоступен.</p>
        <button type="button" onClick={() => void query.refetch()} className="btn-secondary mt-3">
          <RefreshCw className="h-4 w-4" aria-hidden="true" /> Повторить
        </button>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <Section
        title="Единый журнал изменений"
        hint="Анкеты, CRM и команда, настройки, функции, проверки и маркетинг в одном журнале только для чтения. Контакты и секреты скрываются автоматически."
      >
        <div className="grid gap-3 sm:grid-cols-[12rem_minmax(0,1fr)]">
          <select
            className={INPUT}
            value={source}
            onChange={(event) => setSource(event.target.value as Source)}
          >
            {SOURCES.map((item) => (
              <option key={item} value={item}>
                {SOURCE_LABEL[item]}
              </option>
            ))}
          </select>
          <input
            className={INPUT}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Поиск по действию или объекту"
          />
        </div>
      </Section>
      <Section
        title={`События · ${events.length}`}
        hint="Журнал не даёт права на изменение данных; для отката используется подтверждённая операция конкретного домена."
      >
        {!events.length ? (
          <Empty>Подходящих событий нет.</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {events.map((event) => (
              <li key={event.id} className="flex flex-wrap items-start gap-3 py-3 text-xs">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-brand" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone="muted">{SOURCE_LABEL[event.source] ?? event.source}</Badge>
                    <span className="font-medium text-ink">{event.action}</span>
                    {event.entityId && (
                      <code className="break-all text-ink-muted">{event.entityId}</code>
                    )}
                  </div>
                  <p className="mt-1 break-words text-ink-muted">{event.detail || "—"}</p>
                </div>
                <div className="text-end text-ink-muted">
                  <div>{event.actor}</div>
                  <time dateTime={event.at}>{new Date(event.at).toLocaleString("ru-RU")}</time>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}
