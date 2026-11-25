import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Fragment, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, m } from "framer-motion";
import {
  BadgeCheck,
  Megaphone,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  UsersRound,
  X,
  type LucideIcon,
} from "lucide-react";
import { Drawer, DrawerContent, DrawerTitle, DrawerDescription } from "@/components/ui/drawer";
import { useCatalog } from "@/lib/useCatalog";
import { cityName, AVAILABILITY_TONE } from "@/lib/cities";
import { photoSrc } from "@/lib/image";
import { plainText } from "@/lib/plain-text";
import { haptic, isTelegram, tg, useBackButton, useMainButton } from "@/lib/telegram";
import { toast } from "@/lib/toast";
import { BRAND } from "@/lib/site";
import type { ProfileRow } from "@/lib/profiles";
import { CHANNEL_POSTS, fillPostPrices, type ChannelPost } from "@/lib/channel-post-copy";
import {
  SHARE_POSTS,
  SHARE_SECTIONS,
  SHARE_SLICES,
  SLICE_MIN,
  pickQuery,
  shareCategory,
  type ShareCategory,
} from "@/lib/share-menu";

// «Каталог для чата»: the app that opens over a chat from the inline button
// (@bot in any chat → «🗂 Открыть каталог»). Profiles, ready posts and sections
// are browsed as pictures, each opens a preview of exactly what will go into
// the chat, and «Отправить в чат» returns to that chat with this one post
// ready — only the guest's own tap there sends it. Nothing is posted from here.

const PROMO_V = 5;

const TABS: { id: ShareCategory; label: string; icon: LucideIcon }[] = [
  { id: "profiles", label: "Анкеты", icon: UsersRound },
  { id: "posts", label: "Посты", icon: Megaphone },
  { id: "menu", label: "Разделы", icon: Sparkles },
];

const AVAILABILITY_RU = {
  available: "Свободна сегодня",
  limited: "Уточнить время",
  unavailable: "Занята",
} as const;

