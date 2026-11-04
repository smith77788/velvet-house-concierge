import { useState } from "react";
import { errorText } from "@/lib/error-text";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/lib/toast";
import { Link } from "@tanstack/react-router";
import { ProfileName } from "./admin-links";
import { adminChatMessages, adminListChats, adminSetChatStatus } from "@/lib/model-chat.server";
import type { AdminChatRow } from "@/server/model-chat";
import { confirmAction, haptic } from "@/lib/telegram";

// Anonymous client ⇄ model conversations (src/bot/model-chat.ts) in the web
// admin: complaints first, messages flagged for explicit words or prices, the
// full transcript on demand, and closing a conversation.

const when = (iso: string) =>
  new Date(iso).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Moscow",
  });

const STATUS: Record<AdminChatRow["status"], string> = {
  open: "открыта",
  blocked: "модель заблокировала клиента",
  closed: "закрыта модератором",
};

export function ChatsPanel({ initData }: { initData: () => string }) {
  const [filter, setFilter] = useState<"all" | "attention">("all");
  const [open, setOpen] = useState<string | null>(null);
  const { data, isLoading, error } = useQuery({
    queryKey: ["admin-chats"],
    queryFn: () => adminListChats({ data: { initData: initData() } }),
  });

  if (isLoading) return <div className="text-ivory/50 text-sm py-8">Загрузка…</div>;
  if (error) return <div className="text-sm text-red-400 py-8">Не удалось загрузить раздел.</div>;
  if (!data?.dbReady)
    return <div className="text-sm text-ivory/60 py-8">База данных не подключена.</div>;

  const rows =
    filter === "all" ? data.chats : data.chats.filter((c) => c.openReports > 0 || c.flagged > 0);
  const attention = data.chats.filter((c) => c.openReports > 0 || c.flagged > 0).length;

  return (
    <div className="space-y-4">
      <p className="text-[12px] text-ivory/60 leading-relaxed">
        Идут в боте и в приложении. Если у анкеты нет аккаунта модели, отвечает агентство: сообщения
        приходят всем админам. Сообщения с откровенными словами или ценами помечаются ⚠️, но
        доставляются. Тихая переписка удаляется по сроку хранения (обычно 180 дней).
      </p>
      <div className="grid grid-cols-2 rounded-xl border border-line" role="tablist">
        {(
          [
            ["all", `Все (${data.chats.length})`],
            ["attention", `Требуют внимания (${attention})`],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={filter === k}
            onClick={() => {
              haptic.select();
              setFilter(k);
            }}
            className={`py-2 text-[0.75rem] font-medium ${
              filter === k ? "bg-gold/10 text-ivory" : "text-ivory/60"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-ivory/60 py-6">
          {filter === "all" ? "Переписок пока нет." : "Жалоб и помеченных сообщений нет."}
        </p>
      ) : (
        rows.map((c) => (
          <ChatRow
            key={c.id}
            c={c}
            initData={initData}
            expanded={open === c.id}
            onToggle={() => setOpen(open === c.id ? null : c.id)}
          />
        ))
      )}
    </div>
  );
}

function ChatRow({
  c,
  initData,
  expanded,
  onToggle,
}: {
  c: AdminChatRow;
  initData: () => string;
  expanded: boolean;
  onToggle: () => void;
}) {
  const qc = useQueryClient();
  const setStatus = useMutation({
    mutationFn: (status: "open" | "closed") =>
      adminSetChatStatus({ data: { initData: initData(), chatId: c.id, status } }),
    onSuccess: (_r, status) => {
      toast.success(status === "closed" ? "Переписка закрыта" : "Переписка открыта");
      qc.invalidateQueries({ queryKey: ["admin-chats"] });
      qc.invalidateQueries({ queryKey: ["admin-chat", c.id] });
    },
    onError: (e: unknown) => toast.error(errorText(e)),
  });

  return (
    <div className={`border p-3 ${c.openReports ? "border-amber-400/60" : "border-gold/20"}`}>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-ivory">
          {c.clientAlias} →{" "}
          <ProfileName id={c.profileId} name={c.profileName} className="serif text-lg" />
        </span>
        <span className="text-[11px] text-ivory/50 shrink-0">{when(c.lastAt)}</span>
      </div>
      <button type="button" onClick={onToggle} className="w-full text-start">
        <div className="text-[11px] text-ivory/60 mt-1 flex flex-wrap gap-x-3 gap-y-1">
          <span>{STATUS[c.status]}</span>
          <span>сообщений: {c.messages}</span>
          {c.contactsShared && <span>контакты отправлены</span>}
          {c.flagged > 0 && <span className="text-amber-300">⚠️ помечено: {c.flagged}</span>}
          {c.openReports > 0 && <span className="text-amber-300">жалоб: {c.openReports}</span>}
        </div>
      </button>
      {expanded && (
        <div className="mt-3 border-t border-gold/10 pt-3 space-y-3">
          <p className="text-[11px] text-ivory/50">
            Клиент: {c.clientName || "без имени"} · <code>{c.clientId}</code> · отвечает{" "}
            {c.recipientId ? <code>{c.recipientId}</code> : "агентство (все админы)"} · начата{" "}
            {when(c.createdAt)}
          </p>
          <Transcript
            chatId={c.id}
            alias={c.clientAlias}
            model={c.profileName}
            initData={initData}
          />
          <div className="flex flex-wrap gap-2">
            {/* Agency-handled chats are answered right here, in the app's own
                chat screen (the team acts on the model's side there). */}
            {c.status !== "closed" && (
              <Link
                to="/chats/$id"
                params={{ id: c.id }}
                onClick={() => haptic.tap()}
                className="btn-primary btn-compact"
              >
                Ответить
              </Link>
            )}
            {c.status === "closed" ? (
              <button
                type="button"
                disabled={setStatus.isPending}
                onClick={() => setStatus.mutate("open")}
                className="px-3 py-2 text-[0.75rem] font-medium rounded-xl border border-line text-ivory"
              >
                Открыть снова
              </button>
            ) : (
              <button
                type="button"
                disabled={setStatus.isPending}
                onClick={() =>
                  void confirmAction(
                    "Закрыть переписку? Клиент и модель больше не смогут писать в ней, оба получат уведомление.",
                  ).then((ok) => ok && setStatus.mutate("closed"))
                }
                className="px-3 py-2 text-[0.75rem] font-medium border border-red-400/50 text-red-300"
              >
                Закрыть переписку
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function Transcript({
  chatId,
  alias,
  model,
  initData,
}: {
  chatId: string;
  alias: string;
  model: string;
  initData: () => string;
}) {
  const { data, isLoading } = useQuery({
    queryKey: ["admin-chat", chatId],
    queryFn: () => adminChatMessages({ data: { initData: initData(), chatId } }),
  });
  if (isLoading) return <div className="text-ivory/50 text-[12px]">Загрузка переписки…</div>;
  if (!data?.messages.length)
    return <div className="text-ivory/50 text-[12px]">Сообщений нет.</div>;
  return (
    <ol className="space-y-2 max-h-[28rem] overflow-y-auto pe-1">
      {data.messages.map((m) => (
        <li
          key={m.id}
          className={`text-[13px] leading-snug ${
            m.sender === "system"
              ? "text-ivory/50 italic"
              : m.sender === "model"
                ? "ps-6 text-ivory/90"
                : "pe-6 text-ivory"
          }`}
        >
          <span className="text-[0.75rem] font-medium text-gold/80 me-2">
            {m.sender === "client" ? alias : m.sender === "model" ? model : "система"} ·{" "}
            {when(m.at)}
          </span>
          {m.flagged && <span className="text-amber-300 me-1">⚠️ {m.flagged}</span>}
          {!m.delivered && <span className="text-red-300 me-1">не доставлено</span>}
          <span className="whitespace-pre-line break-words">
            {m.text || `[${m.media ?? "сообщение"}]`}
            {m.text && m.media ? ` [${m.media}]` : ""}
          </span>
        </li>
      ))}
    </ol>
  );
}
