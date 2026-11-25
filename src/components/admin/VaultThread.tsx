import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Lock } from "lucide-react";
import { adminClientVault } from "@/lib/vault.server";
import { getInitData } from "@/lib/telegram";

// The managers' own Telegram chats with this client («Хранилище»), under the
// bot chat in the client card. Hidden when nothing was archived.

function when(iso: string): string {
  return new Date(iso).toLocaleString("ru-RU", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function VaultThread({ clientId }: { clientId: string }) {
  const [open, setOpen] = useState(false);
  const q = useQuery({
    queryKey: ["crm-vault", clientId],
    queryFn: () => adminClientVault({ data: { initData: getInitData(), id: clientId } }),
    refetchInterval: open ? 15_000 : false,
  });
  const msgs = q.data?.messages ?? [];
  if (!msgs.length) return null;
  const managers = q.data?.managers ?? {};
  const several = new Set(msgs.map((m) => m.adminId)).size > 1;
  return (
    <section className="mt-6 rounded-2xl border border-line bg-paper-2/40">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left"
      >
        <span className="flex items-center gap-2 text-[0.875rem] text-ivory">
          <Lock className="w-4 h-4 text-gold" aria-hidden="true" />
          Личная переписка менеджера · {msgs.length}
        </span>
        <ChevronDown
          className={`w-4 h-4 text-ivory/50 transition-transform ${open ? "rotate-180" : ""}`}
          aria-hidden="true"
        />
      </button>
      {open && (
        <div className="px-3 pb-4 space-y-2">
          <p className="px-1 text-[11px] text-ivory/50">
            Из личного Telegram менеджера (Telegram Business). Удалённые и изменённые сообщения
            сохранены.
          </p>
          {msgs.map((m) => (
            <div
              key={m.id}
              className={`max-w-[85%] rounded-2xl px-3 py-2 text-[13px] ${
                m.direction === "out"
                  ? "ml-auto bg-gold/12 text-ivory"
                  : "mr-auto bg-paper border border-line text-ivory"
              } ${m.deleted ? "opacity-70" : ""}`}
            >
              {m.media && <div className="text-ivory/60 text-[12px]">{m.media}</div>}
              {m.text && <div className="whitespace-pre-wrap break-words">{m.text}</div>}
              {m.history.length > 0 && (
                <div className="mt-1 text-[11px] text-ivory/45 line-through whitespace-pre-wrap">
                  {m.history.join("\n")}
                </div>
              )}
              <div className="mt-1 text-[10px] text-ivory/45">
                {m.direction === "out" && several ? `${managers[m.adminId] ?? "менеджер"} · ` : ""}
                {when(m.at)}
                {m.edited ? " · изменено" : ""}
                {m.deleted ? " · 🗑 удалено в чате" : ""}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
