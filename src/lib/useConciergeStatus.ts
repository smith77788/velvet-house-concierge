import { useQuery } from "@tanstack/react-query";
import { fetchConciergeStatus } from "./concierge-status.server";
import { conciergeStatusLabel, type ConciergeStatus } from "./concierge-hours";
import { useI18n } from "./i18n";

/** "На связи" during working hours, "Ответим с 10:00" outside them. */
export function useConciergeStatus(): { open: boolean; label: string } {
  const { t, locale } = useI18n();
  const { data } = useQuery({
    queryKey: ["concierge-status"],
    queryFn: () => fetchConciergeStatus(),
    staleTime: 5 * 60_000,
    refetchInterval: 5 * 60_000,
  });
  const status: ConciergeStatus = data ?? { open: true };
  return { open: status.open, label: conciergeStatusLabel(status, locale, t("app.online")) };
}
