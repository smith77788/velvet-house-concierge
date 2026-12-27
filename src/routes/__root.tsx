import { QueryClient, QueryClientProvider, focusManager } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  useNavigate,
  useRouterState,
  HeadContent,
  Scripts,
  retainSearchParams,
} from "@tanstack/react-router";
import { lazy, Suspense, useEffect, useRef } from "react";
import { LazyMotion, MotionConfig } from "framer-motion";
import { TopBar } from "@/components/site/TopBar";
import { shouldRenderTabBar, TabBar } from "@/components/site/TabBar";
import { AppShell } from "@/components/site/AppShell";
import { AgeGate } from "@/components/site/AgeGate";
import { AccessClosed } from "@/components/site/AccessClosed";
import { PrivacyShield } from "@/components/site/PrivacyShield";
import { BIO_LOCK_SCRIPT } from "@/lib/biometric-lock";
import { CommandPalette } from "@/components/site/CommandPalette";
import { NetworkStatus } from "@/components/site/NetworkStatus";
import { PullToRefresh } from "@/components/site/PullToRefresh";
import { BackToTop, NavProgress } from "@/components/site/PageChrome";
import { ArrowRight } from "lucide-react";
import { captureCampaignRef } from "@/lib/campaign-ref";
import { LOCALE_STORAGE_KEY, useActiveLocale, useTranslate } from "@/lib/i18n";
import { localeRedirectScript } from "@/lib/locale-redirect";
import { loadLocale } from "@/lib/locales/load";
import { I18nProvider } from "@/lib/i18n-provider";
import { ManagerMessageNotice } from "@/components/site/ManagerMessageNotice";
import { initTelegram, onTelegramFocus, requestReplyPermissionOnEntry, tg } from "@/lib/telegram";
import { trackTextEntry } from "@/lib/text-entry";
import { useAppBack } from "@/lib/use-app-back";
import { INTRO_SPLASH_SCRIPT } from "@/lib/intro-splash";
import { trackActivity } from "@/lib/activity";
import { presencePath, startPresence } from "@/lib/presence";
import { isStaleChunkError, reloadForStaleChunk, staleChunkReloadPending } from "@/lib/stale-chunk";
import {
  BRAND,
  LOCALES,
  LOCALE_REGISTRY,
  siteUrl,
  siteVerification,
  absoluteUrl,
  isEnabledLocale,
  jsonLdScript,
  localeFromSearch,
  localeUrl,
  pick,
  type LocaleCode,
} from "@/lib/site";
import { catalogQuery } from "@/lib/useCatalog";
import { catalogOnFirstPaint } from "@/lib/catalog-routes";
import { CITIES, COUNTRIES, applyGeography, type GeographyExtra } from "@/lib/cities";
import { fetchGeography } from "@/lib/geography.server";
import { SEO_COPY } from "@/lib/locales/seo";

// Off the critical path: the motion engine and the toast UI load in their own
// chunks after the entry. Scroll reveals are below the fold and toasts only
// follow a user action, so neither is needed for the first paint/hydration.
const loadMotionFeatures = () => import("@/lib/motion-features").then((m) => m.default);
const Toaster = lazy(() => import("@/components/ui/sonner").then((m) => ({ default: m.Toaster })));

const TAGLINE = { ru: BRAND.taglineRu, en: BRAND.taglineEn, ar: BRAND.taglineAr };

// Organization + WebSite structured data. Built only from real, non-fabricated
// values (name, URL, description, the cities actually served). No invented facts.
const siteJsonLd = (locale: LocaleCode) => [
  {
    "@context": "https://schema.org",
    "@type": "Organization",
    "@id": `${siteUrl()}/#organization`,
    name: BRAND.name,
    url: siteUrl(),
    logo: absoluteUrl("/brand/trump-curves-mark.png"),
    image: absoluteUrl("/brand/trump-curves-og.jpg"),
    description: pick(TAGLINE, locale),
    areaServed: [
      ...[...new Set(CITIES.map((c) => c.country))].map((code) => ({
        "@type": "Country",
        name: COUNTRIES[code].en,
      })),
      ...CITIES.map((c) => ({ "@type": "City", name: c.en })),
    ],
  },
  {
    "@context": "https://schema.org",
    "@type": "WebSite",
    "@id": `${siteUrl()}/#website`,
    name: BRAND.name,
    url: localeUrl("/", locale),
    inLanguage: LOCALES.map((l) => l.htmlLang),
    publisher: { "@id": `${siteUrl()}/#organization` },
  },
];

