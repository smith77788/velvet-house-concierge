import { useState } from "react";
import { errorText } from "@/lib/error-text";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/lib/toast";
import {
  adminAgeDocument,
  adminPlacementDecide,
  adminPlacementOverview,
  adminReportDecide,
  type PendingListing,
} from "@/lib/listings-admin.server";
import { CITIES } from "@/lib/cities";
import { confirmAction, haptic } from "@/lib/telegram";

// Paid self-placement in the web admin: profiles waiting for moderation (with
// the 18+ document loaded on demand), open reports and recent payments. The
// decisions are the same as the buttons on the bot's admin cards.

const day = (iso: string) =>
  new Date(iso).toLocaleDateString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    timeZone: "Europe/Moscow",
  });

const cityRu = (slug: string) => CITIES.find((c) => c.slug === slug)?.ru ?? slug;

export function PlacementPanel({ initData }: { initData: () => string }) {
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: ["admin-placement"],
    queryFn: () => adminPlacementOverview({ data: { initData: initData() } }),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ["admin-placement"] });
  const onDone = (r: { ok: boolean; message: string }) => {
    (r.ok ? toast.success : toast.error)(r.message);
    refresh();
  };
  const onErr = (e: unknown) => toast.error(errorText(e));

  const decide = useMutation({
    mutationFn: (v: { id: string; action: "ok" | "free" | "rej_photo" | "rej_text" | "rej_age" }) =>
      adminPlacementDecide({ data: { initData: initData(), ...v } }),
    onSuccess: onDone,
    onError: onErr,
  });
  const report = useMutation({
    mutationFn: (v: { id: string; action: "back" | "hide" | "keep" | "delete" }) =>
      adminReportDecide({ data: { initData: initData(), ...v } }),
    onSuccess: onDone,
    onError: onErr,
  });

  if (isLoading) return <div className="text-ivory/50 text-sm py-8">Загрузка…</div>;
  if (error) return <div className="text-sm text-red-400 py-8">Не удалось загрузить раздел.</div>;
  if (!data?.dbReady || !data.stats)
    return <div className="text-sm text-ivory/60 py-8">База данных не подключена.</div>;

  const s = data.stats;
  const busy = decide.isPending || report.isPending;

  return (
    <div className="space-y-10">
      <div className="grid grid-cols-3 gap-2">
        <Stat label="На модерации" value={s.pending} accent={s.pending > 0} />
        <Stat label="Жалоб" value={s.openReports} accent={s.openReports > 0} />
        <Stat label="Получено ⭐" value={s.paidStars} />
        <Stat label="Опубликовано" value={s.live} />
        <Stat label="В топе" value={s.inTop} />
        <Stat label="Авторов" value={s.partners} />
      </div>

      <section>
        <h2 className="serif text-xl text-ivory mb-3">Модерация</h2>
        {data.pending.length === 0 ? (
          <p className="text-sm text-ivory/60">Новых анкет на проверке нет.</p>
        ) : (
          <div className="space-y-4">
            {data.pending.map((l) => (
              <PendingCard
                key={l.id}
                l={l}
                busy={busy}
                initData={initData}
                onDecide={(action) => {
                  haptic.tap();
                  if (!action.startsWith("rej")) return decide.mutate({ id: l.id, action });
                  void confirmAction("Отклонить анкету?").then(
                    (ok) => ok && decide.mutate({ id: l.id, action }),
                  );
                }}
              />
            ))}
          </div>
        )}
      </section>

      <section>
        <h2 className="serif text-xl text-ivory mb-1">Жалобы</h2>
        <p className="text-[12px] text-ivory/60 mb-3">
          Жалобы гостей из бота. Если у анкеты есть заявка или отметка проверки связи, жалоба также
          видна во вкладке «Доверие»: там снимается отметка, здесь решается судьба анкеты.
        </p>
        {data.reports.length === 0 ? (
          <p className="text-sm text-ivory/60">Открытых жалоб нет.</p>
        ) : (
          <div className="space-y-3">
            {data.reports.map((r) => (
              <div key={r.profileId} className="rounded-xl border border-line p-4">
                <p className="text-ivory">
                  {r.name}, {r.age}{" "}
                  <span className="text-[12px] text-ivory/50">
                    · {r.hidden ? "скрыта" : "видна"} · жалоб: {r.count} · {day(r.lastAt)}
                  </span>
                </p>
                <ul className="mt-2 text-[13px] text-amber-300/90 list-disc pl-5">
                  {r.reasons.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
                <div className="mt-3 flex flex-wrap gap-2">
                  {r.hidden ? (
                    <Btn
                      disabled={busy}
                      onClick={() => report.mutate({ id: r.profileId, action: "back" })}
                    >
                      ↩︎ Жалоба ложная, вернуть
                    </Btn>
                  ) : (
                    <Btn
                      disabled={busy}
                      onClick={() => report.mutate({ id: r.profileId, action: "hide" })}
                    >
                      🙈 Скрыть
                    </Btn>
                  )}
                  <Btn
                    disabled={busy}
                    onClick={() => report.mutate({ id: r.profileId, action: "keep" })}
                  >
                    Оставить как есть
                  </Btn>
                  <Btn
                    danger
                    disabled={busy}
                    onClick={() => {
                      void confirmAction("Удалить анкету и фото навсегда?").then(
                        (ok) => ok && report.mutate({ id: r.profileId, action: "delete" }),
                      );
                    }}
                  >
                    🗑 Удалить
                  </Btn>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section>
        <h2 className="serif text-xl text-ivory mb-3">Последние оплаты</h2>
        {data.payments.length === 0 ? (
          <p className="text-sm text-ivory/60">Оплат пока нет.</p>
        ) : (
          <ul className="divide-y divide-gold/10 text-[13px]">
            {data.payments.map((p) => (
              <li key={p.chargeId} className="py-2 flex justify-between gap-3">
                <span className="text-ivory/80 min-w-0 truncate">
                  {p.refunded ? "↩︎ " : ""}
                  {day(p.at)} · {p.who} · {p.product}
                </span>
                <span className="text-gold shrink-0">{p.stars} ⭐</span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-[12px] text-ivory/50">
          Цены меняются в боте: Админ-меню → «💲 Цены размещения». Возврат: /refund &lt;код&gt;.
        </p>
      </section>
    </div>
  );
}

function PendingCard({
  l,
  busy,
  initData,
  onDecide,
}: {
  l: PendingListing;
  busy: boolean;
  initData: () => string;
  onDecide: (action: "ok" | "free" | "rej_photo" | "rej_text" | "rej_age") => void;
}) {
  const [doc, setDoc] = useState<string | null | "loading">(null);
  const loadDoc = async () => {
    setDoc("loading");
    try {
      const r = await adminAgeDocument({ data: { initData: initData(), id: l.id } });
      setDoc(r.dataUrl);
      if (!r.dataUrl) toast.error("Документ недоступен");
    } catch {
      setDoc(null);
      toast.error("Не удалось загрузить документ");
    }
  };
  return (
    <div className="rounded-xl border border-line p-4">
      <p className="text-ivory text-lg">
        {l.name}, {l.age} · {cityRu(l.city)}
      </p>
      <p className="text-[12px] text-ivory/50 mt-1">
        {l.ownerKind === "agency" ? `Агентство «${l.ownerTitle ?? ""}»` : "Модель сама"} · автор{" "}
        {l.ownerId} · согласие подтвердил аккаунт {l.modelId ?? "—"}
      </p>
      {l.photos.length > 0 && (
        <div className="mt-3 flex gap-2 overflow-x-auto">
          {l.photos.map((src) => (
            <img
              key={src}
              src={src}
              alt=""
              className="h-40 w-auto object-cover rounded-xl border border-line"
              loading="lazy"
            />
          ))}
        </div>
      )}
      <p className="mt-3 text-[13px] text-ivory/70">
        Языки: {l.languages.join(", ") || "—"}
        {l.heightCm ? ` · рост ${l.heightCm} см` : ""}
      </p>
      <p className="mt-2 text-[14px] leading-relaxed text-ivory/90 whitespace-pre-line">{l.bio}</p>
      <p className="mt-3 text-[13px] text-ivory/70">
        🔒 Контакты:{" "}
        {l.contacts.length ? (
          <>
            {l.contacts.join(" · ")}{" "}
            <span className="text-ivory/50">({l.contactsVisibility?.toLowerCase()})</span>
          </>
        ) : (
          <span className="text-amber-300/90">не указаны</span>
        )}
      </p>

      <div className="mt-4 border-t border-gold/10 pt-3">
        {l.hasDoc ? (
          doc && doc !== "loading" ? (
            <img
              src={doc}
              alt="Документ 18+"
              className="max-h-72 w-auto border border-amber-400/40 select-none"
              draggable={false}
              onContextMenu={(e) => e.preventDefault()}
            />
          ) : (
            <Btn disabled={doc === "loading"} onClick={loadDoc}>
              {doc === "loading" ? "Загружаю…" : "🪪 Показать документ 18+"}
            </Btn>
          )
        ) : (
          <p className="text-[13px] text-ivory/60">
            Возраст подтверждён ранее{l.ageVerifiedAt ? ` (${day(l.ageVerifiedAt)})` : ""}, фото не
            менялись.
          </p>
        )}
        <p className="mt-2 text-[12px] text-ivory/50">
          Документ не сохраняется на сервере: он загружается из Telegram только для просмотра.
        </p>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <Btn primary disabled={busy} onClick={() => onDecide("ok")}>
          ✅ Одобрить (18+ проверено)
        </Btn>
        <Btn disabled={busy} onClick={() => onDecide("free")}>
          🎁 Одобрить бесплатно на 30 дней
        </Btn>
        <Btn danger disabled={busy} onClick={() => onDecide("rej_photo")}>
          ✖ Фото
        </Btn>
        <Btn danger disabled={busy} onClick={() => onDecide("rej_text")}>
          ✖ Текст
        </Btn>
        <Btn danger disabled={busy} onClick={() => onDecide("rej_age")}>
          ✖ Возраст
        </Btn>
      </div>
    </div>
  );
}

function Stat({ label, value, accent }: { label: string; value: number; accent?: boolean }) {
  return (
    <div className={`border p-3 ${accent ? "border-gold" : "border-gold/20"}`}>
      <div className={`serif text-2xl ${accent ? "text-gold" : "text-ivory"}`}>{value}</div>
      <div className="text-[0.75rem] font-medium text-ivory/50 mt-1">{label}</div>
    </div>
  );
}

function Btn({
  children,
  onClick,
  disabled,
  primary,
  danger,
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  primary?: boolean;
  danger?: boolean;
}) {
  const tone = primary
    ? "border-gold bg-gold/10 text-gold"
    : danger
      ? "border-red-400/40 text-red-300"
      : "border-gold/30 text-ivory/80";
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`min-h-10 px-3 text-[13px] border transition-opacity disabled:opacity-40 ${tone}`}
    >
      {children}
    </button>
  );
}
