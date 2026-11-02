import { useEffect, useState } from "react";
import { Lock } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { meAccess } from "@/lib/me.server";
import { getInitData, setMainButtonBlocked, tg } from "@/lib/telegram";

const TXT: Record<string, { title: string; body: string; close: string }> = {
  ru: {
    title: "Доступ закрыт",
    body: "Пользоваться сервисом с этого аккаунта больше нельзя.",
    close: "Закрыть",
  },
  en: {
    title: "Access closed",
    body: "This account can no longer use the service.",
    close: "Close",
  },
  ar: {
    title: "تم إغلاق الوصول",
    body: "لم يعد بإمكان هذا الحساب استخدام الخدمة.",
    close: "إغلاق",
  },
};

/**
 * A fully blocked guest (src/server/client-ban.ts) opening the Mini App sees
 * one quiet screen over everything instead of a catalogue whose every button
 * would fail. Checked once per launch, only inside Telegram.
 */
export function AccessClosed() {
  const { locale } = useI18n();
  const T = TXT[locale] ?? TXT.en;
  const [closed, setClosed] = useState(false);

  useEffect(() => {
    const initData = getInitData();
    if (!initData) return;
    let live = true;
    void meAccess({ data: { initData } })
      .then((r) => {
        if (live && r.closed) setClosed(true);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (!closed) return;
    setMainButtonBlocked(true, "access-closed");
    return () => setMainButtonBlocked(false, "access-closed");
  }, [closed]);

  if (!closed) return null;
  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="access-closed-title"
      className="fixed inset-0 z-[1000] flex flex-col items-center justify-center gap-4 bg-[#111318] px-6 text-center text-ivory"
    >
      <Lock aria-hidden="true" className="h-10 w-10 text-ink-muted" />
      <h1 id="access-closed-title" className="text-xl font-semibold">
        {T.title}
      </h1>
      <p className="max-w-xs text-[0.9375rem] text-ink-2">{T.body}</p>
      {tg() && (
        <button
          type="button"
          className="mt-2 rounded-full border border-ivory/20 px-5 py-2 text-sm"
          onClick={() => tg()?.close()}
        >
          {T.close}
        </button>
      )}
    </div>
  );
}