type RootSearch = { lang?: LocaleCode };

import appCss from "../styles.css?url";
import serifCyr from "../assets/fonts/noto-serif-display-cyrillic-400-normal.woff2?url";
import sansCyr from "../assets/fonts/inter-tight-cyrillic-400-normal.woff2?url";
import serifLat from "../assets/fonts/noto-serif-display-latin-400-normal.woff2?url";
import sansLat from "../assets/fonts/inter-tight-latin-400-normal.woff2?url";
import kufiAr from "../assets/fonts/noto-kufi-arabic-arabic-400-normal.woff2?url";
import naskhAr from "../assets/fonts/noto-naskh-arabic-arabic-400-normal.woff2?url";

// The faces the first screen of each language is set in (display serif 400 +
// body sans 400, in that language's script).
const CRITICAL_FONTS: Record<LocaleCode, string[]> = {
  ru: [serifCyr, sansCyr],
  en: [serifLat, sansLat],
  ar: [naskhAr, kufiAr],
};

function StatusPage({
  eyebrow,
  title,
  desc,
  children,
}: {
  eyebrow: string;
  title: string;
  desc: string;
  children: React.ReactNode;
}) {
  return (
    <section className="container-page min-h-[70vh] flex items-center py-16">
      <div className="max-w-xl animate-fade-up">
        <p className="meta text-ink-muted flex items-center gap-3">
          <span className="h-px w-8 bg-line-strong" aria-hidden="true" />
          {eyebrow}
        </p>
        <h1 className="mt-6 display-lg text-ink">{title}</h1>
        <p className="mt-5 lede">{desc}</p>
        <div className="mt-10 flex flex-wrap items-center gap-x-6 gap-y-4">{children}</div>
      </div>
    </section>
  );
}

let titleBeforeNotFound = "";

function NotFoundComponent() {
  const t = useTranslate();
  const navigate = useNavigate();
  // In Telegram there is no tab bar here: Back must still lead somewhere.
  useAppBack(() => navigate({ to: "/" }));
  const title = `${t("notFound.title")} — ${BRAND.name}`;
  // Route heads never match here, so the tab would keep the home title.
  useEffect(() => {
    // The effect can run again without a cleanup in between (remount), so the
    // title to restore is the last one that was not ours.
    if (document.title !== title) titleBeforeNotFound = document.title;
    document.title = title;
    return () => {
      // Restore only if the next page's head did not already set its own title.
      if (document.title === title && titleBeforeNotFound) document.title = titleBeforeNotFound;
    };
  }, [title]);
  return (
    <StatusPage
      eyebrow={t("notFound.eyebrow")}
      title={t("notFound.title")}
      desc={t("notFound.desc")}
    >
      <Link to="/profiles" className="btn-primary">
        {t("cta.catalog")}
        <ArrowRight className="w-4 h-4 rtl:rotate-180" strokeWidth={1.5} aria-hidden="true" />
      </Link>
      <Link to="/" className="link-line text-[0.9375rem] text-ink">
        {t("nav.home")}
      </Link>
    </StatusPage>
  );
}

const OFFLINE_COPY: Record<string, { eyebrow: string; title: string; desc: string }> = {
  ru: {
    eyebrow: "Нет сети",
    title: "Нет подключения к интернету",
    desc: "Экран откроется сам, как только связь вернётся. Ничего из выбранного не потеряется.",
  },
  en: {
    eyebrow: "Offline",
    title: "No internet connection",
    desc: "This screen opens by itself as soon as you are back online. Nothing you picked is lost.",
  },
  ar: {
    eyebrow: "غير متصل",
    title: "لا يوجد اتصال بالإنترنت",
    desc: "ستفتح الشاشة تلقائياً فور عودة الاتصال. لن يضيع شيء مما اخترته.",
  },
};

