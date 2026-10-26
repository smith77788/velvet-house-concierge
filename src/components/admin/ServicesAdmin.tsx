import { useMemo, useState } from "react";
import { errorText } from "@/lib/error-text";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Plus, RotateCcw, Save, Search, SlidersHorizontal } from "lucide-react";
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
import type { EffectiveProfileService, ServiceLocale } from "@/lib/profile-services";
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

function normalizeServiceSlug(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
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
      `${profile.name} ${profile.city_slug}`.toLocaleLowerCase().includes(query),
    );
  }, [profileQuery, profiles.data]);
  const effectiveProfileIds = useMemo(() => [...selectedIds].sort(), [selectedIds]);
  const selectedProfile = selectedIds.length === 1 ? selectedIds[0] : null;
  const effective = useQuery({
    queryKey: ["admin-effective-services", effectiveProfileIds],
    queryFn: () =>
      adminListEffectiveProfileServices({
        data: { initData: getInitData(), profileIds: effectiveProfileIds },
      }),
    enabled: effectiveProfileIds.length > 0,
  });
  const save = useMutation({
    mutationFn: () =>
      adminSaveServiceCatalog({ data: { initData: getInitData(), services: current } }),
    onSuccess: (next) => {
      setDraft(next);
      qc.setQueryData(["admin-service-catalog"], next);
      toast.success("Общие услуги сохранены. Новые анкеты получат эти правила автоматически.");
    },
    onError: (error) => toast.error(errorText(error, "Не удалось сохранить услуги")),
  });
  const apply = useMutation({
    mutationFn: () =>
      adminApplyProfileServiceOverrides({
        data: {
          initData: getInitData(),
          profileIds: selectedIds,
          changes: [{ slug: selectedSlug, mode: overrideMode }],
        },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["admin-effective-services"] });
      toast.success(`Правило применено к анкетам: ${selectedIds.length}`);
    },
    onError: (error) => toast.error(errorText(error, "Не удалось применить правило")),
  });
  const syncSelected = useMutation({
    mutationFn: (mode: "copy" | "default") =>
      adminApplyProfileServiceOverrides({
        data: {
          initData: getInitData(),
          profileIds: selectedIds,
          changes:
            mode === "default"
              ? current.map((service) => ({ slug: service.slug, mode: "default" as const }))
              : current.map((service) => ({
                  slug: service.slug,
                  mode: service.enabled ? ("include" as const) : ("exclude" as const),
                })),
        },
      }),
    onSuccess: (_result, mode) => {
      void qc.invalidateQueries({ queryKey: ["admin-effective-services"] });
      toast.success(
        mode === "default"
          ? "Анкеты снова наследуют общие правила"
          : "Текущие общие правила применены к выбранным анкетам",
      );
    },
    onError: (error) => toast.error(errorText(error, "Не удалось синхронизировать услуги")),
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
    const slug = normalizeServiceSlug(newService.slug);
    if (!/^[a-z][a-z0-9-]{1,63}$/.test(slug)) {
      toast.error("Введите идентификатор латиницей: например, airport-pickup");
      return;
    }
    if (current.some((service) => service.slug === slug)) {
      toast.error("Услуга с таким идентификатором уже есть");
      return;
    }
    if (Object.values(newService.title).some((title) => !title.trim())) {
      toast.error("Заполните название на русском, английском и арабском");
      return;
    }
    setDraft([
      ...current,
      {
        ...newService,
        slug,
        title: {
          ru: newService.title.ru.trim(),
          en: newService.title.en.trim(),
          ar: newService.title.ar.trim(),
        },
      },
    ]);
    setNewService(emptyService(Math.max(0, ...current.map((service) => service.sortOrder)) + 10));
    toast.success("Услуга добавлена в список. Нажмите «Сохранить общие правила».");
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
            <h3 className="font-serif text-xl text-ink">Общие настройки</h3>
            <p className="mt-1 text-xs text-ink-muted">
              Это правило по умолчанию для новых и не переопределённых анкет.
            </p>
          </div>
          <button
            type="button"
            className="btn-primary"
            disabled={save.isPending || !current.length}
            onClick={() => save.mutate()}
          >
            <Save size={16} aria-hidden="true" />
            {save.isPending ? "Сохраняем…" : "Сохранить общие правила"}
          </button>
        </div>
        {hasDraftChanges && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gold/20 bg-brand-tint/20 px-3 py-2 text-xs text-ink-muted">
            <span>Есть несохранённые изменения общих правил.</span>
            <button
              type="button"
              className="btn-secondary min-h-9 px-3 text-xs"
              onClick={() => setDraft(null)}
              disabled={save.isPending}
            >
              Отменить изменения
            </button>
          </div>
        )}
        <div className="mt-5 space-y-4">
          <div className="rounded-2xl border border-gold/30 bg-brand-tint/20 p-4">
            <div className="flex items-start gap-3">
              <Plus className="mt-1 shrink-0 text-brand-2" size={18} aria-hidden="true" />
              <div>
                <h4 className="font-medium text-ink">Добавить свою услугу</h4>
                <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                  Новая услуга сразу станет частью общего списка и появится в подборе после
                  сохранения. Отключите флажок ниже, если услуга должна быть только для отдельных
                  анкет.
                </p>
              </div>
            </div>
            <div className="mt-4 grid gap-3 md:grid-cols-[minmax(0,1fr)_7rem]">
              <label className="text-xs text-ink-muted">
                Идентификатор · Latin
                <input
                  className={`${INPUT} mt-1 w-full`}
                  value={newService.slug}
                  placeholder="airport-pickup"
                  onChange={(event) =>
                    setNewService((service) => ({ ...service, slug: event.target.value }))
                  }
                />
              </label>
              <label className="text-xs text-ink-muted">
                Порядок
                <input
                  className={`${INPUT} mt-1 w-full`}
                  type="number"
                  min={0}
                  value={newService.sortOrder}
                  onChange={(event) =>
                    setNewService((service) => ({
                      ...service,
                      sortOrder: Number(event.target.value) || 0,
                    }))
                  }
                />
              </label>
            </div>
            <div className="mt-3 grid gap-3 md:grid-cols-3">
              {(["ru", "en", "ar"] as const).map((locale) => (
                <label key={locale} className="text-xs text-ink-muted">
                  Название · {locale.toUpperCase()}
                  <input
                    className={`${INPUT} mt-1 w-full`}
                    value={newService.title[locale]}
                    onChange={(event) =>
                      setNewService((service) => ({
                        ...service,
                        title: { ...service.title, [locale]: event.target.value },
                      }))
                    }
                  />
                  <textarea
                    className={`${INPUT} mt-2 min-h-20 w-full resize-y`}
                    value={newService.description[locale]}
                    placeholder="Короткое описание (необязательно)"
                    onChange={(event) =>
                      setNewService((service) => ({
                        ...service,
                        description: { ...service.description, [locale]: event.target.value },
                      }))
                    }
                  />
                </label>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-2 text-sm text-ink">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={newService.enabled}
                    onChange={(event) =>
                      setNewService((service) => ({ ...service, enabled: event.target.checked }))
                    }
                  />
                  Показывать в профилях по умолчанию
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={newService.includedWithTime}
                    onChange={(event) =>
                      setNewService((service) => ({
                        ...service,
                        includedWithTime: event.target.checked,
                      }))
                    }
                  />
                  Входит в согласованное время
                </label>
              </div>
              <button type="button" className="btn-secondary" onClick={addCustomService}>
                <Plus size={16} aria-hidden="true" />
                Добавить в список
              </button>
            </div>
          </div>
          {current.map((service) => (
            <article key={service.slug} className="rounded-2xl border border-line p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-medium uppercase tracking-[0.14em] text-ink-muted">
                    {service.slug}
                  </p>
                  <label className="mt-2 flex items-center gap-2 text-sm text-ink">
                    <input
                      type="checkbox"
                      checked={service.enabled}
                      onChange={(event) => update(service.slug, { enabled: event.target.checked })}
                    />
                    Показывать в профилях по умолчанию
                  </label>
                  <label className="mt-2 flex items-center gap-2 text-sm text-ink">
                    <input
                      type="checkbox"
                      checked={service.includedWithTime}
                      onChange={(event) =>
                        update(service.slug, { includedWithTime: event.target.checked })
                      }
                    />
                    Входит в согласованное время
                  </label>
                </div>
                <label className="text-xs text-ink-muted">
                  Порядок
                  <input
                    className={`${INPUT} ms-2 w-20`}
                    type="number"
                    min={0}
                    value={service.sortOrder}
                    onChange={(event) =>
                      update(service.slug, { sortOrder: Number(event.target.value) || 0 })
                    }
                  />
                </label>
              </div>
              <div className="mt-4 grid gap-3 md:grid-cols-3">
                {(["ru", "en", "ar"] as const).map((locale) => (
                  <label key={locale} className="text-xs text-ink-muted">
                    Заголовок · {locale.toUpperCase()}
                    <input
                      className={`${INPUT} mt-1 w-full`}
                      value={service.title[locale]}
                      onChange={(event) =>
                        update(service.slug, {
                          title: { ...service.title, [locale]: event.target.value },
                        })
                      }
                    />
                    <textarea
                      className={`${INPUT} mt-2 min-h-20 w-full resize-y`}
                      value={service.description[locale]}
                      aria-label={`Описание ${service.slug} ${locale}`}
                      onChange={(event) =>
                        update(service.slug, {
                          description: { ...service.description, [locale]: event.target.value },
                        })
                      }
                    />
                  </label>
                ))}
              </div>
            </article>
          ))}
        </div>
        <div className="mt-5 rounded-2xl border border-gold/30 bg-brand-tint/20 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h4 className="font-medium text-ink">Предпросмотр итоговых услуг</h4>
              <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                Это список для новой анкеты после сохранения общих правил. При одинаковом порядке
                услуги не сливаются: вторым ключом используется идентификатор.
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
                <div key={service.slug} className="rounded-xl border border-line bg-card px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-ink">
                      {service.title[previewLocale]}
                    </span>
                    <span className="text-[11px] text-ink-muted">{service.slug}</span>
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
                  <span className="text-xs text-ink-muted">{profile.city_slug}</span>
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
