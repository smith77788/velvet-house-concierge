import { CloudOff, Wifi } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useI18n } from "@/lib/i18n";

const TXT: Record<string, { offline: string; back: string }> = {
  ru: {
    offline: "Нет сети · черновик запроса сохранится",
    back: "Связь восстановлена",
  },
  en: {
    offline: "Offline · your request draft is kept",
    back: "Back online",
  },
  ar: {
    offline: "لا يوجد اتصال · مسودة طلبك محفوظة",
    back: "عاد الاتصال",
  },
};

/**
 * A quiet strip under the top bar while the device is offline (metro, plane,
 * hotel Wi-Fi). On reconnect it says so briefly and refreshes stale data, so
 * the guest is not left looking at an error from a minute ago.
 */
export function NetworkStatus() {
  const { locale } = useI18n();
  const T = TXT[locale] ?? TXT.en;
  const queryClient = useQueryClient();
  const [state, setState] = useState<"online" | "offline" | "back">("online");
  const timer = useRef<number>(undefined);

  useEffect(() => {
    if (!navigator.onLine) setState("offline");
    const offline = () => {
      window.clearTimeout(timer.current);
      setState("offline");
    };
    const online = () => {
      setState("back");
      void queryClient.invalidateQueries({ type: "active" });
      timer.current = window.setTimeout(() => setState("online"), 2500);
    };
    window.addEventListener("offline", offline);
    window.addEventListener("online", online);
    return () => {
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", online);
      window.clearTimeout(timer.current);
    };
  }, [queryClient]);

  if (state === "online") return null;
  const Icon = state === "offline" ? CloudOff : Wifi;
  return (
    <div className={`network-status is-${state}`} role="status" aria-live="polite">
      <Icon aria-hidden="true" />
      <span>{state === "offline" ? T.offline : T.back}</span>
    </div>
  );
}
