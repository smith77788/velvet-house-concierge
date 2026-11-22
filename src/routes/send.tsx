import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMemo } from "react";
import { Megaphone, Send, Sparkles, UsersRound, type LucideIcon } from "lucide-react";
import { useCatalog } from "@/lib/useCatalog";
import { cityName } from "@/lib/cities";
import { photoSrc } from "@/lib/image";
import { haptic, tg } from "@/lib/telegram";
import { toast } from "@/lib/toast";
import { BRAND } from "@/lib/site";
import {
  SHARE_POSTS,
  SHARE_SECTIONS,
  SHARE_SLICES,
  pickQuery,
  shareCategory,
  type ShareCategory,
} from "@/lib/share-menu";

// «Что отправить в чат»: the visual catalogue behind the inline button
// (@bot in any chat → «🗂 Открыть каталог»). Categories and posts are shown as
// pictures; a tap returns to the same chat with exactly that post ready, and
// only the guest's last tap there sends it. Nothing is posted from here.

const PROMO_V = 5;

const TABS: { id: ShareCategory; label: string; icon: LucideIcon }[] = [
  { id: "profiles", label: "Анкеты", icon: UsersRound },
  { id: "posts", label: "Посты", icon: Megaphone },
  { id: "menu", label: "Разделы", icon: Sparkles },
];

export const Route = createFileRoute("/send")({
  validateSearch: (search: Record<string, unknown>) => ({
    c: shareCategory(search.c),
    from: search.from === "inline" ? ("inline" as const) : undefined,
  }),
  head: () => ({
    meta: [
      { title: `Что отправить — ${BRAND.name}` },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: SendPage,
});

/** Back to the chat with «@bot #<id>» in its input field. */
function pick(id: string, fromInline: boolean) {
  haptic.tap();
  const w = tg();
  if (w?.switchInlineQuery) {
    try {
      // Opened from a chat's inline field: back to that same chat. Opened from
      // the bot itself: Telegram asks which chat to send into.
      if (fromInline) w.switchInlineQuery(pickQuery(id));
      else w.switchInlineQuery(pickQuery(id), ["users", "groups", "channels"]);
      return;
    } catch {
      /* falls through to the hint */
    }
  }
  toast("Откройте этот экран в Telegram, чтобы отправить пост в чат");
}

function SendPage() {
  const search = Route.useSearch();
  const nav = useNavigate({ from: "/send" });
  const tab = search.c;
  const fromInline = search.from === "inline";
  const setTab = (c: ShareCategory) => {
    haptic.tap();
    void nav({ search: (s) => ({ ...s, c }), replace: true });
  };

  return (
    <div className="container-page pb-24 pt-6">
      <p className="meta text-gold">Trump Curves · 18+</p>
      <h1 className="mt-2 display-sm text-ink">Что отправить в чат?</h1>
      <p className="mt-2 max-w-xl text-sm text-ink-muted">
        Выберите карточку — вы вернётесь в чат, и пост будет готов. Отправится он только после
        вашего касания.
      </p>

      <div
        role="tablist"
        aria-label="Категории"
        className="sticky top-0 z-10 -mx-4 mt-5 grid grid-cols-3 gap-1 bg-paper/90 px-4 py-2 backdrop-blur"
      >
        {TABS.map(({ id, label, icon: Icon }) => {
          const on = id === tab;
          return (
            <button
              key={id}
              role="tab"
              type="button"
              aria-selected={on}
              onClick={() => setTab(id)}
              className={`flex items-center justify-center gap-1.5 rounded-full border px-3 py-2 text-sm transition ${
                on
                  ? "border-gold bg-gold/15 text-ink"
                  : "border-line bg-paper-2 text-ink-muted hover:text-ink"
              }`}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              {label}
            </button>
          );
        })}
      </div>

      <div className="mt-4">
        {tab === "profiles" && <Profiles fromInline={fromInline} />}
        {tab === "posts" && <Posts fromInline={fromInline} />}
        {tab === "menu" && <Sections fromInline={fromInline} />}
      </div>
    </div>
  );
}

function SendBadge() {
  return (
    <span className="absolute right-2 top-2 grid h-8 w-8 place-items-center rounded-full bg-black/55 text-white backdrop-blur">
      <Send className="h-4 w-4" aria-hidden="true" />
    </span>
  );
}

function Profiles({ fromInline }: { fromInline: boolean }) {
  const { profiles, isLoading } = useCatalog();
  const list = useMemo(
    () => profiles.filter((p) => !p.closed && p.heroImageUrl).slice(0, 60),
    [profiles],
  );
  return (
    <>
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-3">
        {SHARE_SLICES.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => pick(s.id, fromInline)}
            className="shrink-0 rounded-full border border-gold-line bg-gold/5 px-3 py-1.5 text-sm text-ink"
          >
            {s.title}
          </button>
        ))}
      </div>
      {isLoading && !list.length ? (
        <p className="py-10 text-center text-ink-muted" role="status">
          Загружаю анкеты…
        </p>
      ) : !list.length ? (
        <p className="py-10 text-center text-ink-muted">
          Анкеты скоро появятся. Пока можно отправить подборку или пост.
        </p>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {list.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => pick(`p:${p.id}`, fromInline)}
                className="group relative block w-full overflow-hidden rounded-2xl border border-line bg-paper-2 text-left"
              >
                <img
                  src={photoSrc(p.heroImageUrl!, 480)}
                  alt=""
                  loading="lazy"
                  className="aspect-[3/4] w-full object-cover transition group-active:scale-[0.98]"
                />
                <SendBadge />
                <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent p-3 pt-8">
                  <span className="block font-medium text-white">
                    {p.name}, {p.age}
                  </span>
                  <span className="block text-xs text-white/75">{cityName(p.citySlug, "ru")}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function Posts({ fromInline }: { fromInline: boolean }) {
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {SHARE_POSTS.map((p) => (
        <li key={p.key}>
          <button
            type="button"
            onClick={() => pick(`poster:${p.key}`, fromInline)}
            className="group relative block w-full overflow-hidden rounded-2xl border border-line bg-paper-2 text-left"
          >
            <img
              src={`/promo/${p.key}-t.jpg?v=${PROMO_V}`}
              alt=""
              loading="lazy"
              className="aspect-[4/5] w-full object-cover transition group-active:scale-[0.98]"
            />
            <SendBadge />
            <span className="block px-3 py-2 text-sm text-ink">{p.label}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Sections({ fromInline }: { fromInline: boolean }) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {SHARE_SECTIONS.map((s) => (
        <li key={s.id}>
          <button
            type="button"
            onClick={() => pick(s.id, fromInline)}
            className="group flex w-full items-center gap-3 overflow-hidden rounded-2xl border border-line bg-paper-2 p-2 text-left transition active:scale-[0.99]"
          >
            <img
              src={`/promo/card/${s.img}.jpg?v=${PROMO_V}`}
              alt=""
              loading="lazy"
              className="h-20 w-20 shrink-0 rounded-xl object-cover"
            />
            <span className="min-w-0 flex-1">
              <span className="block font-medium text-ink">{s.title}</span>
              <span className="mt-0.5 block text-xs text-ink-muted">{s.desc}</span>
            </span>
            <Send className="mr-2 h-4 w-4 shrink-0 text-gold" aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  );
}
