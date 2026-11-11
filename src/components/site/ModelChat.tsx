import { useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { toast } from "@/lib/toast";
import { ChevronRight, EyeOff, Lock, MessageCircle, Video } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { chatProblemText } from "@/lib/chat-text";
import { haptic, isTelegram, waitForInitData } from "@/lib/telegram";
import { contactLinks, type ProfileContacts } from "@/lib/contacts";
import { appChatOpen, revealProfileContacts } from "@/lib/model-chat.server";
import type { ProfileRow } from "@/lib/profiles";
import { useBotLink } from "./use-bot-link";

// Profile page: the anonymous chat with the model (in the bot, see
// src/bot/model-chat.ts) and the private contacts block when the profile shows
// them to closed-club members.

const TEXT = {
  ru: {
    write: "Написать модели",
    writeShort: "Написать",
    chatNote:
      "Чат анонимный — здесь и в Telegram-боте: модель не видит ваш аккаунт, а вы — её контакты, пока она сама ими не поделится.",
    contacts: "Контакты",
    show: "Показать контакты",
    club: "Контакты модели открыты участникам закрытого клуба.",
    join: "Вступить в клуб",
    signin: "Войдите через Telegram или откройте анкету в приложении, чтобы увидеть контакты.",
    hidden: "Контакты сейчас недоступны.",
    limit:
      "Сегодня вы уже открыли контакты многих анкет. Новые откроются завтра, а менеджер поможет связаться прямо сейчас.",
    slow: "Вы открываете контакты очень быстро. Сделайте паузу на несколько минут, а менеджер поможет связаться прямо сейчас.",
    loading: "Загрузка…",
    failed: "Не удалось загрузить контакты. Проверьте связь и попробуйте ещё раз.",
    retry: "Повторить",
    signinCta: "Войти через Telegram",
    openBot: "Открыть в Telegram",
    manager: "Написать менеджеру",
    proof: "Живой кружок с вашим кодовым словом",
    proofNote: "Модель запишет видео в Telegram и назовёт слово, которое знаете только вы.",
  },
  en: {
    write: "Message the model",
    writeShort: "Message",
    chatNote:
      "An anonymous chat right in the app and in the Telegram bot: the model does not see your account, and you see her contacts only if she shares them.",
    contacts: "Contacts",
    show: "Show contacts",
    club: "The model's contacts are open to members of the private club.",
    join: "Join the club",
    signin: "Sign in with Telegram or open this profile in the app to see the contacts.",
    hidden: "Contacts are not available right now.",
    limit:
      "You have opened many contacts today. More will open tomorrow, and a manager can connect you right now.",
    slow: "You are opening contacts very quickly. Take a few minutes' pause, and a manager can connect you right now.",
    loading: "Loading…",
    failed: "Could not load the contacts. Check your connection and try again.",
    retry: "Try again",
    signinCta: "Sign in with Telegram",
    openBot: "Open in Telegram",
    manager: "Message a manager",
    proof: "Ask for a live video with your code word",
    proofNote:
      "The model records a video right in Telegram and says a word only you know. That's how you see she is real.",
  },
  ar: {
    write: "راسل العارضة",
    writeShort: "راسلها",
    chatNote:
      "محادثة مجهولة داخل التطبيق وفي بوت تيليجرام: لا ترى العارضة حسابك، ولا ترى جهات اتصالها إلا إذا شاركتها بنفسها.",
    contacts: "جهات الاتصال",
    show: "إظهار جهات الاتصال",
    club: "جهات اتصال العارضة متاحة لأعضاء النادي الخاص.",
    join: "انضم إلى النادي",
    signin: "سجّل الدخول عبر تيليجرام أو افتح هذا الملف في التطبيق لرؤية جهات الاتصال.",
    hidden: "جهات الاتصال غير متاحة الآن.",
    limit:
      "لقد فتحت جهات اتصال كثيرة اليوم. ستُفتح المزيد غدًا، ويمكن للمدير مساعدتك في التواصل الآن.",
    slow: "أنت تفتح جهات الاتصال بسرعة كبيرة. توقف لبضع دقائق، ويمكن للمدير مساعدتك في التواصل الآن.",
    loading: "جارٍ التحميل…",
    failed: "تعذّر تحميل جهات الاتصال. تحقّق من الاتصال وحاول مرة أخرى.",
    retry: "إعادة المحاولة",
    signinCta: "تسجيل الدخول عبر تيليجرام",
    openBot: "افتح في تيليجرام",
    manager: "راسل المدير",
    proof: "اطلب فيديو حيًّا بكلمتك السرية",
    proofNote: "تسجّل العارضة فيديو داخل تيليجرام وتنطق كلمة لا يعرفها سواك. هكذا ترى أنها حقيقية.",
  },
} as const;

/**
 * Opens the conversation inside the app (Mini App, or the website after a
 * Telegram sign-in); without a session it falls back to the chat in the bot.
 */
export function ChatWithModelButton({
  profile,
  className = "",
  short = false,
}: {
  profile: Pick<ProfileRow, "id" | "chat">;
  className?: string;
  /** «Написать» instead of «Написать модели», where the page names her already. */
  short?: boolean;
}) {
  const { locale } = useI18n();
  const openBot = useBotLink();
  const nav = useNavigate();
  const [busy, setBusy] = useState(false);
  if (!profile.chat) return null;
  const open = async () => {
    haptic.tap();
    setBusy(true);
    try {
      const r = await appChatOpen({
        data: { initData: isTelegram() ? await waitForInitData(1500) : "", profileId: profile.id },
      });
      if (r.ok) return void nav({ to: "/chats/$id", params: { id: r.chatId } });
      if (r.reason === "signin" || r.reason === "unavailable") return openBot(`m_${profile.id}`);
      toast.error(chatProblemText(r.reason, locale));
    } catch {
      openBot(`m_${profile.id}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <button
      type="button"
      onClick={() => void open()}
      disabled={busy}
      aria-busy={busy}
      className={className}
    >
      <MessageCircle className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />
      {busy ? TEXT[locale].loading : short ? TEXT[locale].writeShort : TEXT[locale].write}
    </button>
  );
}

/**
 * "Живое доказательство": the bot asks the model for a кружок saying the
 * guest's personal code word (src/bot/live-proof.ts). Only where the chat is
 * on, since whoever answers the chat records it.
 */
export function LiveProofLink({ profile }: { profile: Pick<ProfileRow, "id" | "chat"> }) {
  const { locale } = useI18n();
  const openBot = useBotLink();
  if (!profile.chat) return null;
  const t = TEXT[locale];
  // A whole tappable row in the profile's notes list (see .profile-notes).
  return (
    <button
      type="button"
      onClick={() => {
        haptic.tap();
        openBot(`lp_${profile.id}`);
      }}
      className="profile-note profile-note-action"
    >
      <Video className="profile-note-icon" strokeWidth={1.5} aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="block text-ink">{t.proof}</span>
        <span className="mt-0.5 block text-ink-muted">{t.proofNote}</span>
      </span>
      <ChevronRight
        className="profile-note-chevron rtl:-scale-x-100"
        strokeWidth={1.5}
        aria-hidden="true"
      />
    </button>
  );
}

export function ChatNote({ profile }: { profile: Pick<ProfileRow, "chat"> }) {
  const { locale } = useI18n();
  if (!profile.chat) return null;
  return (
    <p className="profile-note">
      <EyeOff className="profile-note-icon" strokeWidth={1.5} aria-hidden="true" />
      <span className="min-w-0 flex-1">{TEXT[locale].chatNote}</span>
    </p>
  );
}

/** Shown only for profiles whose contacts are open to club members. */
export function ProfileContactsBlock({
  profile,
}: {
  profile: Pick<ProfileRow, "id" | "contactsVisibility">;
}) {
  const { locale } = useI18n();
  const t = TEXT[locale];
  const openBot = useBotLink();
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "loading" }
    | { kind: "failed" }
    | { kind: "shown"; contacts: ProfileContacts }
    | { kind: "denied"; reason: "signin" | "club" | "hidden" | "limit" | "slow" }
  >({ kind: "idle" });
  if (profile.contactsVisibility !== "club") return null;

  const reveal = async () => {
    haptic.tap();
    setState({ kind: "loading" });
    try {
      const r = await revealProfileContacts({
        // Inside Telegram the SDK may still be starting on a quick first tap.
        data: { initData: isTelegram() ? await waitForInitData(1500) : "", profileId: profile.id },
      });
      setState(
        r.ok ? { kind: "shown", contacts: r.contacts } : { kind: "denied", reason: r.reason },
      );
    } catch {
      // A dropped connection is not "unavailable": offer to try again.
      haptic.error();
      setState({ kind: "failed" });
    }
  };

  return (
    <div className="mt-6 border-t border-line pt-5">
      <h3 className="meta text-ink-muted mb-3 flex items-center gap-2">
        <Lock className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
        {t.contacts}
      </h3>
      {state.kind === "shown" ? (
        <ul className="space-y-2 text-[14px]">
          {contactLinks(state.contacts).map((c) => (
            <li key={c.kind}>
              {c.href ? (
                <a
                  href={c.href}
                  target={c.href.startsWith("https://") ? "_blank" : undefined}
                  rel="noopener noreferrer"
                  className="text-ink underline underline-offset-4 decoration-line-strong hover:decoration-ink"
                >
                  {c.label}
                </a>
              ) : (
                <span className="text-ink-2">{c.label}</span>
              )}
            </li>
          ))}
        </ul>
      ) : state.kind === "denied" ? (
        <div className="text-[13px] text-ink-muted space-y-3">
          <p>
            {state.reason === "club"
              ? t.club
              : state.reason === "signin"
                ? t.signin
                : state.reason === "limit"
                  ? t.limit
                  : state.reason === "slow"
                    ? t.slow
                    : t.hidden}
          </p>
          {state.reason === "club" && (
            <Link
              to="/premium"
              onClick={() => haptic.tap()}
              className="profile-action btn-secondary"
            >
              {t.join}
            </Link>
          )}
          {state.reason === "signin" && (
            <div className="flex flex-wrap gap-2">
              <Link to="/me" onClick={() => haptic.tap()} className="profile-action btn-secondary">
                {t.signinCta}
              </Link>
              <button
                type="button"
                onClick={() => openBot(`p_${profile.id}`)}
                className="profile-action btn-secondary"
              >
                {t.openBot}
              </button>
            </div>
          )}
          {(state.reason === "limit" || state.reason === "slow") && (
            <Link
              to="/chats/$id"
              params={{ id: "manager" }}
              onClick={() => haptic.tap()}
              className="profile-action btn-secondary"
            >
              {t.manager}
            </Link>
          )}
        </div>
      ) : state.kind === "failed" ? (
        <div className="text-[13px] text-ink-muted space-y-3" role="alert">
          <p>{t.failed}</p>
          <button
            type="button"
            onClick={() => void reveal()}
            className="profile-action btn-secondary"
          >
            {t.retry}
          </button>
        </div>
      ) : (
        <>
          <p className="text-[13px] text-ink-muted mb-3">{t.club}</p>
          <button
            type="button"
            onClick={() => void reveal()}
            disabled={state.kind === "loading"}
            className="profile-action btn-secondary"
          >
            {state.kind === "loading" ? t.loading : t.show}
          </button>
        </>
      )}
    </div>
  );
}
