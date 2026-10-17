import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Copy, Gift, Link2 } from "lucide-react";
import { toast } from "sonner";
import { adminCreateCuratedCollection } from "@/lib/curated-collections.server";
import { getInitData } from "@/lib/telegram";
import { CITIES } from "@/lib/cities";
import { CARD, Field, INPUT, Section } from "./ui";

export function CuratedDropsPanel() {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [scope, setScope] = useState("manual");
  const [expiresAt, setExpiresAt] = useState(() =>
    new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 16),
  );
  const [profileIds, setProfileIds] = useState("");
  const [link, setLink] = useState("");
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
      toast.success("Приватная подборка создана");
    },
    onError: (error: unknown) =>
      toast.error(error instanceof Error ? error.message : "Не удалось создать подборку"),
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
        hint="Ссылка содержит случайный одноразовый токен, срок действия ограничен 90 днями. Публикуются только уже опубликованные анкеты."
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
            Токен не хранится в интерфейсе повторно — сохраните ссылку в защищённом чате.
          </p>
        </section>
      )}
    </div>
  );
}
