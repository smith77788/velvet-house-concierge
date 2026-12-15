// "География" tab: the owner adds a country or a city in a few seconds. Only the
// Russian name and the country are required; Latin name, page address and
// descriptions are filled in automatically and can be corrected later.
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/lib/toast";
import {
  ChevronDown,
  ExternalLink,
  ImagePlus,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { getCity, COUNTRIES, DEFAULT_CITY_IMAGE, isBuiltinCity } from "@/lib/cities";
import { photoSrc } from "@/lib/image";
import { cityFromDraft, defaultRuIn, geographyGroups } from "@/lib/geography";
import {
  adminDeleteCity,
  adminDeleteCountry,
  adminRenameCountry,
  adminSaveCity,
  adminSetCityCover,
} from "@/lib/geography.server";
import { confirmAction, getInitData, haptic } from "@/lib/telegram";
import { errorText } from "@/lib/error-text";
import { Badge, CARD, Empty, Field, INPUT, Section } from "./ui";
import { useAdminGeography } from "./use-admin-geography";

const NEW_COUNTRY = "__new__";
const TIMEZONES = [
  "GMT-5",
  "GMT-3",
  "GMT+0",
  "GMT+1",
  "GMT+2",
  "GMT+3",
  "GMT+4",
  "GMT+5",
  "GMT+5:30",
  "GMT+6",
  "GMT+7",
  "GMT+8",
  "GMT+9",
  "GMT+10",
];

function useGeoRefresh() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ["admin-geo"] });
    void qc.invalidateQueries({ queryKey: ["admin-profiles"] });
  };
}

type Draft = {
  ru: string;
  country: string;
  newCountryRu: string;
  newCountryEn: string;
  en: string;
  ruIn: string;
  timezone: string;
  introRu: string;
  introEn: string;
};

const emptyDraft = (country: string): Draft => ({
  ru: "",
  country,
  newCountryRu: "",
  newCountryEn: "",
  en: "",
  ruIn: "",
  timezone: "",
  introRu: "",
  introEn: "",
});

/**
 * Add (or edit) a city. `compact` is the inline version inside the profile
 * form: name + country only.
 */
