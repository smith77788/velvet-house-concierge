import { Link } from "@tanstack/react-router";
import { PenLine, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { haptic } from "@/lib/telegram";
import { todayKey } from "@/lib/calendar";
import { loadLatestDraft, type LatestDraft } from "@/lib/inquiry-draft";
import type { ProfileRow } from "@/lib/profiles";

const TXT: Record<
  string,
  { title: string; withName: (n: string) => string; go: string; hide: string }
> = {
  ru: {
    title: "Вы не отправили запрос",
    withName: (n) => `Неотправленный запрос · ${n}`,
    go: "Продолжить",
    hide: "Скрыть",
  },
  en: {
    title: "Your request was not sent",
    withName: (n) => `Unsent request · ${n}`,
    go: "Continue",
    hide: "Hide",
  },
  ar: {
    title: "لم يُرسل طلبك بعد",
    withName: (n) => `طلب غير مُرسل · ${n}`,
    go: "متابعة",
    hide: "إخفاء",
  },
};

const HIDDEN_KEY = "vh-draft-resume-hidden";

/**
 * "You did not send your request — continue": the half-filled form saved on
 * this device (see inquiry-draft.ts) is one tap away from the home screen.
 * Read after mount only; hiding it lasts for this visit.
 */
export function DraftResume({ profiles }: { profiles: ProfileRow[] }) {
  const { locale } = useI18n();
  const T = TXT[locale] ?? TXT.en;
  const [latest, setLatest] = useState<LatestDraft | null>(null);

  useEffect(() => {
    try {
      if (sessionStorage.getItem(HIDDEN_KEY)) return;
    } catch {
      /* storage blocked: still offer it */
    }
    setLatest(loadLatestDraft(todayKey()));
  }, []);

  if (!latest) return null;
  const profile = latest.profileId ? profiles.find((p) => p.id === latest.profileId) : undefined;
  // A draft for a profile that is gone has nowhere to continue.
  if (latest.profileId && !profile) return null;

  const hide = () => {
    haptic.select();
    try {
      sessionStorage.setItem(HIDDEN_KEY, "1");
    } catch {
      /* hide for this render only */
    }
    setLatest(null);
  };

  return (
    <div className="draft-resume" role="status">
      <PenLine aria-hidden="true" className="draft-resume-icon" />
      <span className="draft-resume-text">{profile ? T.withName(profile.name) : T.title}</span>
      {profile ? (
        <Link
          to="/book/$profileId"
          params={{ profileId: profile.id }}
          onClick={() => haptic.tap()}
          className="draft-resume-go"
        >
          {T.go}
        </Link>
      ) : (
        <Link to="/contact" onClick={() => haptic.tap()} className="draft-resume-go">
          {T.go}
        </Link>
      )}
      <button type="button" onClick={hide} aria-label={T.hide} className="draft-resume-hide">
        <X aria-hidden="true" />
      </button>
    </div>
  );
}
