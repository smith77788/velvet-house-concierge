import { useMemo, useState } from "react";
import { getCity } from "@/lib/cities";
import { errorText } from "@/lib/error-text";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Plus,
  RotateCcw,
  Save,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { toast } from "@/lib/toast";
import {
  adminApplyProfileServiceOverrides,
  adminListEffectiveProfileServices,
  adminListProfiles,
  adminListServiceCatalog,
  adminSaveServiceCatalog,
  type AdminServiceDefinition,
} from "@/lib/admin.server";
import { getInitData } from "@/lib/telegram";
import { BatchFailure, inBatches } from "@/lib/batches";
import {
  serviceSlugFromTitle,
  type EffectiveProfileService,
  type ServiceLocale,
} from "@/lib/profile-services";
import { CARD, INPUT } from "./ui";

type OverrideMode = "include" | "exclude" | "default";

function emptyService(sortOrder = 10): AdminServiceDefinition {
  return {
    slug: "",
    title: { ru: "", en: "", ar: "" },
    description: { ru: "", en: "", ar: "" },
    includedWithTime: true,
    enabled: true,
    sortOrder,
  };
}

/** A labelled on/off pill. */
function Toggle({
  on,
  label,
  onChange,
}: {
  on: boolean;
  label: string;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => onChange(!on)}
      className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-full border text-[0.75rem] transition-colors ${
        on ? "border-gold-line bg-brand-tint text-brand-2" : "border-line text-ink-muted"
      }`}
    >
      {on && <Check size={14} aria-hidden="true" />}
      {label}
    </button>
  );
}

/** Error text that also says how many profiles were already changed before the failure. */
function batchErrorText(error: unknown, fallback: string): string {
  const text = errorText(error, fallback);
  if (error instanceof BatchFailure && error.done > 0)
    return `${text}. Уже изменено анкет: ${error.done} из ${error.total}, остальные не тронуты`;
  return text;
}

export function ServicesAdmin() {
  const qc = useQueryClient();
  const catalog = useQuery({
    queryKey: ["admin-service-catalog"],
    queryFn: () => adminListServiceCatalog({ data: { initData: getInitData() } }),
  });
  const profiles = useQuery({
    queryKey: ["admin-profiles-for-services"],
    queryFn: () => adminListProfiles({ data: { initData: getInitData() } }),
  });
  const [draft, setDraft] = useState<AdminServiceDefinition[] | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedSlug, setSelectedSlug] = useState("");
  const [overrideMode, setOverrideMode] = useState<OverrideMode>("default");
  const [profileQuery, setProfileQuery] = useState("");
  const [previewLocale, setPreviewLocale] = useState<ServiceLocale>("ru");
  const [newService, setNewService] = useState<AdminServiceDefinition>(() => emptyService());
  const current = useMemo(() => draft ?? catalog.data ?? [], [catalog.data, draft]);
  const hasDraftChanges = draft !== null;
  const filteredProfiles = useMemo(() => {
    const query = profileQuery.trim().toLocaleLowerCase();
    if (!query) return profiles.data ?? [];
    return (profiles.data ?? []).filter((profile) =>
      `${profile.name} ${profile.city_slug} ${getCity(profile.city_slug)?.ru ?? ""}`
        .toLocaleLowerCase()
        .includes(query),
    );
  }, [profileQuery, profiles.data]);
  const effectiveProfileIds = useMemo(() => [...selectedIds].sort(), [selectedIds]);
  const selectedProfile = selectedIds.length === 1 ? selectedIds[0] : null;
  const effective = useQuery({
    queryKey: ["admin-effective-services", effectiveProfileIds],
    // The server takes at most 100 ids per call; the owner may select more.
    queryFn: async () =>
      Object.assign(
        {},
        ...(await inBatches(effectiveProfileIds, (profileIds) =>
          adminListEffectiveProfileServices({
            data: { initData: getInitData(), profileIds },
          }),
        )),
      ) as Awaited<ReturnType<typeof adminListEffectiveProfileServices>>,
    enabled: effectiveProfileIds.length > 0,
  });
  const save = useMutation({
    mutationFn: (services?: AdminServiceDefinition[]) =>
      adminSaveServiceCatalog({
        data: { initData: getInitData(), services: services ?? current },
      }),
    onSuccess: (next, services) => {
      setDraft(null);
      qc.setQueryData(["admin-service-catalog"], next);
      void qc.invalidateQueries({ queryKey: ["admin-effective-services"] });
      if (!services)
        toast.success("Общие услуги сохранены. Новые анкеты получат эти правила автоматически.");
    },
    onError: (error) => toast.error(errorText(error, "Не удалось сохранить услуги")),
  });
  const apply = useMutation({
    mutationFn: () =>
      inBatches(selectedIds, (profileIds) =>
        adminApplyProfileServiceOverrides({
          data: {
            initData: getInitData(),
            profileIds,
            changes: [{ slug: selectedSlug, mode: overrideMode }],
          },
        }),
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["admin-effective-services"] });
      toast.success(`Правило применено к анкетам: ${selectedIds.length}`);
    },
    onError: (error) => {
      void qc.invalidateQueries({ queryKey: ["admin-effective-services"] });
      toast.error(batchErrorText(error, "Не удалось применить правило"));
    },
  });
  const syncSelected = useMutation({
    mutationFn: (mode: "copy" | "default") => {
      const changes =
        mode === "default"
          ? current.map((service) => ({ slug: service.slug, mode: "default" as const }))
          : current.map((service) => ({
              slug: service.slug,
              mode: service.enabled ? ("include" as const) : ("exclude" as const),
            }));
      return inBatches(selectedIds, (profileIds) =>
        adminApplyProfileServiceOverrides({
          data: { initData: getInitData(), profileIds, changes },
        }),
      );
    },
    onSuccess: (_result, mode) => {
      void qc.invalidateQueries({ queryKey: ["admin-effective-services"] });
      toast.success(
        mode === "default"
          ? "Анкеты снова наследуют общие правила"
          : "Текущие общие правила применены к выбранным анкетам",
      );
    },
    onError: (error) => {
      void qc.invalidateQueries({ queryKey: ["admin-effective-services"] });
      toast.error(batchErrorText(error, "Не удалось синхронизировать услуги"));
    },
  });
  const orderedCurrent = useMemo(
    () => [...current].sort((a, b) => a.sortOrder - b.sortOrder || a.slug.localeCompare(b.slug)),
    [current],
  );
  const enabledDefaults = useMemo(
    () => orderedCurrent.filter((service) => service.enabled),
    [orderedCurrent],
  );
  const previewCopy = (service: EffectiveProfileService) =>
    service.title[previewLocale] || service.title.ru;

  const update = (slug: string, patch: Partial<AdminServiceDefinition>) => {
    setDraft(
      current.map((service) => (service.slug === slug ? { ...service, ...patch } : service)),
    );
  };

  const addCustomService = () => {
    const ru = newService.title.ru.trim();
    if (!ru) {
      toast.error("Напишите название услуги");
      return;
    }
    if (current.some((service) => service.title.ru.trim().toLowerCase() === ru.toLowerCase())) {
      toast.error("Такая услуга уже есть в списке");
      return;
    }
    const slug = serviceSlugFromTitle(
      ru,
      current.map((service) => service.slug),
    );
    const description = newService.description.ru.trim();
    const next = [
      ...current,
      {
        ...newService,
        slug,
        sortOrder: Math.max(0, ...current.map((service) => service.sortOrder)) + 10,
        // Guests reading in English or Arabic see the Russian name until a
        // translation is added: better than a gap in their list.
        title: { ru, en: newService.title.en.trim() || ru, ar: newService.title.ar.trim() || ru },
        description: { ru: description, en: "", ar: "" },
      },
    ];
    setDraft(next);
    // Saved at once: a new service used to wait for a separate «Сохранить»
    // tap and was lost when the admin left the section first.
    save.mutate(next, {
      onSuccess: () => {
        setNewService(emptyService());
        toast.success(`«${ru}» добавлена и сохранена. Она уже есть в анкетах.`);
      },
    });
  };

  // Order by moving a row up or down; the numbers stay out of sight.
  const move = (index: number, dir: -1 | 1) => {
    const list = [...orderedCurrent];
    const j = index + dir;
    if (j < 0 || j >= list.length) return;
    [list[index], list[j]] = [list[j], list[index]];
    setDraft(list.map((service, i) => ({ ...service, sortOrder: (i + 1) * 10 })));
  };

  return (
    <div className="space-y-5">
      <section className={`${CARD} p-5`}>
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="eyebrow">Публичное описание форматов</p>
            <h2 className="mt-1 font-serif text-2xl text-ink">Услуги и форматы времени</h2>
            <p className="mt-2 max-w-3xl text-sm leading-relaxed text-ink-muted">
              Активные форматы автоматически доступны новым анкетам. Для конкретной анкеты можно
              включить, исключить или вернуть любой формат к общему правилу.
            </p>
          </div>
          <SlidersHorizontal className="mt-1 shrink-0 text-brand-2" aria-hidden="true" />
        </div>
        <p className="mt-4 rounded-xl border border-gold/20 bg-brand-tint/30 p-3 text-xs leading-relaxed text-ink-muted">
          Важно: доступ к закрытому каталогу не является оплатой встречи или услуги. Здесь
          описываются форматы сопровождения, которые отдельно подтверждаются консьержем и моделью до
          заявки.
        </p>
      </section>

      <section className={`${CARD} p-5`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-serif text-xl text-ink">Что входит у всех моделей</h3>
            <p className="mt-1 text-xs text-ink-muted">
              Список действует для каждой анкеты, кроме исключений ниже. Гость видит его в анкете в
              разделе «Форматы сопровождения».
            </p>
          </div>
          <button
            type="button"
            className="btn-primary"
            disabled={save.isPending || !current.length}
            onClick={() => save.mutate(undefined)}
          >
            <Save size={16} aria-hidden="true" />
            {save.isPending ? "Сохраняем…" : "Сохранить услуги"}
          </button>
        </div>
        <div className="mt-5 space-y-2">
          {orderedCurrent.map((service, index) => (
            <article
              key={service.slug}
              className={`rounded-2xl border p-3 transition-opacity ${
                service.enabled ? "border-line" : "border-line/60 opacity-60"
              }`}
            >
              <div className="flex items-start gap-2">
                <div className="flex shrink-0 flex-col">
                  <button
                    type="button"
                    aria-label="Выше"
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                    className="grid h-6 w-6 place-items-center text-ink-muted disabled:opacity-25"
                  >
                    <ChevronUp size={16} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label="Ниже"
                    disabled={index === orderedCurrent.length - 1}
                    onClick={() => move(index, 1)}
                    className="grid h-6 w-6 place-items-center text-ink-muted disabled:opacity-25"
                  >
                    <ChevronDown size={16} aria-hidden="true" />
                  </button>
                </div>
                <div className="min-w-0 flex-1 space-y-2">
                  <input
                    className={`${INPUT} w-full`}
                    value={service.title.ru}
                    aria-label="Название услуги"
                    onChange={(event) =>
                      update(service.slug, { title: { ...service.title, ru: event.target.value } })
                    }
                  />
                  <div className="flex flex-wrap gap-1.5">
                    <Toggle
                      on={service.enabled}
                      label={service.enabled ? "У всех моделей" : "Выключена"}
                      onChange={(enabled) => update(service.slug, { enabled })}
                    />
                    <Toggle
                      on={service.includedWithTime}
                      label={
                        service.includedWithTime
                          ? "Входит во время встречи"
                          : "Согласуется отдельно"
                      }
                      onChange={(includedWithTime) => update(service.slug, { includedWithTime })}
                    />
                  </div>
                  <details className="group">
                    <summary className="cursor-pointer list-none text-[0.75rem] text-ink-muted [&::-webkit-details-marker]:hidden">
                      Описание и перевод
                      {!service.description.ru.trim() && " · без описания"}
                    </summary>
                    <div className="mt-2 space-y-2">
                      <textarea
                        className={`${INPUT} min-h-16 w-full resize-y`}
                        value={service.description.ru}
                        placeholder="Короткое описание для гостя (необязательно)"
                        aria-label="Описание услуги"
                        onChange={(event) =>
                          update(service.slug, {
                            description: { ...service.description, ru: event.target.value },
                          })
                        }
                      />
                      {(["en", "ar"] as const).map((locale) => (
                        <div key={locale} className="grid gap-1.5">
                          <input
                            className={`${INPUT} w-full`}
                            value={service.title[locale]}
                            placeholder={`Название · ${locale.toUpperCase()}`}
                            aria-label={`Название ${locale.toUpperCase()}`}
                            onChange={(event) =>
                              update(service.slug, {
                                title: { ...service.title, [locale]: event.target.value },
                              })
                            }
                          />
                          <textarea
                            className={`${INPUT} min-h-14 w-full resize-y`}
                            value={service.description[locale]}
                            placeholder={`Описание · ${locale.toUpperCase()} (необязательно)`}
                            aria-label={`Описание ${locale.toUpperCase()}`}
                            onChange={(event) =>
                              update(service.slug, {
                                description: {
                                  ...service.description,
                                  [locale]: event.target.value,
                                },
                              })
                            }
                          />
                        </div>
                      ))}
                    </div>
                  </details>
                </div>
              </div>
            </article>
          ))}

          {/* Adding is one field: the Latin id, the order and the translations
              fill themselves (the translations can be refined later). */}
          <div className="rounded-2xl border border-dashed border-gold-line p-3">
            <div className="flex gap-2">
              <input
                className={`${INPUT} min-w-0 flex-1`}
                value={newService.title.ru}
                placeholder="Новая услуга"
                aria-label="Название новой услуги"
                onChange={(event) =>
                  setNewService((service) => ({
                    ...service,
                    title: { ...service.title, ru: event.target.value },
                  }))
                }
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !save.isPending) addCustomService();
                }}
              />
              <button
                type="button"
                className="btn-secondary shrink-0"
                disabled={save.isPending}
                onClick={addCustomService}
              >
                <Plus size={16} aria-hidden="true" />
                Добавить
              </button>
            </div>
            <p className="mt-2 text-[0.75rem] leading-relaxed text-ink-muted">
              Добавится у всех моделей и как входящая во время встречи; это и перевод можно поменять
              в строке услуги. Исключения для отдельных анкет — ниже.
            </p>
          </div>
        </div>
        {hasDraftChanges && (
          <div
            className="sticky z-20 -mx-1 mt-4 px-1 py-2.5 surface-blur border-t border-line grid grid-cols-[auto_minmax(0,1fr)] gap-2"
            style={{ bottom: "calc(var(--safe-bottom) + 0.5rem)" }}
          >
            <button
              type="button"
              className="px-4 py-3 rounded-full border border-line text-[0.8125rem] text-ink-2"
              onClick={() => setDraft(null)}
              disabled={save.isPending}
            >
              Вернуть
            </button>
            <button
              type="button"
              className="py-3 rounded-full bg-brand text-paper text-[0.8125rem] font-medium inline-flex items-center justify-center gap-2 disabled:opacity-50"
              disabled={save.isPending}
              onClick={() => save.mutate(undefined)}
            >
              <Save size={16} aria-hidden="true" />
              {save.isPending ? "Сохраняем…" : "Сохранить услуги"}
            </button>
          </div>
        )}
        <details className="mt-5 rounded-2xl border border-gold/30 bg-brand-tint/20 p-4">
          <summary className="cursor-pointer list-none font-medium text-ink [&::-webkit-details-marker]:hidden">
            Как увидит гость
          </summary>
          <div className="mt-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-xs leading-relaxed text-ink-muted">
                  Так список выглядит в анкете после сохранения, на выбранном языке.
                </p>
              </div>
              <label className="text-xs text-ink-muted">
                Язык
                <select
                  className={`${INPUT} ms-2 min-h-9 w-24`}
                  value={previewLocale}
                  onChange={(event) => setPreviewLocale(event.target.value as ServiceLocale)}
                >
                  <option value="ru">RU</option>
                  <option value="en">EN</option>
                  <option value="ar">AR</option>
                </select>
              </label>
            </div>
            {enabledDefaults.length ? (
              <div className="mt-3 grid gap-2 md:grid-cols-2">
                {enabledDefaults.map((service) => (
                  <div
                    key={service.slug}
                    className="rounded-xl border border-line bg-card px-3 py-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-ink">
                        {service.title[previewLocale]}
                      </span>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                      {service.description[previewLocale]}
                    </p>
                    <span className="mt-2 inline-block text-[11px] text-brand-2">
                      {service.includedWithTime
                        ? "Входит в согласованное время"
                        : "Согласуется отдельно"}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-3 text-xs text-gold">Активных услуг по умолчанию нет.</p>
            )}
          </div>
        </details>
      </section>

      <section className={`${CARD} p-5`}>
        <div className="flex items-start gap-3">
          <RotateCcw className="mt-1 text-brand-2" size={18} aria-hidden="true" />
          <div>
            <h3 className="font-serif text-xl text-ink">Исключения для выбранных анкет</h3>
            <p className="mt-1 text-xs leading-relaxed text-ink-muted">
              Выберите одну или несколько анкет. «По умолчанию» удаляет исключение и возвращает
              общие правила.
            </p>
          </div>
        </div>
        <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
          <div className="max-h-72 space-y-2 overflow-auto rounded-xl border border-line p-3">
            <div className="sticky top-0 z-10 -mx-1 mb-2 space-y-2 bg-card pb-2">
              <label className="relative block">
                <Search
                  size={15}
                  className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-ink-muted"
                  aria-hidden="true"
                />
                <input
                  className={`${INPUT} w-full ps-9 text-sm`}
                  value={profileQuery}
                  onChange={(event) => setProfileQuery(event.target.value)}
                  placeholder="Найти анкету или город…"
                  aria-label="Найти анкету или город"
                />
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="btn-secondary min-h-9 px-3 text-xs"
                  onClick={() =>
                    setSelectedIds((ids) => [
                      ...new Set([...ids, ...filteredProfiles.map((profile) => profile.id)]),
                    ])
                  }
                  disabled={!filteredProfiles.length}
                >
                  Выбрать найденные
                </button>
                <button
                  type="button"
                  className="btn-secondary min-h-9 px-3 text-xs"
                  onClick={() => setSelectedIds([])}
                  disabled={!selectedIds.length}
                >
                  Снять выбор
                </button>
                <span className="text-xs text-ink-muted">
                  {filteredProfiles.length} из {profiles.data?.length ?? 0}
                </span>
              </div>
            </div>
            {filteredProfiles.map((profile) => {
              const checked = selectedIds.includes(profile.id);
              return (
                <label
                  key={profile.id}
                  className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2 hover:bg-paper-2"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(event) =>
                      setSelectedIds((ids) =>
                        event.target.checked
                          ? [...ids, profile.id]
                          : ids.filter((id) => id !== profile.id),
                      )
                    }
                  />
                  <span className="min-w-0 flex-1 truncate text-sm text-ink">{profile.name}</span>
                  <span className="text-xs text-ink-muted">
                    {getCity(profile.city_slug)?.ru ?? profile.city_slug}
                  </span>
                </label>
              );
            })}
            {!filteredProfiles.length && (
              <p className="px-2 py-4 text-xs leading-relaxed text-ink-muted">
                По этому запросу анкеты не найдены. Попробуйте имя или город.
              </p>
            )}
          </div>
          <div className="space-y-3">
            <div className="rounded-xl border border-gold/20 bg-brand-tint/20 p-3 text-xs leading-relaxed text-ink-muted">
              Выбрано анкет: <strong className="text-ink">{selectedIds.length}</strong>. Можно
              применить общие правила сразу ко всем выбранным или вернуть им наследование.
            </div>
            <button
              type="button"
              className="btn-primary w-full"
              disabled={syncSelected.isPending || !selectedIds.length || !current.length}
              onClick={() => syncSelected.mutate("copy")}
            >
              <Check size={16} aria-hidden="true" />
              Применить общие к выбранным
            </button>
            <button
              type="button"
              className="btn-secondary w-full"
              disabled={syncSelected.isPending || !selectedIds.length || !current.length}
              onClick={() => syncSelected.mutate("default")}
            >
              <RotateCcw size={16} aria-hidden="true" />
              Вернуть наследование
            </button>
            <label className="block text-xs text-ink-muted">
              Формат
              <select
                className={`${INPUT} mt-1 w-full`}
                value={selectedSlug}
                onChange={(event) => setSelectedSlug(event.target.value)}
              >
                <option value="">Выберите формат</option>
                {current.map((service) => (
                  <option key={service.slug} value={service.slug}>
                    {service.title.ru}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs text-ink-muted">
              Для выбранных анкет
              <select
                className={`${INPUT} mt-1 w-full`}
                value={overrideMode}
                onChange={(event) => setOverrideMode(event.target.value as OverrideMode)}
              >
                <option value="default">Вернуть общие правила</option>
                <option value="include">Включить</option>
                <option value="exclude">Исключить</option>
              </select>
            </label>
            <button
              type="button"
              className="btn-secondary w-full"
              disabled={apply.isPending || !selectedIds.length || !selectedSlug}
              onClick={() => apply.mutate()}
            >
              <Check size={16} aria-hidden="true" />
              {apply.isPending ? "Применяем…" : "Применить исключение"}
            </button>
            {selectedProfile && effective.data?.[selectedProfile] && (
              <div className="rounded-xl border border-line bg-card p-3 text-xs leading-relaxed text-ink-muted">
                <p className="font-medium text-ink">Итог для выбранной анкеты</p>
                <p className="mt-1">
                  {(effective.data[selectedProfile] as EffectiveProfileService[]).length
                    ? (effective.data[selectedProfile] as EffectiveProfileService[])
                        .map(previewCopy)
                        .join(", ")
                    : "нет форматов"}
                </p>
              </div>
            )}
            {selectedIds.length > 1 && effective.data && (
              <div className="rounded-xl border border-line bg-card p-3 text-xs leading-relaxed text-ink-muted">
                <p className="font-medium text-ink">Предпросмотр выбранных анкет</p>
                <p className="mt-1">
                  Услуги показаны по каждой анкете отдельно ({selectedIds.length} шт.). Разный
                  состав означает override, а не дубликаты каталога.
                </p>
                <div className="mt-2 space-y-1">
                  {selectedIds.map((profileId) => {
                    const services =
                      (effective.data[profileId] as EffectiveProfileService[] | undefined) ?? [];
                    const profile = profiles.data?.find((item) => item.id === profileId);
                    return (
                      <p key={profileId}>
                        <span className="font-medium text-ink">{profile?.name ?? profileId}:</span>{" "}
                        {services.map(previewCopy).join(", ") || "нет форматов"}
                      </p>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
        {enabledDefaults.length === 0 && (
          <p className="mt-4 text-xs text-gold">
            Все общие форматы выключены. Новые анкеты ничего не унаследуют.
          </p>
        )}
      </section>
    </div>
  );
}
