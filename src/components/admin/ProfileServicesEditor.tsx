import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Check, Plus, RotateCcw } from "lucide-react";
import {
  adminAddProfileService,
  adminApplyProfileServiceOverrides,
  adminListEffectiveProfileServices,
  adminListServiceCatalog,
  type AdminServiceDefinition,
} from "@/lib/admin.server";
import { errorText } from "@/lib/error-text";
import { getInitData } from "@/lib/telegram";
import { toast } from "@/lib/toast";
import type { EffectiveProfileService } from "@/lib/profile-services";
import { INPUT } from "./ui";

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
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  // New services go to every profile by default — the agency's expectation
  // is a shared list, so a one-model service is the opt-in, not the reverse.
  const [forAll, setForAll] = useState(true);
  const [separate, setSeparate] = useState(false);
  const add = useMutation({
    mutationFn: () =>
      adminAddProfileService({
        data: {
          initData: getInitData(),
          title: title.trim(),
          description: description.trim() || undefined,
          includedWithTime: !separate,
          forAll,
          profileId,
        },
      }),
    onSuccess: (service) => {
      void qc.invalidateQueries({ queryKey: ["admin-service-catalog"] });
      void qc.invalidateQueries({ queryKey: ["admin-effective-services"] });
      toast.success(
        forAll
          ? `«${service.title.ru}» добавлена всем моделям`
          : `«${service.title.ru}» добавлена этой модели. У других её можно включить одним нажатием.`,
      );
      setTitle("");
      setDescription("");
      setAdding(false);
    },
    onError: (e) => toast.error(errorText(e, "Не удалось добавить услугу")),
  });
  const submit = () => {
    if (!title.trim()) {
      toast.error("Напишите название услуги");
      return;
    }
    if (!add.isPending) add.mutate();
  };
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

  const chip = (on: boolean, label: string, onChange: (next: boolean) => void) => (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => onChange(!on)}
      className={`inline-flex items-center gap-1.5 min-h-9 px-3 rounded-full border text-[0.75rem] transition-colors ${
        on ? "border-gold-line bg-brand-tint text-brand-2" : "border-line text-ink-muted"
      }`}
    >
      {on && <Check size={13} aria-hidden="true" />}
      {label}
    </button>
  );

  const addForm = adding ? (
    <div className="space-y-2 rounded-2xl border border-dashed border-gold-line p-3">
      <input
        className={`${INPUT} w-full`}
        value={title}
        maxLength={140}
        autoFocus
        placeholder="Название, например «Ужин в ресторане»"
        aria-label="Название новой услуги"
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") submit();
        }}
      />
      <textarea
        className={`${INPUT} min-h-16 w-full resize-y`}
        value={description}
        maxLength={500}
        placeholder="Короткое описание для гостя (необязательно)"
        aria-label="Описание новой услуги"
        onChange={(e) => setDescription(e.target.value)}
      />
      <div className="flex flex-wrap gap-1.5">
        {chip(forAll, forAll ? "У всех моделей" : "Только у этой модели", setForAll)}
        {chip(
          !separate,
          !separate ? "Входит во время встречи" : "Отдельно, по договорённости",
          (v) => setSeparate(!v),
        )}
      </div>
      <div className="flex gap-2">
        <button
          type="button"
          className="btn-primary"
          disabled={add.isPending || !title.trim()}
          onClick={submit}
        >
          <Plus size={16} aria-hidden="true" />
          {add.isPending ? "Добавляем…" : "Добавить"}
        </button>
        <button
          type="button"
          className="px-4 rounded-full border border-line text-[0.8125rem] text-ink-2"
          disabled={add.isPending}
          onClick={() => setAdding(false)}
        >
          Отмена
        </button>
      </div>
    </div>
  ) : (
    <button
      type="button"
      onClick={() => setAdding(true)}
      className="inline-flex items-center gap-1.5 min-h-10 px-3.5 rounded-full border border-dashed border-gold-line text-[0.8125rem] text-brand-2"
    >
      <Plus size={14} aria-hidden="true" /> Своя услуга
    </button>
  );

  if (!services.length)
    return (
      <div className="space-y-3">
        <p className="text-sm text-ink-muted">Список услуг пуст. Добавьте первую услугу.</p>
        {addForm}
      </div>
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
        как у всех. Своя услуга добавляется кнопкой ниже; переводы и порядок — в разделе «Услуги».
      </p>
      {addForm}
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