export const Route = createFileRoute("/send")({
  validateSearch: (search: Record<string, unknown>) => ({
    c: shareCategory(search.c),
    from: search.from === "inline" ? ("inline" as const) : undefined,
  }),
  head: () => ({
    meta: [
      { title: `Каталог для чата — ${BRAND.name}` },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: SendPage,
});

/** What the preview sheet shows. */
type Picked =
  | { kind: "profile"; profile: ProfileRow }
  | { kind: "post"; post: ChannelPost; label: string }
  | { kind: "section"; id: string; img: string; title: string; desc: string }
  | { kind: "slice"; id: string; title: string; note: string; list: ProfileRow[] }
  | { kind: "city"; slug: string; list: ProfileRow[] };

function pickedId(p: Picked): string {
  switch (p.kind) {
    case "profile":
      return `p:${p.profile.id}`;
    case "post":
      return `poster:${p.post.key}`;
    case "section":
      return p.id;
    case "slice":
      return p.id;
    case "city":
      return `city:${p.slug}`;
  }
}

/** Back to the chat with «@bot #<id>» in its input field. */
function sendToChat(id: string, fromInline: boolean) {
  haptic.success();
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
  toast("Откройте каталог в Telegram, чтобы отправить пост в чат");
}

const norm = (s: string) => s.toLowerCase().replace(/ё/g, "е").trim();

function SendPage() {
  const search = Route.useSearch();
  const nav = useNavigate({ from: "/send" });
  const tab = search.c;
  const fromInline = search.from === "inline";
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<Picked | null>(null);
  const prevTab = useRef(tab);
  const dir = TABS.findIndex((t) => t.id === tab) - TABS.findIndex((t) => t.id === prevTab.current);
  prevTab.current = tab;

  const setTab = (c: ShareCategory) => {
    if (c === tab) return;
    haptic.tap();
    setQuery("");
    void nav({ search: (s) => ({ ...s, c }), replace: true });
  };
  const step = (by: number) => {
    const i = TABS.findIndex((t) => t.id === tab) + by;
    if (i >= 0 && i < TABS.length) setTab(TABS[i].id);
  };

  // Horizontal swipe between the tabs, like a native segmented app.
  const touch = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    touch.current = { x: t.clientX, y: t.clientY };
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    const s = touch.current;
    touch.current = null;
    if (!s || picked) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - s.x;
    const dy = t.clientY - s.y;
    if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.6) step(dx < 0 ? 1 : -1);
  };

  return (
    <div className="min-h-[100dvh] bg-paper" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
      <header className="sticky top-0 z-20 border-b border-line/60 bg-paper/90 px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] backdrop-blur-xl">
        <div className="flex items-center gap-3">
          <img
            src="/brand/trump-curves-mark.webp"
            alt=""
            width={36}
            height={36}
            className="h-9 w-9 shrink-0"
          />
          <div className="min-w-0 flex-1">
            <p className="text-[0.65rem] uppercase tracking-[0.28em] text-gold">
              Trump Curves · 18+
            </p>
            <h1 className="truncate font-display text-xl leading-tight text-ink">
              Каталог для чата
            </h1>
          </div>
        </div>

        <div
          role="tablist"
          aria-label="Категории"
          className="relative mt-3 grid grid-cols-3 rounded-full border border-line bg-paper-2 p-1"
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
                className={`relative z-0 flex items-center justify-center gap-1.5 rounded-full px-2 py-2 text-sm transition-colors ${
                  on ? "text-ink" : "text-ink-muted"
                }`}
              >
                {on && (
                  <m.span
                    layoutId="send-tab"
                    className="absolute inset-0 -z-10 rounded-full border border-gold/60 bg-gold/15"
                    transition={{ type: "spring", stiffness: 420, damping: 36 }}
                  />
                )}
                <Icon className="h-4 w-4" aria-hidden="true" />
                {label}
              </button>
            );
          })}
        </div>

        {tab !== "menu" && (
          <label className="mt-3 flex items-center gap-2 rounded-full border border-line bg-paper-2 px-4 py-2.5 focus-within:border-gold/60">
            <Search className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={tab === "profiles" ? "Имя или город" : "Найти пост"}
              aria-label="Поиск"
              enterKeyHint="search"
              className="min-w-0 flex-1 bg-transparent text-[16px] text-ink outline-none placeholder:text-ink-muted"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Очистить поиск"
                className="grid h-6 w-6 place-items-center rounded-full bg-ink/10 text-ink-muted"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </label>
        )}
      </header>

      <main className="overflow-hidden px-4 pb-28 pt-4">
        <AnimatePresence mode="wait" initial={false} custom={dir}>
          <m.div
            key={tab}
            custom={dir}
            initial={{ opacity: 0, x: dir >= 0 ? 36 : -36 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: dir >= 0 ? -36 : 36 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
          >
            {tab === "profiles" && <ProfilesTab query={query} onPick={setPicked} />}
            {tab === "posts" && <PostsTab query={query} onPick={setPicked} />}
            {tab === "menu" && <SectionsTab onPick={setPicked} />}
          </m.div>
        </AnimatePresence>
        <p className="mt-8 text-center text-xs text-ink-muted">
          Пост уходит в чат только после вашего касания. Ничего не публикуется отсюда.
        </p>
      </main>

      <PreviewSheet picked={picked} onClose={() => setPicked(null)} fromInline={fromInline} />
    </div>
  );
}

// ---------- tabs ----------

function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-2.5 mt-1 flex items-baseline justify-between gap-3">
      <h2 className="text-xs font-medium uppercase tracking-[0.22em] text-ink-muted">{children}</h2>
      {aside}
    </div>
  );
}

function Skeleton() {
  return (
    <ul className="grid grid-cols-2 gap-3" aria-hidden="true">
      {Array.from({ length: 6 }, (_, i) => (
        <li key={i} className="aspect-[3/4] animate-pulse rounded-2xl bg-paper-3" />
      ))}
    </ul>
  );
}

