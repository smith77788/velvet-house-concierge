import { Bell, BellOff } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { toast } from "@/lib/toast";
import { useI18n } from "@/lib/i18n";
import type { LocaleCode } from "@/lib/site";
import {
  cancelMyAvailabilityWatch,
  getMyAvailabilityWatches,
  saveMyAvailabilityWatch,
} from "@/lib/watchlist.server";
import { waitForInitData } from "@/lib/telegram";
import { formatDay } from "@/lib/calendar";

const LOCAL_PREFIX = "vh:availability-watch:";

function localKey(profileId: string, day: string | null) {
  return `${LOCAL_PREFIX}${profileId}:${day ?? "any"}`;
}

function readLocal(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writeLocal(key: string, value: boolean) {
  try {
    if (value) localStorage.setItem(key, "1");
    else localStorage.removeItem(key);
  } catch {
    /* private mode or storage disabled */
  }
}

export function AvailabilityWatch({
  profileId,
  selectedDay,
}: {
  profileId: string;
  selectedDay: string | null;
}) {
  const { locale } = useI18n();
  const qc = useQueryClient();
  const [initData, setInitData] = useState("");
  // Launch data read (or known absent): the website asks with its session.
  const [ready, setReady] = useState(false);
  const key = useMemo(() => localKey(profileId, selectedDay), [profileId, selectedDay]);
  const [localSaved, setLocalSaved] = useState(() => readLocal(key));

  useEffect(() => setLocalSaved(readLocal(key)), [key]);
  useEffect(() => {
    let alive = true;
    void waitForInitData(1500).then((value) => {
      if (!alive) return;
      setInitData(value);
      setReady(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  const watches = useQuery({
    queryKey: ["availability-watches"],
    queryFn: () => getMyAvailabilityWatches({ data: { initData } }),
    enabled: ready,
    staleTime: 30_000,
  });
  // Only a guest the server does not know keeps watches on this device alone.
  const signedOut = watches.data?.ok === false && watches.data.reason === "signin";
  const serverWatch = watches.data?.ok
    ? watches.data.watches.find(
        (watch) => watch.profileId === profileId && watch.requestedDay === selectedDay,
      )
    : undefined;
  const active = !!serverWatch || localSaved;

  const save = useMutation({
    mutationFn: () =>
      saveMyAvailabilityWatch({
        data: { initData, profileId, requestedDay: selectedDay },
      }),
    onSuccess: (result) => {
      if (result.ok) {
        writeLocal(key, true);
        setLocalSaved(true);
        void qc.invalidateQueries({ queryKey: ["availability-watches"] });
        toast.success(WATCH_TXT[locale].saved);
      } else {
        writeLocal(key, true);
        setLocalSaved(true);
        toast(WATCH_TXT[locale].savedLocal);
      }
    },
    onError: () => {
      writeLocal(key, true);
      setLocalSaved(true);
      toast(WATCH_TXT[locale].savedLocal);
    },
  });

  const cancel = useMutation({
    mutationFn: () =>
      serverWatch
        ? cancelMyAvailabilityWatch({ data: { initData, id: serverWatch.id } })
        : Promise.resolve({ ok: true as const }),
    onSuccess: () => {
      writeLocal(key, false);
      setLocalSaved(false);
      void qc.invalidateQueries({ queryKey: ["availability-watches"] });
      toast(WATCH_TXT[locale].removed);
    },
    onError: () => toast(WATCH_TXT[locale].removeFailed),
  });

  const dateLabel = selectedDay ? formatDay(selectedDay, locale, true) : null;
  const tx = WATCH_TXT[locale];
  const labels = {
    title: selectedDay ? tx.titleDay(dateLabel ?? "") : tx.title,
    body: selectedDay ? tx.bodyDay : tx.body,
    on: tx.on,
    off: selectedDay ? tx.offDay : tx.title,
    pending: tx.pending,
    list: tx.list,
  };
  const busy = save.isPending || cancel.isPending;

  return (
    <div className="mt-5 border border-line rounded-2xl p-4 md:p-5" aria-busy={busy || undefined}>
      <div className="flex items-start gap-3">
        <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full bg-paper-2 text-brand">
          {active ? (
            <Bell className="h-4 w-4" strokeWidth={1.5} />
          ) : (
            <BellOff className="h-4 w-4" strokeWidth={1.5} />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[14px] text-ink">{labels.title}</p>
          <p className="mt-1 text-[12px] leading-relaxed text-ink-muted">{labels.body}</p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={() => (active ? cancel.mutate() : save.mutate())}
              className={active ? "btn-secondary btn-compact" : "btn-primary btn-compact"}
            >
              {busy ? labels.pending : active ? labels.on : labels.off}
            </button>
            {active && (
              <Link to="/watchlist" className="text-[12px] text-ink-muted hover:text-ink link-line">
                {labels.list}
              </Link>
            )}
          </div>
          {signedOut && (
            <p className="mt-2 text-[11px] text-ink-muted">
              {WATCH_TXT[locale].telegramNote}{" "}
              <Link to="/me" className="link-line text-ink">
                {WATCH_TXT[locale].signin}
              </Link>
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

const WATCH_TXT = {
  ru: {
    saved: "Доступность сохранена",
    savedLocal: "Сохранено на этом устройстве",
    removed: "Наблюдение отключено",
    removeFailed: "Не удалось отключить наблюдение",
    title: "Следить за доступностью",
    titleDay: (d: string) => `Следить за ${d}`,
    body: "Сохраните анкету — консьерж сообщит о ближайшем свободном окне.",
    bodyDay: "Консьерж сообщит, если это окно откроется. Запрос остаётся приватным.",
    on: "Наблюдение включено",
    offDay: "Следить за датой",
    pending: "Сохраняем…",
    list: "Мои наблюдения",
    telegramNote:
      "Без входа наблюдение хранится только на этом устройстве и консьерж о нём не узнает.",
    signin: "Войти через Telegram",
  },
  en: {
    saved: "Availability watch saved",
    savedLocal: "Saved on this device",
    removed: "Availability watch removed",
    removeFailed: "Could not remove watch",
    title: "Watch availability",
    titleDay: (d: string) => `Watch ${d}`,
    body: "Save this profile and the concierge will let you know about the next open window.",
    bodyDay: "The concierge will let you know if this window opens. Your request stays private.",
    on: "Watch enabled",
    offDay: "Watch this date",
    pending: "Saving…",
    list: "My watches",
    telegramNote:
      "Without signing in, the watch stays on this device only and the concierge will not see it.",
    signin: "Sign in with Telegram",
  },
  ar: {
    saved: "تم حفظ متابعة التوفّر",
    savedLocal: "تم الحفظ على هذا الجهاز",
    removed: "تم إيقاف المتابعة",
    removeFailed: "تعذّر إيقاف المتابعة",
    title: "متابعة التوفّر",
    titleDay: (d: string) => `متابعة ${d}`,
    body: "احفظ هذا الملف وسيُبلغك الكونسيرج بأقرب موعد متاح.",
    bodyDay: "سيُبلغك الكونسيرج إذا أصبح هذا الموعد متاحًا. يبقى طلبك خاصًا.",
    on: "المتابعة مفعّلة",
    offDay: "متابعة هذا التاريخ",
    pending: "جارٍ الحفظ…",
    list: "متابعاتي",
    telegramNote: "دون تسجيل الدخول تبقى المتابعة على هذا الجهاز فقط ولن يراها الكونسيرج.",
    signin: "تسجيل الدخول عبر Telegram",
  },
} satisfies Record<LocaleCode, unknown>;
