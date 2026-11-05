import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, RotateCcw } from "lucide-react";
import {
  adminApplyProfileServiceOverrides,
  adminListEffectiveProfileServices,
  adminListServiceCatalog,
  type AdminServiceDefinition,
} from "@/lib/admin.server";
import { errorText } from "@/lib/error-text";
import { getInitData } from "@/lib/telegram";
import { toast } from "@/lib/toast";
import type { EffectiveProfileService } from "@/lib/profile-services";

/**
 * The services of one profile, in the profile editor: every service of the
 * catalogue as a chip, on when this model offers it. A tap saves at once; a
 * service set like the catalogue default carries no rule of its own, so a
 * later change in «Услуги» still reaches this profile.
 */
export function ProfileServicesEditor({ profileId }: { profileId: string }) {
  const qc = useQueryClient();
  const catalog = useQuery({
    queryKey: ["admin-service-catalog"],
    queryFn: () => adminListServiceCatalog({ data: { initData: getInitData() } }),
    staleTime: 60_000,
  });
  const key = ["admin-effective-services", [profileId]];
  const effective = useQuery({
    queryKey: key,
    queryFn: () =>
      adminListEffectiveProfileServices({
        data: { initData: getInitData(), profileIds: [profileId] },
      }),
  });
  const apply = useMutation({
    mutationFn: (changes: { slug: string; mode: "include" | "exclude" | "default" }[]) =>
      adminApplyProfileServiceOverrides({
        data: { initData: getInitData(), profileIds: [profileId], changes },
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-effective-services"] }),
    onError: (e) => toast.error(errorText(e)),
  });

  if (catalog.isLoading || effective.isLoading)
    return <p className="text-sm text-ink-muted">Загрузка…</p>;
  if (catalog.isError || effective.isError)
    return <p className="text-sm text-rose-300">{errorText(catalog.error ?? effective.error)}</p>;

  const list = (effective.data?.[profileId] as EffectiveProfileService[] | undefined) ?? [];
  const on = new Set(list.map((s) => s.slug));
  const services = catalog.data ?? [];
  const own = services.filter((s) => on.has(s.slug) !== s.enabled);

  const toggle = (s: AdminServiceDefinition) => {
    const want = !on.has(s.slug);
    const mode = want === s.enabled ? "default" : want ? "include" : "exclude";
    apply.mutate([{ slug: s.slug, mode }]);
  };

  const group = (title: string, items: AdminServiceDefinition[]) =>
    items.length > 0 && (
      <div className="space-y-2">
        <p className="text-[0.8125rem] font-medium text-ink-2">{title}</p>
        <div className="flex flex-wrap gap-2">
          {items.map((s) => {
            const active = on.has(s.slug);
            const differs = active !== s.enabled;
            return (
              <button
                key={s.slug}
                type="button"
                aria-pressed={active}
                disabled={apply.isPending}
                onClick={() => toggle(s)}
                title={differs ? "Не так, как у всех моделей" : undefined}
                className={`relative inline-flex items-center gap-1.5 min-h-10 px-3.5 rounded-full border text-[0.8125rem] transition-colors disabled:opacity-60 ${
                  active
                    ? "border-gold-line bg-brand-tint text-brand-2"
                    : "border-line text-ink-muted line-through decoration-ink-muted/40"
                }`}
              >
                {active && <Check size={14} aria-hidden="true" />}
                {s.title.ru}
                {differs && (
                  <span
                    className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-brand ring-2 ring-card"
                    aria-label="своя настройка"
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>
    );

  if (!services.length)
    return (
      <p className="text-sm text-ink-muted">
        Список услуг пуст. Добавьте услуги в разделе «Услуги», и они появятся здесь.
      </p>
    );

  return (
    <div className="space-y-4">
      {group(
        "Входит во время встречи",
        services.filter((s) => s.includedWithTime),
      )}
      {group(
        "Отдельно, по договорённости",
        services.filter((s) => !s.includedWithTime),
      )}
      <p className="text-[0.75rem] text-ink-muted leading-relaxed">
        Отмеченные услуги гость видит в анкете. Точка на услуге — для этой модели настроено не так,
        как у всех. Общий список и описания правятся в разделе «Услуги».
      </p>
      {own.length > 0 && (
        <button
          type="button"
          disabled={apply.isPending}
          onClick={() =>
            apply.mutate(
              own.map((s) => ({ slug: s.slug, mode: "default" as const })),
              { onSuccess: () => toast.success("Услуги как у всех моделей") },
            )
          }
          className="inline-flex items-center gap-1.5 min-h-10 px-3.5 rounded-full border border-line-strong text-[0.8125rem] text-ink-2 disabled:opacity-50"
        >
          <RotateCcw size={14} aria-hidden="true" /> Как у всех моделей ({own.length})
        </button>
      )}
    </div>
  );
}