function ProfilesTab({ query, onPick }: { query: string; onPick: (p: Picked) => void }) {
  const { profiles, isLoading } = useCatalog();
  const [city, setCity] = useState<string | null>(null);
  const [freeOnly, setFreeOnly] = useState(false);
  const open = useMemo(() => profiles.filter((p) => !p.closed && p.heroImageUrl), [profiles]);
  const cities = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of open) counts.set(p.citySlug, (counts.get(p.citySlug) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1]);
  }, [open]);
  const slices = useMemo(
    () =>
      SHARE_SLICES.map((s) => ({ ...s, list: open.filter(s.match) })).filter(
        (s) => s.list.length >= SLICE_MIN,
      ),
    [open],
  );
  const list = useMemo(() => {
    const q = norm(query);
    return open.filter(
      (p) =>
        (!city || p.citySlug === city) &&
        (!freeOnly || p.availability === "available") &&
        (!q || norm(`${p.name} ${cityName(p.citySlug, "ru")}`).includes(q)),
    );
  }, [open, city, freeOnly, query]);

  if (isLoading && !open.length) return <Skeleton />;
  if (!open.length)
    return (
      <Empty title="Анкеты скоро появятся" text="Пока можно отправить готовый пост или раздел." />
    );

  const browsing = !query && !city && !freeOnly;
  return (
    <>
      {browsing && slices.length > 0 && (
        <section className="mb-5">
          <SectionTitle>Подборки</SectionTitle>
          <div className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
            {slices.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  haptic.tap();
                  onPick({ kind: "slice", id: s.id, title: s.title, note: s.note, list: s.list });
                }}
                className="relative h-36 w-40 shrink-0 snap-start overflow-hidden rounded-2xl border border-line text-left"
              >
                <Cover src={s.list[0].heroImageUrl!} />
                <span className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-transparent" />
                <span className="absolute inset-x-0 bottom-0 p-3">
                  <span className="block text-sm font-medium text-white">{s.title}</span>
                  <span className="text-xs text-white/70">{s.list.length} анкет</span>
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      <div className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none]">
        <Chip on={freeOnly} onClick={() => setFreeOnly((v) => !v)}>
          <span className="h-2 w-2 rounded-full bg-brand" aria-hidden="true" /> Свободна
        </Chip>
        <Chip on={!city} onClick={() => setCity(null)}>
          Все города
        </Chip>
        {cities.map(([slug, n]) => (
          <Chip key={slug} on={city === slug} onClick={() => setCity(city === slug ? null : slug)}>
            {cityName(slug, "ru")} <span className="text-ink-muted">{n}</span>
          </Chip>
        ))}
      </div>

      {city && (
        <button
          type="button"
          onClick={() => {
            haptic.tap();
            onPick({ kind: "city", slug: city, list: open.filter((p) => p.citySlug === city) });
          }}
          className="mb-4 flex w-full items-center gap-3 rounded-2xl border border-gold/40 bg-gold/10 p-3 text-left"
        >
          <Send className="h-5 w-5 shrink-0 text-gold" aria-hidden="true" />
          <span className="text-sm text-ink">
            Отправить подборку «{cityName(city, "ru")}» одной карточкой
          </span>
        </button>
      )}

      {list.length ? (
        <>
          <SectionTitle aside={<span className="text-xs text-ink-muted">{list.length}</span>}>
            Анкеты
          </SectionTitle>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {list.slice(0, 80).map((p) => (
              <li key={p.id}>
                <ProfileTile
                  p={p}
                  onClick={() => {
                    haptic.tap();
                    onPick({ kind: "profile", profile: p });
                  }}
                />
              </li>
            ))}
          </ul>
        </>
      ) : (
        <Empty title="Никого не нашли" text="Попробуйте другой город или уберите фильтр." />
      )}
    </>
  );
}

function ProfileTile({ p, onClick }: { p: ProfileRow; onClick: () => void }) {
  const verified = !!p.checks?.videoAt;
  return (
    <button
      type="button"
      onClick={onClick}
      className="group relative block w-full overflow-hidden rounded-2xl border border-line bg-paper-2 text-left shadow-[var(--shadow-md)] transition active:scale-[0.98]"
    >
      <span className="block aspect-[3/4]">
        <Cover src={p.heroImageUrl!} />
      </span>
      <span className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/10 to-transparent" />
      {(p.top || p.featured) && (
        <span className="absolute left-2 top-2 rounded-full bg-gold/90 px-2 py-0.5 text-[0.65rem] font-semibold uppercase tracking-wider text-black">
          Топ
        </span>
      )}
      <span className="absolute inset-x-0 bottom-0 p-3">
        <span className="flex items-center gap-1 font-medium text-white">
          <span className="truncate">
            {p.name}, {p.age}
          </span>
          {verified && (
            <BadgeCheck className="h-4 w-4 shrink-0 text-gold" aria-label="Видеопроверка" />
          )}
        </span>
        <span className="mt-0.5 flex items-center gap-1.5 text-xs text-white/75">
          <span
            className={`h-1.5 w-1.5 rounded-full ${AVAILABILITY_TONE[p.availability]}`}
            aria-hidden="true"
          />
          {cityName(p.citySlug, "ru")}
        </span>
      </span>
    </button>
  );
}