export function CityForm({
  editSlug,
  compact = false,
  onDone,
  onCancel,
}: {
  editSlug?: string;
  compact?: boolean;
  onDone?: (slug: string) => void;
  onCancel?: () => void;
}) {
  const refresh = useGeoRefresh();
  const editing = editSlug ? getCity(editSlug) : undefined;
  const firstCountry = Object.keys(COUNTRIES)[0] ?? NEW_COUNTRY;
  const [d, setD] = useState<Draft>(() =>
    editing
      ? {
          ...emptyDraft(editing.country),
          ru: editing.ru,
          en: editing.en,
          ruIn: editing.ruIn,
          timezone: editing.timezone,
          introRu: editing.introRu,
          introEn: editing.introEn,
        }
      : emptyDraft(firstCountry),
  );
  const [more, setMore] = useState(!!editing);
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));
  const isNewCountry = d.country === NEW_COUNTRY;
  const preview = cityFromDraft({ ru: d.ru || "Город", en: d.en, ruIn: d.ruIn, country: "" });

  const save = useMutation({
    mutationFn: () =>
      adminSaveCity({
        data: {
          initData: getInitData(),
          editSlug,
          city: {
            ru: d.ru,
            en: d.en || undefined,
            ruIn: d.ruIn || undefined,
            timezone: d.timezone || undefined,
            introRu: d.introRu || undefined,
            introEn: d.introEn || undefined,
            country: isNewCountry ? undefined : d.country,
          },
          newCountry: isNewCountry
            ? { ru: d.newCountryRu, en: d.newCountryEn || undefined }
            : undefined,
        },
      }),
    onSuccess: async (r) => {
      haptic.success?.();
      toast.success(editSlug ? "Город сохранён" : `Город «${d.ru.trim()}» добавлен на сайт`);
      refresh();
      if (!editSlug) setD(emptyDraft(r.country));
      onDone?.(r.slug);
    },
    onError: (e: unknown) => toast.error(errorText(e)),
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!d.ru.trim()) return toast.error("Напишите название города");
    if (isNewCountry && !d.newCountryRu.trim()) return toast.error("Напишите название страны");
    haptic.tap();
    save.mutate();
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Город">
          <input
            className={INPUT}
            value={d.ru}
            onChange={(e) => set({ ru: e.target.value })}
            placeholder="Например, Стамбул"
            autoFocus={!editing}
            maxLength={80}
          />
        </Field>
        <Field label="Страна">
          <select
            className={INPUT}
            value={d.country}
            onChange={(e) => set({ country: e.target.value })}
            disabled={!!editing}
          >
            {Object.entries(COUNTRIES).map(([code, c]) => (
              <option key={code} value={code}>
                {c.ru}
              </option>
            ))}
            <option value={NEW_COUNTRY}>+ Новая страна…</option>
          </select>
        </Field>
      </div>

      {isNewCountry && (
        <div className="grid gap-3 sm:grid-cols-2 rounded-xl border border-gold-line bg-brand-tint p-3">
          <Field label="Новая страна">
            <input
              className={INPUT}
              value={d.newCountryRu}
              onChange={(e) => set({ newCountryRu: e.target.value })}
              placeholder="Например, Турция"
              maxLength={80}
            />
          </Field>
          <Field label="По-английски" hint="Можно не заполнять — подставим сами">
            <input
              className={INPUT}
              value={d.newCountryEn}
              onChange={(e) => set({ newCountryEn: e.target.value })}
              placeholder="Turkey"
              maxLength={80}
            />
          </Field>
        </div>
      )}

      {!compact && (
        <>
          <button
            type="button"
            onClick={() => setMore((v) => !v)}
            className="inline-flex items-center gap-1.5 text-[0.8125rem] text-ink-muted hover:text-ink"
            aria-expanded={more}
          >
            <ChevronDown
              className={`w-4 h-4 transition-transform ${more ? "rotate-180" : ""}`}
              aria-hidden="true"
            />
            Дополнительно: английское название, описание, часовой пояс
          </button>
          {more && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Название по-английски">
                <input
                  className={INPUT}
                  value={d.en}
                  onChange={(e) => set({ en: e.target.value })}
                  placeholder={preview.en}
                  maxLength={80}
                />
              </Field>
              <Field label="Как в заголовке: «Сопровождение …»">
                <input
                  className={INPUT}
                  value={d.ruIn}
                  onChange={(e) => set({ ruIn: e.target.value })}
                  placeholder={d.ru ? defaultRuIn(d.ru) : "в Стамбуле"}
                  maxLength={80}
                />
              </Field>
              <Field label="Часовой пояс">
                <select
                  className={INPUT}
                  value={d.timezone}
                  onChange={(e) => set({ timezone: e.target.value })}
                >
                  <option value="">Не указан</option>
                  {[...new Set([...TIMEZONES, d.timezone].filter(Boolean))].map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </select>
              </Field>
              <div className="hidden sm:block" />
              <Field label="Описание города (рус.)" className="sm:col-span-2">
                <textarea
                  className={INPUT}
                  rows={2}
                  value={d.introRu}
                  onChange={(e) => set({ introRu: e.target.value })}
                  placeholder={preview.introRu}
                  maxLength={600}
                />
              </Field>
              <Field label="Описание города (англ.)" className="sm:col-span-2">
                <textarea
                  className={INPUT}
                  rows={2}
                  value={d.introEn}
                  onChange={(e) => set({ introEn: e.target.value })}
                  placeholder={preview.introEn}
                  maxLength={600}
                />
              </Field>
            </div>
          )}
        </>
      )}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button type="submit" disabled={save.isPending} className="btn-primary btn-compact">
          <Plus className="w-4 h-4" aria-hidden="true" />
          {save.isPending ? "Сохраняю…" : editSlug ? "Сохранить" : "Добавить город"}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel} className="btn-secondary btn-compact">
            <X className="w-4 h-4" aria-hidden="true" /> Отмена
          </button>
        )}
        {!editSlug && d.ru.trim() && (
          <span className="text-[0.75rem] text-ink-muted">
            Страница: /cities/{preview.slug || "…"}
          </span>
        )}
      </div>
    </form>
  );
}