function ErrorComponent({ error, reset }: { error: unknown; reset: () => void }) {
  console.error(error);
  const router = useRouter();
  const t = useTranslate();
  const locale = useActiveLocale();
  const navigate = useNavigate();
  // The failed screen took its Back handler down with it; give one back.
  useAppBack(() => navigate({ to: "/" }));
  // Tell the owner a guest hit this screen (message and page only, no data).
  useEffect(() => {
    // A chunk of the previous build, gone after a deploy: reload onto the new one.
    if (isStaleChunkError(error) && reloadForStaleChunk()) return;
    try {
      const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      navigator.sendBeacon?.(
        "/api/client-error",
        JSON.stringify({ message: message.slice(0, 200), path: location.pathname }),
      );
    } catch {
      /* reporting must never break the error screen */
    }
  }, [error]);
  // The new build is on its way: no point flashing the error screen first.
  if (staleChunkReloadPending()) return null;
  // A manager mid-reply needs to hear that nothing was lost and what to tap.
  const inAdmin = /^\/admin(\/|$)/.test(router.state.location.pathname);
  if (inAdmin)
    return (
      <StatusPage
        eyebrow="Сбой админки"
        title="Экран не загрузился"
        desc="Заявки, переписка и отправленные ответы сохранены на сервере, ничего не потеряно. Нажмите «Повторить». Если экран снова не открылся, закройте приложение и откройте админку заново, о сбое мы уже знаем."
      >
        <button
          type="button"
          onClick={() => {
            router.invalidate();
            reset();
          }}
          className="btn-primary"
        >
          Повторить
        </button>
        <a href="/admin" className="link-line text-[0.9375rem] text-ink">
          Открыть админку заново
        </a>
      </StatusPage>
    );
  // No network: say so honestly (it is not "a problem we know about"); the
  // screen reloads by itself once the connection is back (see stale-chunk).
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  const copy = offline ? (OFFLINE_COPY[locale] ?? OFFLINE_COPY.en) : null;
  return (
    <StatusPage
      eyebrow={copy?.eyebrow ?? t("error.eyebrow")}
      title={copy?.title ?? t("error.title")}
      desc={copy?.desc ?? t("error.desc")}
    >
      <button
        type="button"
        onClick={() => {
          router.invalidate();
          reset();
        }}
        className="btn-primary"
      >
        {t("error.retry")}
      </button>
      <Link to="/" className="link-line text-[0.9375rem] text-ink">
        {t("nav.home")}
      </Link>
    </StatusPage>
  );
}

