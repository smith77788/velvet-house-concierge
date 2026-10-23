import { useEffect, useState } from "react";
import { LocateFixed } from "lucide-react";
import { toast } from "@/lib/toast";
import { cityName } from "@/lib/cities";
import { useI18n } from "@/lib/i18n";
import { findNearCity, locationManager, openLocationSettings } from "@/lib/near-city";
import { haptic } from "@/lib/telegram";

/**
 * "Near me" (src/lib/near-city.ts): picks the nearest catalogue city from the
 * phone's location. Rendered only where Telegram can ask the device.
 */
export function NearMeButton({ onCity }: { onCity: (slug: string) => void }) {
  const { t, locale } = useI18n();
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    void locationManager().then((m) => alive && setAvailable(!!m));
    return () => {
      alive = false;
    };
  }, []);
  if (!available) return null;

  const find = async () => {
    haptic.tap();
    setBusy(true);
    const res = await findNearCity().finally(() => setBusy(false));
    if ("city" in res) {
      haptic.success();
      onCity(res.city);
      toast(t("city.nearFound").replace("{city}", cityName(res.city, locale)));
    } else if ("none" in res) toast(t("city.nearNone"));
    else if ("denied" in res)
      toast(t("city.nearDenied"), {
        action: { label: t("lock.settings"), onClick: openLocationSettings },
      });
    else toast(t("city.nearFail"));
  };

  return (
    <button
      type="button"
      onClick={find}
      disabled={busy}
      aria-busy={busy}
      aria-label={t("city.near")}
      title={t("city.near")}
      className="inline-flex items-center gap-2 h-11 ps-4 pe-4 rounded-full border border-line-strong text-[0.875rem] text-ink active:bg-paper-2 disabled:opacity-60"
    >
      <LocateFixed
        className={`w-4 h-4 ${busy ? "animate-pulse" : ""}`}
        strokeWidth={1.4}
        aria-hidden="true"
      />
      <span className="hidden sm:inline">{t("city.near")}</span>
    </button>
  );
}
