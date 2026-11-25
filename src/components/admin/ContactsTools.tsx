import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { History, Undo2, Users } from "lucide-react";
import {
  crmDismissDuplicate,
  crmDuplicatePairs,
  crmRollback,
  crmVersions,
} from "@/lib/contacts.server";
import { getInitData, haptic } from "@/lib/telegram";
import { toast } from "@/lib/toast";

// Contacts toolkit in the client base: likely duplicates across the base,
// and the card's edit history with «вернуть как было».

const FIELD_LABEL: Record<string, string> = {
  display_name: "имя",
  tg_username: "@username",
  phones: "телефоны",
  emails: "e-mail",
  city: "город",
  status: "статус",
  tags: "теги",
  manager: "менеджер",
  source: "источник",
  preferred_contact: "как связаться",
  about: "о клиенте",
  birthday: "день рождения",
};

function show(v: unknown): string {
  if (Array.isArray(v)) return v.join(", ") || "—";
  if (v === null || v === undefined || v === "") return "—";
  return String(v);
}

/** «Возможные дубли» over the whole base, most certain first. */
export function DuplicatePairs({ onOpen }: { onOpen: (id: string) => void }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const q = useQuery({
    queryKey: ["crm-dup-pairs"],
    queryFn: () => crmDuplicatePairs({ data: { initData: getInitData() } }),
    staleTime: 60_000,
  });
  const dismiss = useMutation({
    mutationFn: (p: { a: string; b: string }) =>
      crmDismissDuplicate({ data: { initData: getInitData(), ...p } }),
    onSuccess: () => {
      haptic.success();
      void qc.invalidateQueries({ queryKey: ["crm-dup-pairs"] });
    },
  });
  const pairs = q.data?.pairs ?? [];
  if (!pairs.length) return null;
  return (
    <div className="rounded-2xl border border-line bg-card">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="w-full flex items-center gap-2 px-3 py-2.5 text-left text-[12.5px] text-ivory"
      >
        <Users className="w-3.5 h-3.5 text-gold" aria-hidden="true" />
        Возможные дубли: {pairs.length}
        <span className="ml-auto text-ivory/50">{open ? "скрыть" : "показать"}</span>
      </button>
      {open && (
        <ul className="px-3 pb-3 space-y-2">
          {pairs.map((p) => (
            <li key={`${p.a.id}:${p.b.id}`} className="rounded-xl border border-line p-2.5">
              <div className="flex items-center justify-between gap-2 text-[12px]">
                <span className="text-gold font-medium">
                  {Math.round(p.confidence * 100)}% похоже
                </span>
                <span className="text-ivory/50 truncate">совпадает: {p.reasons.join(", ")}</span>
              </div>
              <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                {[p.a, p.b].map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => onOpen(c.id)}
                    className="text-left rounded-lg border border-line-strong px-2 py-1.5 text-[12px] text-ivory truncate"
                  >
                    {c.name || "Без имени"}
                    {c.username && <span className="text-ivory/50"> @{c.username}</span>}
                  </button>
                ))}
              </div>
              <div className="mt-1.5 flex items-center justify-between text-[11px] text-ivory/50">
                <span>Объединить можно в карточке любого из двух.</span>
                <button
                  type="button"
                  className="underline"
                  disabled={dismiss.isPending}
                  onClick={() => dismiss.mutate({ a: p.a.id, b: p.b.id })}
                >
                  Не дубль
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The card's manual edits, newest first, each with «вернуть как было». */
export function CardVersions({ clientId, onChanged }: { clientId: string; onChanged: () => void }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const q = useQuery({
    queryKey: ["crm-versions", clientId],
    queryFn: () => crmVersions({ data: { initData: getInitData(), id: clientId } }),
    enabled: open,
  });
  const rollback = useMutation({
    mutationFn: (version: number) =>
      crmRollback({ data: { initData: getInitData(), id: clientId, version } }),
    onSuccess: (r) => {
      if (!r.ok) return void toast.error("Эта правка уже недоступна");
      haptic.success();
      toast.success("Вернули как было");
      void qc.invalidateQueries({ queryKey: ["crm-versions", clientId] });
      onChanged();
    },
    onError: (e) => toast.error((e as Error).message || "Не удалось"),
  });
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1.5 text-[0.75rem] text-ivory/50 underline"
      >
        <History className="w-3.5 h-3.5" aria-hidden="true" />
        {open ? "Скрыть правки карточки" : "Правки карточки"}
      </button>
      {open && (
        <ul className="mt-2 space-y-2">
          {q.isLoading && <li className="text-[12px] text-ivory/50">Загрузка…</li>}
          {q.data && !q.data.versions.length && (
            <li className="text-[12px] text-ivory/50">Карточку ещё не правили вручную.</li>
          )}
          {q.data?.versions.map((v) => (
            <li key={v.id} className="rounded-xl border border-line p-2.5 text-[12px]">
              <div className="flex items-center justify-between gap-2 text-ivory/50">
                <span>
                  {new Date(v.at).toLocaleString("ru-RU", {
                    day: "numeric",
                    month: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                  {v.actor ? ` · ${v.actor}` : ""}
                </span>
                <button
                  type="button"
                  className="flex items-center gap-1 text-gold"
                  disabled={rollback.isPending}
                  onClick={() => rollback.mutate(v.id)}
                >
                  <Undo2 className="w-3.5 h-3.5" aria-hidden="true" /> Вернуть как было
                </button>
              </div>
              {Object.keys(v.after).map((k) => (
                <div key={k} className="mt-1 text-ivory/80 break-words">
                  {FIELD_LABEL[k] ?? k}: <s className="text-ivory/45">{show(v.before[k])}</s> →{" "}
                  {show(v.after[k])}
                </div>
              ))}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