// Dictionary chunk of the URL language (Russian is bundled): the server
// renders with it, and a client-side language switch commits once it is here.
async function loadUrlLocale({ search }: { search: RootSearch }): Promise<void> {
  await loadLocale(localeFromSearch(search));
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  // `?lang=en|ar` selects the language (Russian has no param) and is kept on every link.
  validateSearch: (search: Record<string, unknown>): RootSearch =>
    typeof search.lang === "string" && isEnabledLocale(search.lang) && search.lang !== "ru"
      ? { lang: search.lang }
      : {},
  search: { middlewares: [retainSearchParams<RootSearch>(["lang"])] },
  head: ({ match }) => {
    const locale = localeFromSearch(match.search);
    const title = pick(SEO_COPY.home.title, locale);
    const desc = pick(TAGLINE, locale);
    return {
      meta: [
        { charSet: "utf-8" },
        {
          name: "viewport",
          content: "width=device-width, initial-scale=1, viewport-fit=cover",
        },
        { title },
        { name: "description", content: desc },
        { name: "theme-color", content: "#111318" },
        { name: "format-detection", content: "telephone=no" },
        // Open Graph / social defaults — overridden per route by seo().
        { property: "og:type", content: "website" },
        { property: "og:site_name", content: BRAND.name },
        { property: "og:locale", content: LOCALE_REGISTRY[locale].ogLocale },
        { property: "og:title", content: title },
        { property: "og:description", content: desc },
        { property: "og:url", content: localeUrl("/", locale) },
        { property: "og:image", content: absoluteUrl("/brand/trump-curves-og.jpg") },
        { property: "og:image:width", content: "1200" },
        { property: "og:image:height", content: "630" },
        { name: "twitter:card", content: "summary_large_image" },
      ],
      links: [
        { rel: "stylesheet", href: appCss },
        { rel: "icon", href: "/brand/favicon-64.png", type: "image/png" },
        { rel: "apple-touch-icon", href: "/brand/apple-touch-icon.png" },
        // Self-hosted fonts (src/fonts.css). Preload the two faces the first
        // screen is set in, for the page's script, so headings and body text
        // paint in the brand fonts without waiting for the stylesheet.
        ...CRITICAL_FONTS[locale].map((href) => ({
          rel: "preload",
          href,
          as: "font",
          type: "font/woff2",
          crossOrigin: "anonymous" as const,
        })),
      ],
      scripts: siteJsonLd(locale).map(jsonLdScript),
    };
  },
  beforeLoad: loadUrlLocale,
  // Catalogue in the SSR of pages that show profiles at once; cached on the
  // client by React Query, which fetches it on demand everywhere else. Plus the
  // countries and cities the owner added in the admin panel: merged into
  // CITIES before any page renders (and again on hydration, below).
  loader: async ({ context, location }) => {
    const [catalog, geography] = await Promise.all([
      catalogOnFirstPaint(location.pathname)
        ? context.queryClient.ensureQueryData(catalogQuery)
        : undefined,
      fetchGeography().catch(() => null),
    ]);
    if (geography) applyGeography(geography);
    return { catalog, geography };
  },
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

// <html lang/dir> follow the URL language, so the server already sends the
// right direction (RTL for Arabic) and search engines see the right language.

const TELEGRAM_SDK = "https://telegram.org/js/telegram-web-app.js";
// Telegram opens the app with tgWebApp* launch params in the URL; on a reload
// the SDK has saved them to sessionStorage; mobile clients inject a proxy; Web
// Telegram embeds the app in a frame.
const LOCALE_REDIRECT = localeRedirectScript(LOCALE_STORAGE_KEY);
const TELEGRAM_SDK_LOADER = `(function(){var s="${TELEGRAM_SDK}",t=/tgWebApp/.test(location.hash+location.search)||!!window.TelegramWebviewProxy||window.parent!==window;if(!t)try{t=!!sessionStorage.getItem("__telegram__initParams")}catch(e){}if(t){document.write('<script src="'+s+'"><\\/script>')}else{var e=document.createElement("script");e.src=s;e.async=true;document.head.appendChild(e)}})()`;

function RootShell({ children }: { children: React.ReactNode }) {
  // Hydration reuses the server's loader data without re-running the loader:
  // apply the owner's cities before any child renders. Idempotent.
  const geography = useRouterState({
    select: (st) =>
      (st.matches[0]?.loaderData as { geography?: GeographyExtra } | undefined)?.geography,
  });
  if (geography) applyGeography(geography);
  const meta = LOCALE_REGISTRY[useActiveLocale()];
  const verify = siteVerification();
  // CSP nonce of this response (src/lib/csp.ts): inline scripts run only with it.
  const nonce = useRouter().options.ssr?.nonce;
  return (
    <html lang={meta.htmlLang} dir={meta.dir} className="dark" suppressHydrationWarning>
      <head>
        {/* First in <head>: a visitor whose language is not Russian leaves for
            ?lang=xx before anything else loads or paints. */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: LOCALE_REDIRECT }} />
        {/* The site address the server used for canonical links; the client reuses it. */}
        <script
          nonce={nonce}
          dangerouslySetInnerHTML={{
            __html: `window.__SITE_URL__=${JSON.stringify(siteUrl()).replace(/</g, "\\u003c")};window.__SITE_VERIFY__=${JSON.stringify(verify).replace(/</g, "\\u003c")}`,
          }}
        />
        {verify.google && <meta name="google-site-verification" content={verify.google} />}
        {verify.yandex && <meta name="yandex-verification" content={verify.yandex} />}
        <HeadContent />
        {/* Scroll reveals are server-rendered hidden (opacity 0) and faded in by
            JS. Without JS they would stay invisible, so show them as-is. */}
        <noscript>
          <style>{`[style*="opacity:0"]{opacity:1!important;transform:none!important}`}</style>
        </noscript>
        {/* Telegram SDK: rendered once in the shell, not via route `scripts`. The
            router re-injects route scripts on every client-side navigation, which
            re-ran the SDK and replaced window.Telegram.WebApp — dropping the
            BackButton/MainButton handlers registered by the page.
            Inside Telegram it loads blocking, as before, so pages can rely on
            window.Telegram at once. In a plain browser it loads async: a slow or
            blocked telegram.org must never hold the page on a blank screen.
            Last in <head> on purpose: inside Telegram document.write puts the SDK
            <script> right after the loader. Mid-head, hydration paired it with the
            next server-rendered <script>; as the trailing node it is left alone. */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: TELEGRAM_SDK_LOADER }} />
      </head>
      <body className="bg-paper text-ink">
        {/* Launch intro (src/lib/intro-splash.ts): first in <body> so it paints
            before the page content and runs before the bundle loads. */}
        {/* Its text is the server build's Function#toString, which the client
            bundle prints differently; it has already run, so skip the compare. */}
        <script
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: INTRO_SPLASH_SCRIPT }}
        />
        {/* Face ID lock (src/lib/biometric-lock.ts): cover before the first paint. */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: BIO_LOCK_SCRIPT }} />
        {children}
        <Scripts />
      </body>
    </html>
  );
}

