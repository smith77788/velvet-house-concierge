import { useMutation, useQueryClient } from "@tanstack/react-query";
import { MessageCircle, Pin, Send } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { meSendMessage, type MeState } from "@/lib/me.server";
import { getInitData, haptic, waitForInitData } from "@/lib/telegram";
import { plainText } from "@/lib/plain-text";
import type { LocaleCode } from "@/lib/site";

type Signed = Extract<MeState, { signedIn: true }>;

const TEXT = {
  ru: {
    pinned: "Закреплённый чат",
    title: "Личный менеджер",
    intro: "Здесь можно уточнить детали заявки, оплаты и закрытого доступа.",
    empty: "Напишите менеджеру — сообщение сохранится в этом чате и попадёт в рабочую очередь.",
    manager: "Менеджер",
    you: "Вы",
    placeholder: "Напишите менеджеру…",
    send: "Отправить",
    sending: "Отправка…",
    sent: "Сообщение отправлено",
    rate: "Слишком много сообщений. Попробуйте через минуту.",
    error: "Не удалось отправить. Попробуйте ещё раз.",
  },
  en: {
    pinned: "Pinned chat",
    title: "Personal manager",
    intro: "Ask here about your request, payment or private access.",
    empty: "Write to your manager — the message will stay here and enter the team's queue.",
    manager: "Manager",
    you: "You",
    placeholder: "Write to your manager…",
    send: "Send",
    sending: "Sending…",
    sent: "Message sent",
    rate: "Too many messages. Please try again in a minute.",
    error: "Could not send. Please try again.",
  },
  ar: {
    pinned: "محادثة مثبتة",
    title: "مديرك الشخصي",
    intro: "اسأل هنا عن طلبك أو الدفع أو الوصول الخاص.",
    empty: "اكتب إلى المدير — ستبقى الرسالة هنا وتصل إلى قائمة عمل الفريق.",
    manager: "المدير",
    you: "أنت",
    placeholder: "اكتب إلى المدير…",
    send: "إرسال",
    sending: "جارٍ الإرسال…",
    sent: "تم إرسال الرسالة",
    rate: "رسائل كثيرة. يرجى المحاولة بعد دقيقة.",
    error: "تعذّر الإرسال. حاول مرة أخرى.",
  },
} as const;

export function ManagerChatCard({ data, locale }: { data: Signed; locale: LocaleCode }) {
  const t = TEXT[locale];
  const qc = useQueryClient();
  const [message, setMessage] = useState("");
  const retryKey = useRef<string | null>(null);
  const send = useMutation({
    mutationFn: async (text: string) =>
      meSendMessage({
        data: {
          initData: getInitData() || (await waitForInitData(5000)),
          text,
          idempotencyKey: (retryKey.current ??= crypto.randomUUID()),
        },
      }),
    onSuccess: (result) => {
      if (!result.ok) {
        toast.error(t.rate);
        return;
      }
      setMessage("");
      retryKey.current = null;
      toast.success(t.sent);
      void qc.invalidateQueries({ queryKey: ["manager-chat"] });
      haptic.success();
    },
    onError: () => toast.error(t.error),
  });

  return (
    <section
      className="mt-8 rounded-2xl border border-gold-line bg-paper-2/50 p-5 md:p-6"
      aria-labelledby="manager-chat-title"
    >
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-ink text-paper">
          <MessageCircle className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] uppercase tracking-[0.12em] text-brand-2">
            <Pin className="h-3.5 w-3.5" aria-hidden="true" />
            {t.pinned}
          </div>
          <h2 id="manager-chat-title" className="mt-2 text-lg text-ink">
            {t.title}
          </h2>
          <p className="mt-1 text-[13px] leading-relaxed text-ink-muted">{t.intro}</p>
        </div>
      </div>

      {data.messages.length === 0 ? (
        <p className="mt-5 text-[14px] leading-relaxed text-ink-2">{t.empty}</p>
      ) : (
        <ul className="mt-5 divide-y divide-line border-y border-line">
          {data.messages.slice(-6).map((item) => (
            <li key={item.id} className="py-3 first:pt-0 last:pb-0">
              <div className="flex items-baseline justify-between gap-3 text-[12px] text-ink-muted">
                <span>{item.direction === "out" ? t.manager : t.you}</span>
                <time dateTime={item.created_at}>
                  {new Date(item.created_at).toLocaleString(
                    locale === "ar" ? "ar" : locale === "en" ? "en-GB" : "ru-RU",
                    { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" },
                  )}
                </time>
              </div>
              <p className="mt-1 whitespace-pre-wrap break-words text-[14px] leading-relaxed text-ink-2">
                {plainText(item.text) || (item.media ? "Media" : "—")}
              </p>
            </li>
          ))}
        </ul>
      )}

      {data.pendingReplies > 0 && (
        <p className="mt-3 text-[13px] text-brand-2">
          {data.pendingReplies} {locale === "ru" ? "сообщений ожидают ответа" : locale === "en" ? "messages awaiting a reply" : "رسائل بانتظار الرد"}
        </p>
      )}

      <form
        className="mt-5 flex items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const text = message.trim();
          if (text && !send.isPending) send.mutate(text);
        }}
      >
        <textarea
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          placeholder={t.placeholder}
          maxLength={2000}
          rows={2}
          className="field min-w-0 flex-1 resize-none leading-relaxed"
          aria-label={t.placeholder}
          aria-busy={send.isPending}
        />
        <button type="submit" className="btn-primary btn-compact shrink-0" disabled={!message.trim() || send.isPending}>
          <Send className="h-4 w-4" aria-hidden="true" />
          <span className="sr-only sm:not-sr-only">{send.isPending ? t.sending : t.send}</span>
        </button>
      </form>
    </section>
  );
}
