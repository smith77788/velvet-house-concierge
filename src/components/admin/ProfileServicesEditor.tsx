import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Check, ChevronDown, ChevronUp, Pencil, Plus, RotateCcw, Trash2 } from "lucide-react";
import {
  adminAddProfileService,
  adminApplyProfileServiceOverrides,
  adminDeleteProfileService,
  adminListEffectiveProfileServices,
  adminListServiceCatalog,
  adminReorderProfileServices,
  adminSetProfileServiceCopy,
  adminUpdateProfileService,
  type AdminServiceDefinition,
} from "@/lib/admin.server";
import { errorText } from "@/lib/error-text";
import { getInitData } from "@/lib/telegram";
import { toast } from "@/lib/toast";
import type { EffectiveProfileService } from "@/lib/profile-services";
import { INPUT } from "./ui";

/**
 * The services of one profile, in the profile editor. The chips switch each
 * service on or off for this model (a tap saves at once; a service left at the
 * shared default carries no rule of its own, so later edits still reach it).
 * The «Управление услугами» panel below gives the full set of actions on the
 * shared list — rename, description, format, order, delete, add — plus a name
 * and description just for this model.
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
  const [manage, setManage] = useState(false);
  const [editSlug, setEditSlug] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  // New services go to every profile by default — the agency's expectation
  // is a shared list, so a one-model service is the opt-in, not the reverse.
  const [forAll, setForAll] = useState(true);
  const [separate, setSeparate] = useState(false);

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ["admin-service-catalog"] });
    void qc.invalidateQueries({ queryKey: ["admin-effective-services"] });
  };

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
      invalidate();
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

  const update = useMutation({
    mutationFn: (vars: {
      slug: string;
      title?: string;
      description?: string;
      includedWithTime?: boolean;
      enabled?: boolean;
    }) => adminUpdateProfileService({ data: { initData: getInitData(), ...vars } }),
    onSuccess: () => {
      invalidate();
      toast.success("Сохранено");
    },
    onError: (e) => toast.error(errorText(e, "Не удалось сохранить")),
  });
  const remove = useMutation({
    mutationFn: (slug: string) =>
      adminDeleteProfileService({ data: { initData: getInitData(), slug } }),
    onSuccess: () => {
      invalidate();
      setEditSlug(null);
      toast.success("Услуга удалена у всех моделей");
    },
    onError: (e) => toast.error(errorText(e, "Не удалось удалить")),
  });
  const reorder = useMutation({
    mutationFn: (slugs: string[]) =>
      adminReorderProfileServices({ data: { initData: getInitData(), slugs } }),
    onSuccess: () => invalidate(),
    onError: (e) => toast.error(errorText(e, "Не удалось изменить порядок")),
  });
  const setCopy = useMutation({
    mutationFn: (vars: { slug: string; title?: string; description?: string }) =>
      adminSetProfileServiceCopy({ data: { initData: getInitData(), profileId, ...vars } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["admin-effective-services"] });
      toast.success("Своё название для этой анкеты сохранено");
    },
    onError: (e) => toast.error(errorText(e, "Не удалось сохранить")),
  });

  if (catalog.isLoading || effective.isLoading)
    return <p className="text-sm text-ink-muted">Загрузка…</p>;
  if (catalog.isError || effective.isError)
    return <p className="text-sm text-rose-300">{errorText(catalog.error ?? effective.error)}</p>;

  const list = (effective.data?.[profileId] as EffectiveProfileService[] | undefined) ?? [];
  const on = new Set(list.map((s) => s.slug));
  const effBySlug = new Map(list.map((s) => [s.slug, s]));
  const services = catalog.data ?? [];
  const ordered = [...services].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.slug.localeCompare(b.slug),
  );
  const own = services.filter((s) => on.has(s.slug) !== s.enabled);
  const busy =
    apply.isPending ||
    update.isPending ||
    remove.isPending ||
    reorder.isPending ||
    setCopy.isPending;

  const toggle = (s: AdminServiceDefinition) => {
    const want = !on.has(s.slug);
    const mode = want === s.enabled ? "default" : want ? "include" : "exclude";
    apply.mutate([{ slug: s.slug, mode }]);
  };

  const move = (index: number, dir: -1 | 1) => {
    const j = index + dir;
    if (j < 0 || j >= ordered.length) return;
    const slugs = ordered.map((s) => s.slug);
    [slugs[index], slugs[j]] = [slugs[j], slugs[index]];
    reorder.mutate(slugs);
  };

  const group = (heading: string, items: AdminServiceDefinition[]) =>
    items.length > 0 && (
      <div className="space-y-2">
        <p className="text-[0.8125rem] font-medium text-ink-2">{heading}</p>
        <div className="flex flex-wrap gap-2">
          {items.map((s) => {
            const active = on.has(s.slug);
            const differs = active !== s.enabled;
            const label = effBySlug.get(s.slug)?.title.ru ?? s.title.ru;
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
                {label}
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

  const pill = (active: boolean, label: string, onChange: (next: boolean) => void) => (
    <button
      type="button"
      aria-pressed={active}
      disabled={busy}
      onClick={() => onChange(!active)}
      className={`inline-flex items-center gap-1.5 min-h-9 px-3 rounded-full border text-[0.75rem] transition-colors disabled:opacity-60 ${
        active ? "border-gold-line bg-brand-tint text-brand-2" : "border-line text-ink-muted"
      }`}
    >
      {active && <Check size={13} aria-hidden="true" />}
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
        {pill(forAll, forAll ? "У всех моделей" : "Только у этой модели", setForAll)}
        {pill(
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
      onClick={() => {
        setAdding(true);
        setManage(true);
      }}
      className="inline-flex items-center gap-1.5 min-h-10 px-3.5 rounded-full border border-dashed border-gold-line text-[0.8125rem] text-brand-2"
    >
      <Plus size={14} aria-hidden="true" /> Своя услуга
    </button>
  );

  const manageRow = (s: AdminServiceDefinition, index: number) => {
    const open = editSlug === s.slug;
    const eff = effBySlug.get(s.slug);
    const custom = eff && eff.source === "profile" && eff.title.ru !== s.title.ru;
    return (
      <article key={s.slug} className="rounded-2xl border border-line p-3">
        <div className="flex items-start gap-2">
          <div className="flex shrink-0 flex-col">
            <button
              type="button"
              aria-label="Выше"
              disabled={index === 0 || busy}
              onClick={() => move(index, -1)}
              className="grid h-6 w-6 place-items-center text-ink-muted disabled:opacity-25"
            >
              <ChevronUp size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="Ниже"
              disabled={index === ordered.length - 1 || busy}
              onClick={() => move(index, 1)}
              className="grid h-6 w-6 place-items-center text-ink-muted disabled:opacity-25"
            >
              <ChevronDown size={16} aria-hidden="true" />
            </button>
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <p className="truncate text-[0.875rem] text-ink">{s.title.ru}</p>
              <button
                type="button"
                aria-label="Изменить"
                disabled={busy}
                onClick={() => setEditSlug(open ? null : s.slug)}
                className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-line text-ink-2 disabled:opacity-50"
              >
                <Pencil size={14} aria-hidden="true" />
              </button>
            </div>
            <p className="mt-0.5 text-[0.75rem] text-ink-muted">
              {s.enabled ? "У всех моделей" : "Только где включена"} ·{" "}
              {s.includedWithTime ? "входит во встречу" : "отдельно"}
              {custom && " · своё название в этой анкете"}
            </p>
            {open && (
              <EditPanel
                service={s}
                custom={eff && eff.source === "profile" ? eff : null}
                busy={busy}
                onSave={(patch) => update.mutate({ slug: s.slug, ...patch })}
                onDelete={() => {
                  if (confirm(`Удалить услугу «${s.title.ru}» у всех моделей?`))
                    remove.mutate(s.slug);
                }}
                onSaveCopy={(copy) => setCopy.mutate({ slug: s.slug, ...copy })}
              />
            )}
          </div>
        </div>
      </article>
    );
  };

  return (
    <div className="space-y-4">
      {services.length > 0 ? (
        <>
          {group(
            "Входит во время встречи",
            ordered.filter((s) => s.includedWithTime),
          )}
          {group(
            "Отдельно, по договорённости",
            ordered.filter((s) => !s.includedWithTime),
          )}
          <p className="text-[0.75rem] text-ink-muted leading-relaxed">
            Отмеченные услуги гость видит в анкете. Точка на услуге — для этой модели настроено не
            так, как у всех. Полное управление списком — в «Управлении услугами» ниже.
          </p>
        </>
      ) : (
        <p className="text-sm text-ink-muted">Список услуг пуст. Добавьте первую услугу.</p>
      )}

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

      <div className="rounded-2xl border border-line">
        <button
          type="button"
          onClick={() => setManage((v) => !v)}
          className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left"
        >
          <span className="text-[0.8125rem] font-medium text-ink">Управление услугами</span>
          {manage ? (
            <ChevronUp size={16} className="text-ink-muted" aria-hidden="true" />
          ) : (
            <ChevronDown size={16} className="text-ink-muted" aria-hidden="true" />
          )}
        </button>
        {manage && (
          <div className="space-y-2 border-t border-line p-3">
            <p className="text-[0.75rem] leading-relaxed text-ink-muted">
              Названия, описания, формат, порядок и удаление меняются для всех моделей. «Своё
              название» внутри услуги действует только для этой анкеты.
            </p>
            {ordered.map((s, i) => manageRow(s, i))}
            {addForm}
          </div>
        )}
      </div>
    </div>
  );
}

/** The expanded editor of one service: shared copy, format, delete, own copy. */
function EditPanel({
  service,
  custom,
  busy,
  onSave,
  onDelete,
  onSaveCopy,
}: {
  service: AdminServiceDefinition;
  custom: EffectiveProfileService | null;
  busy: boolean;
  onSave: (patch: {
    title?: string;
    description?: string;
    includedWithTime?: boolean;
    enabled?: boolean;
  }) => void;
  onDelete: () => void;
  onSaveCopy: (copy: { title?: string; description?: string }) => void;
}) {
  const [title, setTitle] = useState(service.title.ru);
  const [description, setDescription] = useState(service.description.ru);
  const [copyTitle, setCopyTitle] = useState(
    custom && custom.title.ru !== service.title.ru ? custom.title.ru : "",
  );
  const [copyDesc, setCopyDesc] = useState(
    custom && custom.description.ru !== service.description.ru ? custom.description.ru : "",
  );

  return (
    <div className="mt-3 space-y-3 rounded-xl border border-line bg-paper/40 p-3">
      <div className="space-y-2">
        <p className="text-[0.75rem] font-medium text-ink-2">Для всех моделей</p>
        <input
          className={`${INPUT} w-full`}
          value={title}
          maxLength={140}
          aria-label="Название услуги"
          onChange={(e) => setTitle(e.target.value)}
        />
        <textarea
          className={`${INPUT} min-h-14 w-full resize-y`}
          value={description}
          maxLength={500}
          placeholder="Описание для гостя (необязательно)"
          aria-label="Описание услуги"
          onChange={(e) => setDescription(e.target.value)}
        />
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            aria-pressed={service.includedWithTime}
            disabled={busy}
            onClick={() => onSave({ includedWithTime: !service.includedWithTime })}
            className={`inline-flex items-center gap-1.5 min-h-9 px-3 rounded-full border text-[0.75rem] disabled:opacity-60 ${
              service.includedWithTime
                ? "border-gold-line bg-brand-tint text-brand-2"
                : "border-line text-ink-muted"
            }`}
          >
            {service.includedWithTime ? "Входит во встречу" : "Отдельно, по договорённости"}
          </button>
          <button
            type="button"
            aria-pressed={service.enabled}
            disabled={busy}
            onClick={() => onSave({ enabled: !service.enabled })}
            className={`inline-flex items-center gap-1.5 min-h-9 px-3 rounded-full border text-[0.75rem] disabled:opacity-60 ${
              service.enabled
                ? "border-gold-line bg-brand-tint text-brand-2"
                : "border-line text-ink-muted"
            }`}
          >
            {service.enabled ? "Включена у всех по умолчанию" : "Выключена по умолчанию"}
          </button>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            className="btn-secondary"
            disabled={busy || !title.trim()}
            onClick={() => onSave({ title: title.trim(), description: description.trim() })}
          >
            Сохранить
          </button>
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded-full border border-rose-300/50 px-3.5 text-[0.8125rem] text-rose-300 disabled:opacity-50"
            disabled={busy}
            onClick={onDelete}
          >
            <Trash2 size={14} aria-hidden="true" /> Удалить
          </button>
        </div>
      </div>

      <div className="space-y-2 border-t border-line pt-3">
        <p className="text-[0.75rem] font-medium text-ink-2">Только для этой анкеты</p>
        <input
          className={`${INPUT} w-full`}
          value={copyTitle}
          maxLength={140}
          placeholder={`Своё название (по умолчанию «${service.title.ru}»)`}
          aria-label="Своё название для этой анкеты"
          onChange={(e) => setCopyTitle(e.target.value)}
        />
        <textarea
          className={`${INPUT} min-h-14 w-full resize-y`}
          value={copyDesc}
          maxLength={500}
          placeholder="Своё описание для этой анкеты (необязательно)"
          aria-label="Своё описание для этой анкеты"
          onChange={(e) => setCopyDesc(e.target.value)}
        />
        <button
          type="button"
          className="btn-secondary"
          disabled={busy}
          onClick={() => onSaveCopy({ title: copyTitle.trim(), description: copyDesc.trim() })}
        >
          Сохранить для этой анкеты
        </button>
      </div>
    </div>
  );
}