/**
 * Soft page transition that works in every WebView. The router's
 * View Transitions API is a no-op in Telegram's iOS WebView, which left page
 * changes feeling like an instant swap; this replays a short enter animation
 * on the content wrapper whenever the path changes (never on first paint, so
 * there is no hydration flash). Honours prefers-reduced-motion via CSS.
 */
function RouteTransition({ pathname, children }: { pathname: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const el = ref.current;
    if (!el) return;
    el.classList.remove("route-anim");
    // Force a reflow so the animation restarts on each navigation.
    void el.offsetWidth;
    el.classList.add("route-anim");
  }, [pathname]);
  return (
    <div ref={ref} className="route-view">
      {children}
    </div>
  );
}

/** First Tab stop: jumps keyboard users past the header to the page itself. */
function SkipLink() {
  const t = useTranslate();
  return (
    <a
      href="#main-content"
      className="skip-link"
      onClick={(e) => {
        // Focus by hand: a hash change would go through the router.
        e.preventDefault();
        const main = document.getElementById("main-content");
        main?.focus({ preventScroll: true });
        main?.scrollIntoView({ block: "start" });
      }}
    >
      {t("a11y.skipToContent")}
    </a>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  useEffect(() => presencePath(pathname), [pathname]);
  const bottomBar = shouldRenderTabBar(pathname) ? <TabBar embedded /> : undefined;
  // The shell sets its own dir: without the locale's, Arabic laid out left to right.
  const direction = LOCALE_REGISTRY[useActiveLocale()].dir;
  useEffect(() => {
    // From here on photos may wait invisible for their bytes and fade in.
    document.documentElement.setAttribute("data-hydrated", "");
    initTelegram();
    trackTextEntry();
    captureCampaignRef();
    trackActivity("app_open");
    startPresence();
    // Opened from an inline card (t.me/<bot>?startapp=<param>): go to that screen.
    // p_<id> opens a profile; a known keyword opens its section. The buttons on
    // inline cards use these so the Mini App opens inside Telegram, not a browser.
    // Once per launch: the SDK restores the same start_param after an in-app
    // reload, which must not throw the guest back onto that screen.
    const entryUrl = new URL(window.location.href);
    if (
      ["/send", "/me"].includes(entryUrl.pathname) &&
      entryUrl.searchParams.get("from") === "inline"
    )
      requestReplyPermissionOnEntry();
    const rawStart = tg()?.initDataUnsafe.start_param;
    // A post may tag the link with its key after a `__p` marker (counted
    // server-side on app_open); strip it so routing sees the plain section.
    const start = typeof rawStart === "string" ? rawStart.split("__p")[0] : rawStart;
    if (typeof start === "string" && start) {
      const key = `vh:start:${start}`;
      let seen = false;
      try {
        seen = sessionStorage.getItem(key) === "1";
        sessionStorage.setItem(key, "1");
      } catch {
        /* storage blocked: redirect anyway */
      }
      if (!seen) {
        const profile = /^p_([0-9a-f-]{36})$/i.exec(start);
        // The catalogue button on shared cards carries the sharer's referral:
        // profiles_<ref>. Strip it for routing; the server credits the referral
        // on app_open (see meTrack).
        const section = /^profiles_[a-z2-9]{8}$/i.test(start) ? "profiles" : start;
        const SECTIONS: Record<string, string> = {
          match: "/match",
          services: "/services",
          faq: "/faq",
          legal: "/legal",
          verify: "/verify",
          premium: "/premium",
          contact: "/contact",
          profiles: "/profiles",
          home: "/",
          me: "/me",
          send: "/send",
        };
        let destination: Promise<void> | undefined;
        if (profile)
          destination = navigate({
            to: "/profiles/$id",
            params: { id: profile[1].toLowerCase() },
            replace: true,
          });
        else if (section === "send")
          destination = navigate({
            to: "/send",
            search: { from: "inline", c: "profiles" },
            replace: true,
          });
        else if (Object.hasOwn(SECTIONS, section))
          destination = navigate({ to: SECTIONS[section], replace: true });
        void destination?.then(requestReplyPermissionOnEntry).catch(() => {});
      }
    }
    // Any other way in (a post's «Открыть приложение», the menu button, a
    // link): a guest who never pressed «Start» cannot get a single message
    // from the bot. After a few seconds of browsing, Telegram's own one-tap
    // prompt lets the manager write to them. Asked once per launch.
    const askLater = setTimeout(requestReplyPermissionOnEntry, 6_000);
    return () => clearTimeout(askLater);
  }, [navigate]);
  // Back from Telegram's minimised state: refresh what went stale meanwhile.
  useEffect(() => onTelegramFocus((focused) => focusManager.setFocused(focused)), []);
  return (
    <QueryClientProvider client={queryClient}>
      {/* Light `m` components; DOM animation features load asynchronously. */}
      <LazyMotion features={loadMotionFeatures}>
        {/* Honour the OS "reduce motion" setting in every framer-motion animation. */}
        <MotionConfig reducedMotion="user">
          <I18nProvider>
            <SkipLink />
            <NavProgress />
            <NetworkStatus />
            {shouldRenderTabBar(pathname) ? <PullToRefresh /> : null}
            <AppShell
              className="app-root-shell"
              direction={direction}
              // The catalogue opened over a chat from inline mode is its own
              // app screen: no site header above it.
              topBar={pathname === "/send" ? undefined : <TopBar />}
              bottomBar={bottomBar}
            >
              <RouteTransition pathname={pathname}>
                <Outlet />
              </RouteTransition>
            </AppShell>
            <BackToTop />
            <AgeGate />
            <AccessClosed />
            <PrivacyShield />
            <CommandPalette />
            <ManagerMessageNotice />
            <Suspense fallback={null}>
              <Toaster position="top-center" />
            </Suspense>
          </I18nProvider>
        </MotionConfig>
      </LazyMotion>
    </QueryClientProvider>
  );
}
