import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Eye, MessageCircle, RefreshCw, UserRound } from "lucide-react";
import { adminLivePresence } from "@/lib/presence.server";
import { getInitData } from "@/lib/telegram";
import type { LiveGuest } from "@/server/app-presence";
import { useAdminLinks } from "./admin-links";
import { Badge, CARD, Empty, Section } from "./ui";

// "In the app now": guests with the Mini App open, live, plus those who left
// within the hour. Polled every few seconds only while this tab is on screen.

const POLL_MS = 10_000;

function ago(iso: string, now: number): string {
  const min = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (min < 1) return "только что";
  if (min < 60) return `${min} мин назад`;
  return `${Math.floor(min / 60)} ч назад`;
}

function duration(from: string, to: string): string {
  const min = Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 60_000));
  return min < 60 ? `${min} мин` : `${Math.floor(min / 60)} ч ${min % 60} мин`;
}

function GuestRow({
  g,
  now,
  onOpenClient,
}: {
  g: LiveGuest;
  now: number;
  onOpenClient?: (id: string) => void;
}) {
  const { openChat } = useAdminLinks();
  const returning = g.visits7d > 1;
  return (
    <li className={`${CARD} p-4`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-ink font-medium truncate">
            <span
              aria-hidden="true"
              className={`mr-2 inline-block h-2 w-2 rounded-full align-middle ${
                g.live ? "bg-emerald-400" : "bg-ink-muted/40"
              }`}
            />
            {g.name || "Гость"}
            {g.username && <span className="text-ink-muted font-normal"> @{g.username}</span>}
          </p>
          <p className="mt-1 text-[0.8125rem] text-ink-2">
            {g.live ? "Сейчас: " : "Был на экране: "}
            <b>
              {g.screen === "profile" && g.profileName ? `анкета ${g.profileName}` : g.screenLabel}
            </b>
            {g.live
              ? ` · в приложении ${duration(g.startedAt, g.lastSeenAt)}`
              : ` · ушёл ${ago(g.lastSeenAt, now)}`}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {g.booking && <Badge tone="warn">Открывал заявку</Badge>}
          {returning && <Badge tone="brand">Заходов за 7 дней: {g.visits7d}</Badge>}
          {g.leads > 0 ? <Badge tone="ok">Заявок: {g.leads}</Badge> : <Badge>Без заявок</Badge>}
        </div>
      </div>
      {g.views.length > 0 && (
        <p className="mt-2 text-[0.8125rem] text-ink-muted">
          <Eye className="inline h-3.5 w-3.5 mr-1 -mt-0.5" aria-hidden="true" />В этот заход
          смотрел: {g.views.join(", ")}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {openChat && (
          <button type="button" className="btn-secondary" onClick={() => openChat(g.clientId)}>
            <MessageCircle className="h-4 w-4" aria-hidden="true" /> Написать
          </button>
        )}
        {onOpenClient && (
          <button type="button" className="btn-secondary" onClick={() => onOpenClient(g.clientId)}>
            <UserRound className="h-4 w-4" aria-hidden="true" /> Карточка
          </button>
        )}
      </div>
    </li>
  );
}

export function LivePanel({ onOpenClient }: { onOpenClient?: (id: string) => void }) {
  const query = useQuery({
    queryKey: ["admin-live-presence"],
    queryFn: () => adminLivePresence({ data: { initData: getInitData() } }),
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: false,
    staleTime: 5_000,
  });
  // Re-render the "N min ago" labels between polls.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
  }, [query.dataUpdatedAt]);

  if (query.isLoading) return <p className="text-sm text-ink-muted">Смотрим, кто в приложении…</p>;
  if (query.isError)
    return (
      <div className={`${CARD} p-5`} role="alert">
        <p className="text-sm text-ink-2">Не удалось загрузить список.</p>
        <button type="button" onClick={() => void query.refetch()} className="btn-secondary mt-3">
          <RefreshCw className="h-4 w-4" aria-hidden="true" /> Повторить
        </button>
      </div>
    );
  const guests = query.data?.guests ?? [];
  const live = guests.filter((g) => g.live);
  const recent = guests.filter((g) => !g.live);
  return (
    <div className="space-y-4">
      <Section
        title={`Сейчас в приложении: ${live.length}`}
        hint="Обновляется каждые 10 секунд. Видно экран и анкету, которую гость держит открытой. Хороший момент написать, пока человек выбирает."
      >
        {live.length ? (
          <ul className="space-y-3">
            {live.map((g) => (
              <GuestRow key={g.clientId} g={g} now={now} onOpenClient={onOpenClient} />
            ))}
          </ul>
        ) : (
          <Empty>Сейчас приложение никто не держит открытым.</Empty>
        )}
      </Section>
      {recent.length > 0 && (
        <Section title="Были в последний час" hint="Кто недавно закрыл приложение и что смотрел.">
          <ul className="space-y-3">
            {recent.map((g) => (
              <GuestRow key={g.clientId} g={g} now={now} onOpenClient={onOpenClient} />
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}
