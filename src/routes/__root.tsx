import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect } from "react";
import { Toaster } from "@/components/ui/sonner";
import { TopBar } from "@/components/site/TopBar";
import { TabBar } from "@/components/site/TabBar";
import { AgeGate } from "@/components/site/AgeGate";
import { I18nProvider } from "@/lib/i18n";
import { initTelegram } from "@/lib/telegram";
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
  areaServed: [
    ...new Set(CITIES.map((c) => COUNTRIES[c.country].en)),
  ].map((country) => ({ "@type": "Country", name: country })),
});

import appCss from "../styles.css?url";

function NotFoundComponent() {
  return (
    <div className="min-h-[70vh] flex items-center justify-center px-4">
      <div className="text-center max-w-sm">
        <div className="serif text-6xl text-gold mb-2">404</div>
        <h2 className="serif text-2xl text-ivory mb-3">Страница не найдена</h2>
        <Link
          to="/"
          className="inline-flex items-center px-6 py-3 bg-gold text-onyx text-xs uppercase tracking-[0.25em]"
        >
          На главную
        </Link>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: { error: unknown; reset: () => void }) {
  console.error(error);
  const router = useRouter();
  const message = error instanceof Error ? error.message : String(error);
  return (
    <div className="min-h-[70vh] flex items-center justify-center px-4">
      <div className="text-center max-w-sm">
        <h1 className="serif text-3xl text-ivory mb-3">Что-то пошло не так</h1>
        <p className="text-sm text-ivory/60 mb-6">{message}</p>
        <button
          onClick={() => {
            router.invalidate();
            reset();
          }}
          className="px-6 py-3 bg-gold text-onyx text-xs uppercase tracking-[0.25em]"
        >
          Повторить
        </button>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      {
        name: "viewport",
        content: "width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover",
      },
      { title: `${BRAND.name} — частное агентство сопровождения` },
      {
        name: "description",
        content: BRAND.taglineRu,
      },
      { name: "theme-color", content: "#0a0a0b" },
      { name: "format-detection", content: "telephone=no" },
      // Open Graph / social defaults — overridden per route by seo().
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: BRAND.name },
      { property: "og:locale", content: LOCALE_REGISTRY[DEFAULT_LOCALE].ogLocale },
      { property: "og:title", content: `${BRAND.name} — частное агентство сопровождения` },
      { property: "og:description", content: BRAND.taglineRu },
      { property: "og:url", content: SITE_URL },
      { property: "og:image", content: absoluteUrl("/og.jpg") },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Inter+Tight:wght@400;500;600&family=Noto+Serif+Display:ital,wght@0,300;0,400;0,500;1,300;1,400&display=swap",
      },
    ],
    scripts: [
      { src: "https://telegram.org/js/telegram-web-app.js" },
      { type: "application/ld+json", children: ORG_JSONLD },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

// SSR always renders the default locale (the client locale is resolved after
// mount from storage / Telegram / browser). I18nProvider then syncs lang + dir
// on <html>, so React never sees a hydration mismatch on these attributes.
const SSR_LOCALE = LOCALE_REGISTRY[DEFAULT_LOCALE];

function RootShell({ children }: { children: React.ReactNode }) {
  return (
    <html lang={SSR_LOCALE.htmlLang} dir={SSR_LOCALE.dir} className="dark" suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body className="bg-onyx text-ivory">
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  useEffect(() => {
    initTelegram();
  }, []);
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