function PostsTab({ query, onPick }: { query: string; onPick: (p: Picked) => void }) {
  const byKey = useMemo(() => new Map(CHANNEL_POSTS.map((p) => [p.key, p])), []);
  const posts = useMemo(() => {
    const q = norm(query);
    return SHARE_POSTS.map((s) => ({ ...s, post: byKey.get(s.key)! }))
      .filter((s) => s.post)
      .filter(
        (s) => !q || norm(`${s.label} ${plainText(fillPostPrices(s.post.caption))}`).includes(q),
      );
  }, [byKey, query]);
  if (!posts.length) return <Empty title="Такого поста нет" text="Попробуйте другое слово." />;
  return (
    <>
      <SectionTitle>Готовые посты с картинкой</SectionTitle>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {posts.map((s) => (
          <li key={s.key}>
            <button
              type="button"
              onClick={() => {
                haptic.tap();
                onPick({ kind: "post", post: s.post, label: s.label });
              }}
              className="block w-full overflow-hidden rounded-2xl border border-line bg-paper-2 text-left shadow-[var(--shadow-md)] transition active:scale-[0.98]"
            >
              <span className="block aspect-[4/5]">
                <Cover src={`/promo/${s.key}-t.jpg?v=${PROMO_V}`} />
              </span>
              <span className="block px-3 py-2.5 text-sm text-ink">{s.label}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

function SectionsTab({ onPick }: { onPick: (p: Picked) => void }) {
  return (
    <>
      <SectionTitle>Разделы клуба</SectionTitle>
      <ul className="grid gap-3 sm:grid-cols-2">
        {SHARE_SECTIONS.map((s) => (
          <li key={s.id}>
            <button
              type="button"
              onClick={() => {
                haptic.tap();
                onPick({ kind: "section", ...s });
              }}
              className="block w-full overflow-hidden rounded-2xl border border-line bg-paper-2 text-left shadow-[var(--shadow-md)] transition active:scale-[0.99]"
            >
              <span className="block aspect-[1200/630]">
                <Cover src={`/promo/card/${s.img}.jpg?v=${PROMO_V}`} />
              </span>
              <span className="block px-4 py-3">
                <span className="block font-medium text-ink">{s.title}</span>
                <span className="mt-0.5 block text-sm text-ink-muted">{s.desc}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

// ---------- pieces ----------

function Cover({ src }: { src: string }) {
  const [loaded, setLoaded] = useState(false);
  return (
    <img
      src={src.startsWith("/promo/") ? src : photoSrc(src, 480)}
      alt=""
      loading="lazy"
      decoding="async"
      onLoad={() => setLoaded(true)}
      className={`h-full w-full object-cover transition-opacity duration-300 ${
        loaded ? "opacity-100" : "opacity-0"
      } bg-paper-3`}
    />
  );
}

function Chip({
  on,
  onClick,
  children,
}: {
  on: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => {
        haptic.tap();
        onClick();
      }}
      className={`flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm transition ${
        on ? "border-gold/70 bg-gold/15 text-ink" : "border-line bg-paper-2 text-ink-muted"
      }`}
    >
      {children}
    </button>
  );
}

function Empty({ title, text }: { title: string; text: string }) {
  return (
    <div className="py-14 text-center">
      <p className="font-display text-lg text-ink">{title}</p>
      <p className="mt-1 text-sm text-ink-muted">{text}</p>
    </div>
  );
}

/** Inline Telegram HTML (<b>, <i>, <u>) as React spans. */
function inlineParts(html: string, keyBase: string): ReactNode[] {
  const parts: ReactNode[] = [];
  let bold = false;
  let italic = false;
  let under = false;
  html.split(/(<\/?[biu]>)/).forEach((chunk, i) => {
    if (chunk === "<b>") bold = true;
    else if (chunk === "</b>") bold = false;
    else if (chunk === "<i>") italic = true;
    else if (chunk === "</i>") italic = false;
    else if (chunk === "<u>") under = true;
    else if (chunk === "</u>") under = false;
    else if (chunk) {
      const text = chunk
        .replace(/<[^>]*>/g, "")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&amp;/g, "&");
      parts.push(
        <span
          key={`${keyBase}-${i}`}
          className={`${bold ? "font-semibold" : ""} ${italic ? "italic" : ""} ${under ? "underline underline-offset-2" : ""}`}
        >
          {text}
        </span>,
      );
    }
  });
  return parts;
}

/** Telegram caption HTML (<b>, <i>, <u>, <blockquote>) as React, like in the chat. */
function Caption({ html }: { html: string }) {
  const blocks = html.split(/(<blockquote>[\s\S]*?<\/blockquote>)/);
  return (
    <div className="whitespace-pre-line text-[0.95rem] leading-relaxed">
      {blocks.map((b, i) => {
        const quote = b.match(/^<blockquote>([\s\S]*)<\/blockquote>$/);
        if (quote)
          return (
            <blockquote key={i} className="my-1 border-l-2 border-gold/70 pl-3 text-ink">
              {inlineParts(quote[1], `q${i}`)}
            </blockquote>
          );
        // Telegram drops the line break right after a quote block.
        const text = i > 0 ? b.replace(/^\n/, "") : b;
        return text ? <span key={i}>{inlineParts(text, `t${i}`)}</span> : null;
      })}
    </div>
  );
}

// ---------- preview sheet ----------

function PreviewSheet({
  picked,
  onClose,
  fromInline,
}: {
  picked: Picked | null;
  onClose: () => void;
  fromInline: boolean;
}) {
  const open = !!picked;
  const send = () => picked && sendToChat(pickedId(picked), fromInline);
  const inTelegram = typeof window !== "undefined" && isTelegram();
  // In Telegram the native bottom button sends; Back closes the preview.
  useMainButton("Отправить в чат", send, { visible: open });
  useBackButton(onClose, open);

  return (
    <Drawer open={open} onOpenChange={(v) => !v && onClose()} shouldScaleBackground={false}>
      <DrawerContent className="max-h-[92dvh] border-line bg-paper">
        {picked && (
          <div className="overflow-y-auto px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-3">
            <SheetBody picked={picked} />
            <p className="mt-4 flex items-center gap-2 text-xs text-ink-muted">
              <ShieldCheck className="h-4 w-4 shrink-0 text-gold" aria-hidden="true" />
              Вы вернётесь в чат, пост будет готов. Отправится только после вашего касания.
            </p>
            {!inTelegram && (
              <button type="button" onClick={send} className="btn-primary mt-4 w-full">
                <Send className="h-4 w-4" aria-hidden="true" /> Отправить в чат
              </button>
            )}
            {picked.kind === "profile" && (
              <Link
                to="/profiles/$id"
                params={{ id: picked.profile.id }}
                className="btn-secondary mt-3 w-full"
              >
                Открыть анкету целиком
              </Link>
            )}
          </div>
        )}
      </DrawerContent>
    </Drawer>
  );
}

function SheetBody({ picked }: { picked: Picked }) {
  switch (picked.kind) {
    case "profile": {
      const p = picked.profile;
      const photos = [p.heroImageUrl!, ...p.gallery.filter((g) => g !== p.heroImageUrl)].slice(
        0,
        8,
      );
      const intro = plainText(p.shortIntro);
      return (
        <>
          <DrawerTitle className="font-display text-2xl font-normal text-ink">
            {p.name}, {p.age}
          </DrawerTitle>
          <DrawerDescription className="mt-1 flex items-center gap-2 text-sm text-ink-muted">
            <span
              className={`h-2 w-2 rounded-full ${AVAILABILITY_TONE[p.availability]}`}
              aria-hidden="true"
            />
            {cityName(p.citySlug, "ru")} · {AVAILABILITY_RU[p.availability]}
          </DrawerDescription>
          <div className="-mx-4 mt-3 flex snap-x snap-mandatory gap-2 overflow-x-auto px-4 [scrollbar-width:none]">
            {photos.map((src) => (
              <img
                key={src}
                src={photoSrc(src, 960)}
                alt=""
                className="aspect-[3/4] w-[78%] shrink-0 snap-center rounded-2xl object-cover"
              />
            ))}
          </div>
          <div className="mt-3 flex flex-wrap gap-2 text-xs">
            {p.checks?.videoAt && <Badge>Видеопроверка</Badge>}
            {p.checks?.age && <Badge>Возраст подтверждён</Badge>}
            {p.checks?.photosUnique && <Badge>Фото уникальны</Badge>}
            {p.travelAvailable && <Badge>Готова к поездке</Badge>}
          </div>
          {intro && <p className="mt-3 text-sm leading-relaxed text-ink-2">{intro}</p>}
          <ChatNote>В чат уйдёт карточка анкеты с фото и кнопкой «Смотреть анкету».</ChatNote>
        </>
      );
    }
    case "post":
      return (
        <>
          <DrawerTitle className="font-display text-2xl font-normal text-ink">
            {picked.label}
          </DrawerTitle>
          <DrawerDescription className="mt-1 text-sm text-ink-muted">
            Так пост будет выглядеть в чате
          </DrawerDescription>
          <div className="mt-3 overflow-hidden rounded-2xl border border-line bg-paper-2">
            <img
              src={`/promo/${picked.post.key}.jpg?v=${PROMO_V}`}
              alt=""
              className="aspect-[4/5] w-full object-cover"
            />
            <div className="p-3 text-ink">
              <Caption html={fillPostPrices(picked.post.caption)} />
            </div>
          </div>
          <div className="mt-2 grid gap-1.5">
            {picked.post.buttons.map((row, ri) => (
              <div key={ri} className="flex gap-1.5">
                {row.map((b) => (
                  <span
                    key={b.text}
                    className="flex-1 rounded-xl bg-paper-3 py-2 text-center text-sm text-ink"
                  >
                    {b.text}
                  </span>
                ))}
              </div>
            ))}
          </div>
        </>
      );
    case "section":
      return (
        <>
          <DrawerTitle className="font-display text-2xl font-normal text-ink">
            {picked.title}
          </DrawerTitle>
          <DrawerDescription className="mt-1 text-sm text-ink-muted">
            {picked.desc}
          </DrawerDescription>
          <img
            src={`/promo/card/${picked.img}.jpg?v=${PROMO_V}`}
            alt=""
            className="mt-3 aspect-[1200/630] w-full rounded-2xl object-cover"
          />
          <ChatNote>
            В чат уйдёт карточка раздела с картинкой и кнопкой, которая открывает его в Telegram.
          </ChatNote>
        </>
      );
    case "slice":
    case "city": {
      const title = picked.kind === "slice" ? picked.title : cityName(picked.slug, "ru");
      const note =
        picked.kind === "slice"
          ? picked.note
          : `Анкеты с фото в городе ${cityName(picked.slug, "ru")}`;
      return (
        <>
          <DrawerTitle className="font-display text-2xl font-normal text-ink">
            {title} · {picked.list.length}
          </DrawerTitle>
          <DrawerDescription className="mt-1 text-sm text-ink-muted">{note}</DrawerDescription>
          <div className="mt-3 grid grid-cols-3 gap-2">
            {picked.list.slice(0, 6).map((p) => (
              <Fragment key={p.id}>
                <span className="block aspect-[3/4] overflow-hidden rounded-xl">
                  <Cover src={p.heroImageUrl!} />
                </span>
              </Fragment>
            ))}
          </div>
          <ChatNote>В чат уйдёт одна карточка подборки с фото и кнопкой «Смотреть».</ChatNote>
        </>
      );
    }
  }
}

function Badge({ children }: { children: ReactNode }) {
  return (
    <span className="rounded-full border border-gold-line bg-gold/10 px-2.5 py-1 text-ink-2">
      {children}
    </span>
  );
}

function ChatNote({ children }: { children: ReactNode }) {
  return (
    <p className="mt-4 rounded-xl border border-line bg-paper-2 px-3 py-2.5 text-sm text-ink-2">
      {children}
    </p>
  );
}
