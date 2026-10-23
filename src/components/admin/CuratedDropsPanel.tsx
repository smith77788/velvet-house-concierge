import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Gift, Link2, ShieldOff } from "lucide-react";
import { toast } from "@/lib/toast";
import {
  adminCreateCuratedCollection,
  adminGrantCuratedCollection,
  adminListCuratedCollections,
  adminRevokeCuratedCollection,
} from "@/lib/curated-collections.server";
import { getInitData } from "@/lib/telegram";
import { CITIES } from "@/lib/cities";
import { CARD, Field, INPUT, Section } from "./ui";

export function CuratedDropsPanel() {
  const qc = useQueryClient();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [scope, setScope] = useState("manual");
  const [expiresAt, setExpiresAt] = useState(() =>
    new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 16),
  );
  const [profileIds, setProfileIds] = useState("");
  const [link, setLink] = useState("");
  const [collectionId, setCollectionId] = useState("");
  const [grantUserId, setGrantUserId] = useState("");
  const [grantExpiresAt, setGrantExpiresAt] = useState(() =>
    new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 16),
  );
  const collections = useQuery({
    queryKey: ["admin-curated-collections"],
    queryFn: () => adminListCuratedCollections({ data: { initData: getInitData() } }),
  });
  const create = useMutation({
    mutationFn: () =>
      adminCreateCuratedCollection({
        data: {
          initData: getInitData(),
          title,
          description,
          scope,
          expiresAt: new Date(expiresAt).toISOString(),
          profileIds: profileIds
            .split(/[\s,]+/)
            .map((id) => id.trim())
            .filter(Boolean),
        },
      }),
    onSuccess: (result) => {
      const url = `${window.location.origin}/drop?token=${encodeURIComponent(result.token)}`;
      setLink(url);
      setCollectionId(result.collection.id);
      void qc.invalidateQueries({ queryKey: ["admin-curated-collections"] });
      toast.success("Приватная подборка создана");
    },
    onError: (error: unknown) =>
      toast.error(error instanceof Error ? error.message : "Не удалось создать подборку"),
  });
  const grant = useMutation({
    mutationFn: () =>
      adminGrantCuratedCollection({
        data: {
          initData: getInitData(),
          collectionId,
          userId: Number(grantUserId),
          expiresAt: new Date(grantExpiresAt).toISOString(),
        },
      }),
    onSuccess: () => {
      setGrantUserId("");
      toast.success("Доступ выдан");
    },
    onError: (error: unknown) =>
      toast.error(error instanceof Error ? error.message : "Не удалось выдать доступ"),
  });
  const revoke = useMutation({
    mutationFn: (id: string) =>
      adminRevokeCuratedCollection({ data: { initData: getInitData(), collectionId: id } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["admin-curated-collections"] });
      toast.success("Подборка отозвана");
    },
    onError: (error: unknown) =>
      toast.error(error instanceof Error ? error.message : "Не удалось отозвать подборку"),
  });
  const copy = async () => {
    if (!link) return;
    await navigator.clipboard?.writeText(link);
    toast.success("Ссылка скопирована");
  };
  return (
    <div className="space-y-4">
      <Section
        title="Приватные curated drops"
        hint="Ссылка содержит случайный приватный токен и действует до указанного срока, максимум 90 дней. Публикуются только уже опубликованные анкеты."
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Название">
            <input
              className={INPUT}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Подборка для вечера"
            />
          </Field>
          <Field label="Срок действия">
            <input
              className={INPUT}
              type="datetime-local"
              value={expiresAt}
              onChange={(event) => setExpiresAt(event.target.value)}
            />
          </Field>
        </div>
        <Field label="Описание">
          <textarea
            className={`${INPUT} min-h-24`}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            maxLength={500}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Доступ">
            <select
              className={INPUT}
              value={scope}
              onChange={(event) => setScope(event.target.value)}
            >
              <option value="manual">Только выданным гостям</option>
              <option value="all">Платный all-cities доступ</option>
              {CITIES.map((city) => (
                <option key={city.slug} value={city.slug}>
                  Платный доступ · {city.ru}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label="ID анкет через пробел или запятую"
            hint="UUID опубликованных анкет из раздела «Анкеты»."
          >
            <input
              className={INPUT}
              value={profileIds}
              onChange={(event) => setProfileIds(event.target.value)}
              placeholder="uuid-1, uuid-2"
            />
          </Field>
        </div>
        <button
          type="button"
          className="btn-primary mt-4"
          disabled={create.isPending || !title.trim() || !profileIds.trim()}
          onClick={() => create.mutate()}
        >
          <Gift className="h-4 w-4" aria-hidden="true" /> Создать подборку
        </button>
      </Section>
      {link && (
        <section className={`${CARD} p-4`}>
          <p className="text-sm font-medium text-ink">
            Ссылка создана — покажите её только нужному гостю
          </p>
          <div className="mt-3 flex gap-2">
            <input readOnly className={`${INPUT} min-w-0 flex-1`} value={link} />
            <button type="button" className="btn-secondary" onClick={() => void copy()}>
              <Copy className="h-4 w-4" aria-hidden="true" /> Копировать
            </button>
          </div>
          <p className="mt-2 text-xs text-ink-muted">
            <Link2 className="me-1 inline h-3.5 w-3.5" aria-hidden="true" />
            Токен не отображается повторно в панели — сохраните ссылку в защищённом чате. Отозвать
            drop можно ниже.
          </p>
        </section>
      )}
      <Section
        title="Управление доступом"
        hint="Для ручных подборок укажите Telegram ID гостя. Доступ хранится отдельно от ссылки и имеет свой срок."
      >
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Подборка">
            <select
              className={INPUT}
              value={collectionId}
              onChange={(event) => setCollectionId(event.target.value)}
            >
              <option value="">Выберите подборку</option>
              {(collections.data?.collections ?? []).map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title} · {item.status === "active" ? "активна" : "отозвана"}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Telegram ID гостя">
            <input
              className={INPUT}
              inputMode="numeric"
              value={grantUserId}
              onChange={(event) => setGrantUserId(event.target.value.replace(/\D/g, ""))}
              placeholder="123456789"
            />
          </Field>
          <Field label="Доступ до">
            <input
              className={INPUT}
              type="datetime-local"
              value={grantExpiresAt}
              onChange={(event) => setGrantExpiresAt(event.target.value)}
            />
          </Field>
        </div>
        <button
          type="button"
          className="btn-secondary mt-4"
          disabled={grant.isPending || !collectionId || !grantUserId}
          onClick={() => grant.mutate()}
        >
          Выдать доступ гостю
        </button>
        <div className="mt-5 space-y-2">
          {(collections.data?.collections ?? []).map((item) => (
            <div
              key={item.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line p-3 text-sm"
            >
              <div className="min-w-0">
                <p className="truncate font-medium text-ink">{item.title}</p>
                <p className="text-xs text-ink-muted">
                  {item.scope} · до {new Date(item.expiresAt).toLocaleString()}
                </p>
              </div>
              {item.status === "active" && (
                <button
                  type="button"
                  className="btn-ghost text-red-700"
                  disabled={revoke.isPending}
                  onClick={() => revoke.mutate(item.id)}
                >
                  <ShieldOff className="h-4 w-4" aria-hidden="true" /> Отозвать
                </button>
              )}
            </div>
          ))}
          {!collections.isLoading && (collections.data?.collections ?? []).length === 0 && (
            <p className="text-sm text-ink-muted">Подборок пока нет.</p>
          )}
        </div>
      </Section>
    </div>
  );
}
