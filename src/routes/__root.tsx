import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  useNavigate,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect } from "react";
import { Toaster } from "@/components/ui/sonner";
import { TopBar } from "@/components/site/TopBar";
import { TabBar } from "@/components/site/TabBar";
import { AgeGate } from "@/components/site/AgeGate";
import { ArrowRight } from "lucide-react";
import { I18nProvider, useTranslate } from "@/lib/i18n";
import { initTelegram, tg } from "@/lib/telegram";
import { trackActivity } from "@/lib/activity";
import { catalogQuery } from "@/lib/useCatalog";
import { BRAND, DEFAULT_LOCALE, LOCALE_REGISTRY, SITE_URL, absoluteUrl } from "@/lib/site";
import { CITIES, COUNTRIES } from "@/lib/cities";

// Organization structured data. Built only from real, non-fabricated values
// (name, URL, description, the cities actually served). No invented facts.
const ORG_JSONLD = JSON.stringify({
  "@context": "https://schema.org",
  "@type": "Organization",
  name: BRAND.name,
  url: SITE_URL,
  description: BRAND.taglineRu,
  areaServed: [...new Set(CITIES.map((c) => COUNTRIES[c.country].en))].map((country) => ({
    "@type": "Country",
    name: country,
  })),
});

import appCss from "../styles.css?url";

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

function NotFoundComponent() {
  const t = useTranslate();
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

function ErrorComponent({ error, reset }: { error: unknown; reset: () => void }) {
  console.error(error);
  const router = useRouter();
  const t = useTranslate();
  return (
    <StatusPage eyebrow={t("error.eyebrow")} title={t("error.title")} desc={t("error.desc")}>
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

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      {
        name: "viewport",
        content: "width=device-width, initial-scale=1, viewport-fit=cover",
      },
      { title: `${BRAND.name} — частное агентство сопровождения` },
      {
        name: "description",
        content: BRAND.taglineRu,
      },
      { name: "theme-color", content: "#13070b" },
      { name: "format-detection", content: "telephone=no" },
      // Open Graph / social defaults — overridden per route by seo().
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: BRAND.name },
      { property: "og:locale", content: LOCALE_REGISTRY[DEFAULT_LOCALE].ogLocale },
      { property: "og:title", content: `${BRAND.name} — частное агентство сопровождения` },
      { property: "og:description", content: BRAND.taglineRu },
      { property: "og:url", content: SITE_URL },
      { property: "og:image", content: absoluteUrl("/og.jpg") },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
      { rel: "icon", href: "/favicon-32.png", type: "image/png", sizes: "32x32" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png" },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Inter+Tight:wght@400;500;600&family=Noto+Serif+Display:ital,wght@0,300;0,400;0,500;1,300;1,400&display=swap",
      },
    ],
    scripts: [
      { type: "application/ld+json", children: ORG_JSONLD },
    ],
  }),
  // Catalogue for every page's SSR; cached on the client by React Query.
  loader: ({ context }) => context.queryClient.ensureQueryData(catalogQuery),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

// SSR always renders the default locale (the client locale is resolved after
// mount from storage / Telegram / browser). I18nProvider then syncs lang + dir
// on <html>, so React never sees a hydration mismatch on these attributes.
const SSR_LOCALE = LOCALE_REGISTRY[DEFAULT_LOCALE];

const TELEGRAM_SDK = "https://telegram.org/js/telegram-web-app.js";
// Telegram opens the app with tgWebApp* launch params in the URL; on a reload
// the SDK has saved them to sessionStorage; mobile clients inject a proxy; Web
// Telegram embeds the app in a frame.
const TELEGRAM_SDK_LOADER = `(function(){var s="${TELEGRAM_SDK}",t=/tgWebApp/.test(location.hash+location.search)||!!window.TelegramWebviewProxy||window.parent!==window;if(!t)try{t=!!sessionStorage.getItem("__telegram__initParams")}catch(e){}if(t){document.write('<script src="'+s+'"><\\/script>')}else{var e=document.createElement("script");e.src=s;e.async=true;document.head.appendChild(e)}})()`;

function RootShell({ children }: { children: React.ReactNode }) {
  return (
    <html lang={SSR_LOCALE.htmlLang} dir={SSR_LOCALE.dir} className="dark" suppressHydrationWarning>
      <head>
        {/* Telegram SDK: rendered once in the shell, not via route `scripts`. The
            router re-injects route scripts on every client-side navigation, which
            re-ran the SDK and replaced window.Telegram.WebApp — dropping the
            BackButton/MainButton handlers registered by the page.
            Inside Telegram it loads blocking, as before, so pages can rely on
            window.Telegram at once. In a plain browser it loads async: a slow or
            blocked telegram.org must never hold the page on a blank screen. */}
        <script dangerouslySetInnerHTML={{ __html: TELEGRAM_SDK_LOADER }} />
        <HeadContent />
        {/* Scroll reveals are server-rendered hidden (opacity 0) and faded in by
            JS. Without JS they would stay invisible, so show them as-is. */}
        <noscript>
          <style>{`[style*="opacity:0"]{opacity:1!important;transform:none!important}`}</style>
        </noscript>
      </head>
      <body className="bg-paper text-ink">
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const navigate = useNavigate();
  useEffect(() => {
    initTelegram();
    trackActivity("app_open");
    // Opened from a shared link (t.me/<bot>/<app>?startapp=p_<id>): go to that profile.
    const start = tg()?.initDataUnsafe.start_param;
    const m = typeof start === "string" ? /^p_([0-9a-f-]{36})$/i.exec(start) : null;
    if (m) navigate({ to: "/profiles/$id", params: { id: m[1].toLowerCase() }, replace: true });
  }, [navigate]);
  return (
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <TopBar />
        <main className="min-h-[calc(100vh-3.5rem)] pb-24">
          <Outlet />
        </main>
        <TabBar />
        <AgeGate />
        <Toaster position="top-center" />
      </I18nProvider>
    </QueryClientProvider>
  );
}
