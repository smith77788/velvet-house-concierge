import { useState } from "react";
import { errorText } from "@/lib/error-text";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/lib/toast";
import { adminClubDecide, adminClubOverview, adminClubReceipt } from "@/lib/club-admin.server";
import { confirmAction, haptic } from "@/lib/telegram";

// Closed-catalogue payments in the web admin: transfers waiting for a check,
// the receipt on demand, and the 30-day funnel. Confirm / Decline do the same
// as the buttons on the bot's admin cards (the guest is told either way).

const when = (iso: string) =>
  new Date(iso).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Moscow",
  });

export function ClubPaymentsPanel({ initData }: { initData: () => string }) {
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: ["admin-club"],
    queryFn: () => adminClubOverview({ data: { initData: initData() } }),
    refetchInterval: 60_000,
  });
  const decide = useMutation({
    mutationFn: (v: { id: string; action: "approve" | "deny" }) =>
      adminClubDecide({ data: { initData: initData(), ...v } }),
    onSuccess: (r) => {
      (r.ok ? toast.success : toast.error)(r.message);
      void qc.invalidateQueries({ queryKey: ["admin-club"] });
    },
    onError: (e) => toast.error(errorText(e)),
  });

  if (isLoading) return <div className="text-ivory/50 text-sm py-8">Загрузка…</div>;
  if (error || !data?.dbReady) return null;
  const f = data.funnel;
  const started = f ? f.checkouts + f.manualOrders : 0;

  return (
    <section className="space-y-4">
      <div>
        <h2 className="serif text-xl text-ivory">Закрытый каталог: оплаты</h2>
        <p className="mt-1 text-[12px] text-ivory/60">
          С доступом сейчас: {data.activeMembers} · получено звёздами: {data.paidStars} ⭐
        </p>
        {f && (
          <p className="mt-1 text-[12px] text-ivory/60">
            За 30 дней: начали оплату {started}, оплатили {f.buyers} (звёзды {f.paidStars}, крипта
            онлайн {f.paidCrypto}, через менеджера {f.paidManual})
            {started > 0 ? `, конверсия ${Math.round((f.buyers / started) * 100)}%` : ""}.
          </p>
        )}
      </div>
      {data.orders.length === 0 ? (
        <p className="text-sm text-ivory/60">Переводов на проверке нет.</p>
      ) : (
        <div className="space-y-3">
          {data.orders.map((o) => (
            <OrderCard
              key={o.id}
              o={o}
              initData={initData}
              busy={decide.isPending}
              onDecide={(action) => {
                haptic.tap();
                if (action === "approve") return decide.mutate({ id: o.id, action });
                void confirmAction("Отклонить перевод? Клиенту придёт отказ.").then(
                  (ok) => ok && decide.mutate({ id: o.id, action }),
                );
              }}
            />
          ))}
        </div>
      )}
    </section>
  );
}

type Order = Awaited<ReturnType<typeof adminClubOverview>>["orders"][number];

function OrderCard({
  o,
  initData,
  busy,
  onDecide,
}: {
  o: Order;
  initData: () => string;
  busy: boolean;
  onDecide: (action: "approve" | "deny") => void;
}) {
  const [receipt, setReceipt] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const showReceipt = async () => {
    setLoading(true);
    try {
      const r = await adminClubReceipt({ data: { initData: initData(), id: o.id } });
      if (r.dataUrl) setReceipt(r.dataUrl);
      else toast.error("Квитанцию не удалось загрузить.");
    } finally {
      setLoading(false);
    }
  };
  return (
    <div className={`rounded-xl border p-4 ${o.receiptAt ? "border-gold" : "border-line"}`}>
      <p className="text-ivory">
        {o.username ? "@" + o.username : `id ${o.userId}`}{" "}
        <span className="text-[12px] text-ivory/50">
          · {o.methodLabel} · {o.amount} · {o.scopeName} · {o.plan.label}
        </span>
      </p>
      <p className="mt-1 text-[12px] text-ivory/60">
        Заявка {when(o.createdAt)}
        {o.receiptAt ? ` · квитанция ${when(o.receiptAt)}` : " · квитанции пока нет"}
      </p>
      {o.receiptRef && (
        <p className="mt-2 text-[12px] text-ivory/80 break-all">
          Хеш транзакции: <code>{o.receiptRef}</code>
        </p>
      )}
      {receipt &&
        (receipt.startsWith("data:application/pdf") ? (
          <a className="mt-2 inline-block text-[13px] text-gold underline" href={receipt} download>
            Скачать PDF квитанции
          </a>
        ) : (
          <img
            src={receipt}
            alt="Квитанция"
            className="mt-3 max-h-96 rounded-lg border border-line"
          />
        ))}
      <div className="mt-3 flex flex-wrap gap-2">
        {o.receiptKind && o.receiptKind !== "tx" && !receipt && (
          <button
            type="button"
            className="border border-gold/30 px-3 py-2 text-[13px] text-ivory"
            disabled={loading}
            onClick={() => void showReceipt()}
          >
            {loading ? "Загрузка…" : "Показать квитанцию"}
          </button>
        )}
        <button
          type="button"
          className="border border-gold bg-gold/10 px-3 py-2 text-[13px] text-gold"
          disabled={busy}
          onClick={() => onDecide("approve")}
        >
          ✅ Подтвердить оплату
        </button>
        <button
          type="button"
          className="border border-red-400/40 px-3 py-2 text-[13px] text-red-300"
          disabled={busy}
          onClick={() => onDecide("deny")}
        >
          ✖ Отклонить
        </button>
      </div>
    </div>
  );
}