export function GeographyPanel({ owner }: { owner: boolean }) {
  const { data, isLoading, isError, refetch } = useAdminGeography();
  const refresh = useGeoRefresh();
  const [editCity, setEditCity] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ code: string; ru: string } | null>(null);

  const delCity = useMutation({
    mutationFn: (slug: string) => adminDeleteCity({ data: { initData: getInitData(), slug } }),
    onSuccess: () => {
      toast.success("Город удалён");
      refresh();
    },
    onError: (e: unknown) => toast.error(errorText(e)),
  });
  const delCountry = useMutation({
    mutationFn: (code: string) => adminDeleteCountry({ data: { initData: getInitData(), code } }),
    onSuccess: () => {
      toast.success("Страна удалена");
      refresh();
    },
    onError: (e: unknown) => toast.error(errorText(e)),
  });
  const rename = useMutation({
    mutationFn: (v: { code: string; ru: string }) =>
      adminRenameCountry({ data: { initData: getInitData(), ...v } }),
    onSuccess: () => {
      toast.success("Сохранено");
      setRenaming(null);
      refresh();
    },
    onError: (e: unknown) => toast.error(errorText(e)),
  });

  const counts = data?.counts ?? {};
  const live = data?.live ?? {};
  // Recomputed from CITIES, which the query above keeps current.
  const groups = geographyGroups();

  return (
    <div className="space-y-4">
      <Section
        title="Добавить город"
        hint="Достаточно названия и страны. Город сразу появится в каталоге, на сайте, в Mini App и в боте. Картинка слева от города в списке ниже — его обложка в блоке «Выберите город» на главной: нажмите на неё, чтобы загрузить своё фото города."
      >
        <CityForm />
      </Section>

      {isError && (
        <Empty>
          Не удалось загрузить список.{" "}
          <button className="link-line text-ink" onClick={() => void refetch()}>
            Повторить
          </button>
        </Empty>
      )}

      {isLoading ? (
        <div className={`${CARD} h-40 animate-pulse`} />
      ) : (
        groups.map((g) => (
          <section key={g.code} className={`${CARD} p-4 sm:p-5`}>
            <div className="flex flex-wrap items-center gap-2 mb-3">
              {renaming?.code === g.code ? (
                <form
                  className="flex flex-1 flex-wrap gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (renaming.ru.trim()) rename.mutate(renaming);
                  }}
                >
                  <input
                    className={`${INPUT} max-w-xs`}
                    value={renaming.ru}
                    onChange={(e) => setRenaming({ ...renaming, ru: e.target.value })}
                    autoFocus
                    maxLength={80}
                  />
                  <button className="btn-primary btn-compact" disabled={rename.isPending}>
                    Сохранить
                  </button>
                  <button
                    type="button"
                    className="btn-secondary btn-compact"
                    onClick={() => setRenaming(null)}
                  >
                    Отмена
                  </button>
                </form>
              ) : (
                <>
                  <h3 className="font-serif text-lg text-ink">{g.ru}</h3>
                  <Badge>{g.cities.length} гор.</Badge>
                  {!g.builtin && (
                    <div className="ms-auto flex gap-1.5">
                      <SmallBtn
                        label="Переименовать страну"
                        onClick={() => setRenaming({ code: g.code, ru: g.ru })}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </SmallBtn>
                      {owner && (
                        <SmallBtn
                          label="Удалить страну"
                          danger
                          onClick={() => {
                            if (g.cities.length)
                              return toast.error("Сначала удалите города этой страны");
                            void confirmAction(`Удалить страну «${g.ru}»?`).then(
                              (ok) => ok && delCountry.mutate(g.code),
                            );
                          }}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </SmallBtn>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>

            {g.cities.length === 0 ? (
              <p className="text-sm text-ink-muted">
                Городов пока нет — добавьте первый в форме выше.
              </p>
            ) : (
              <ul className="divide-y divide-line">
                {g.cities.map((c) =>
                  editCity === c.slug ? (
                    <li key={c.slug} className="py-3">
                      <CityForm
                        editSlug={c.slug}
                        onDone={() => setEditCity(null)}
                        onCancel={() => setEditCity(null)}
                      />
                    </li>
                  ) : (
                    <li key={c.slug} className="flex items-center gap-3 py-2.5">
                      <CityCover slug={c.slug} name={c.ru} image={c.image} />
                      <div className="min-w-0 flex-1">
                        <div className="text-[0.9375rem] text-ink truncate">{c.ru}</div>
                        <div className="text-[0.75rem] text-ink-muted">
                          {live[c.slug]
                            ? `на сайте: ${live[c.slug]}`
                            : counts[c.slug]
                              ? `${counts[c.slug]} анк., на сайте нет`
                              : "анкет нет"}
                          {c.builtin && " · встроенный"}
                        </div>
                        {!live[c.slug] && (
                          <div className="mt-1">
                            <Badge tone="warn">Гость увидит пустую страницу</Badge>
                          </div>
                        )}
                      </div>
                      <a
                        href={`/cities/${c.slug}`}
                        target="_blank"
                        rel="noreferrer"
                        className="w-9 h-9 grid place-items-center rounded-full border border-line text-ink-muted hover:text-brand hover:border-gold-line"
                        aria-label={`Открыть страницу города ${c.ru}`}
                        title="Открыть страницу города"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                      {!c.builtin && (
                        <>
                          <SmallBtn label="Изменить" onClick={() => setEditCity(c.slug)}>
                            <Pencil className="w-3.5 h-3.5" />
                          </SmallBtn>
                          {owner && (
                            <SmallBtn
                              label="Удалить город"
                              danger
                              onClick={() => {
                                if (counts[c.slug])
                                  return toast.error(
                                    `В городе ${counts[c.slug]} анк. — сначала перенесите их`,
                                  );
                                void confirmAction(`Удалить город «${c.ru}»?`).then(
                                  (ok) => ok && delCity.mutate(c.slug),
                                );
                              }}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </SmallBtn>
                          )}
                        </>
                      )}
                    </li>
                  ),
                )}
              </ul>
            )}
          </section>
        ))
      )}
    </div>
  );
}

/** Is this the built-in illustration (or the shared one), not the owner's photo? */
const isIllustration = (slug: string, image: string) =>
  image === DEFAULT_CITY_IMAGE || (isBuiltinCity(slug) && image === `/cities/${slug}.svg`);

const readAsDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

/**
 * The picture on the city's card on the home page. Tap to upload the
 * owner's photo of the city; the arrow puts the built-in illustration back.
 */
function CityCover({ slug, name, image }: { slug: string; name: string; image: string }) {
  const refresh = useGeoRefresh();
  const own = !isIllustration(slug, image);
  const set = useMutation({
    mutationFn: async (file: File | null) => {
      if (file && file.size > 20 * 1024 * 1024) throw new Error("Фото больше 20 МБ");
      const dataUrl = file ? await readAsDataUrl(file) : undefined;
      return adminSetCityCover({ data: { initData: getInitData(), slug, dataUrl } });
    },
    onSuccess: (_r, file) => {
      toast.success(file ? "Обложка города обновлена" : "Вернули фирменную иллюстрацию");
      refresh();
    },
    onError: (e: unknown) => toast.error(errorText(e)),
  });
  return (
    <div className="relative shrink-0">
      <label
        className={`block w-12 h-15 overflow-hidden rounded-lg border border-line cursor-pointer hover:border-gold-line ${
          set.isPending ? "opacity-50 animate-pulse" : ""
        }`}
        title={`Обложка города «${name}» на главной: нажмите, чтобы загрузить своё фото`}
      >
        <img
          src={photoSrc(image, 360)}
          alt={`Обложка: ${name}`}
          className="w-full h-full object-cover"
          loading="lazy"
        />
        <span className="absolute bottom-0.5 end-0.5 grid place-items-center w-5 h-5 rounded-full bg-black/60 text-brand">
          <ImagePlus className="w-3 h-3" aria-hidden="true" />
        </span>
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="sr-only"
          disabled={set.isPending}
          aria-label={`Загрузить обложку города «${name}»`}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) set.mutate(file);
          }}
        />
      </label>
      {own && (
        <button
          type="button"
          className="absolute -top-1.5 -end-1.5 grid place-items-center w-5 h-5 rounded-full border border-line bg-card text-ink-muted hover:text-brand"
          aria-label={`Вернуть иллюстрацию города «${name}»`}
          title="Вернуть фирменную иллюстрацию"
          disabled={set.isPending}
          onClick={() =>
            void confirmAction(`Убрать своё фото и вернуть иллюстрацию «${name}»?`).then(
              (ok) => ok && set.mutate(null),
            )
          }
        >
          <RotateCcw className="w-3 h-3" />
        </button>
      )}
    </div>
  );
}

function SmallBtn({
  label,
  onClick,
  danger,
  children,
}: {
  label: string;
  onClick: () => void;
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={() => {
        haptic.tap();
        onClick();
      }}
      aria-label={label}
      title={label}
      className={`w-9 h-9 grid place-items-center rounded-full border border-line transition-colors ${
        danger
          ? "text-ink-muted hover:text-rose-300 hover:border-rose-300/40"
          : "text-ink-muted hover:text-brand hover:border-gold-line"
      }`}
    >
      {children}
    </button>
  );
}
